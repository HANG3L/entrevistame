"""Sincronización de labios con MuseTalk 1.5 (https://github.com/TMElyralab/MuseTalk, MIT).

Versión reducida: usa sus pesos, pero localiza la cara con MediaPipe en vez de mmpose,
y mezcla solo la parte baja de la cara sobre el video original.
"""

import io
import json
import math
import subprocess
import threading
from pathlib import Path

import cv2
import mediapipe as mp
import numpy as np
import soundfile as sf
import torch
import torch.nn.functional as F
from diffusers import AutoencoderKL, AutoencoderTiny, UNet2DConditionModel
from transformers import WhisperFeatureExtractor, WhisperModel

from reposo import calm_loop

BASE = Path(__file__).resolve().parent
MODELS = BASE / "modelos-video"
FPS = 25
WIDTH, HEIGHT = 960, 540  # tamaño del video que se envía
SIZE = 256  # resolución de la cara que genera MuseTalk
SKIP_SECONDS = 1  # los primeros cuadros de los videos generados suelen ser raros
BATCH = 8
DEVICE = "cuda"
DTYPE = torch.float16

gpu_lock = threading.Lock()  # un lote a la vez, aunque haya varias entrevistas

# Contorno de la cara en la malla de MediaPipe.
OVAL = [10, 338, 297, 332, 284, 251, 389, 356, 454, 323, 361, 288, 397, 365, 379, 378, 400, 377, 152,
        148, 176, 149, 150, 136, 172, 58, 132, 93, 234, 127, 162, 21, 54, 103, 67, 109]  # fmt: skip
NOSE_MIDDLE, NOSE_BASE, CHIN = 5, 2, 152


def positional_encoding(length: int, dim: int = 384) -> torch.Tensor:
    position = torch.arange(length).unsqueeze(1)
    div = torch.exp(torch.arange(0, dim, 2) * (-math.log(10000.0) / dim))
    pe = torch.zeros(length, dim)
    pe[:, 0::2] = torch.sin(position * div)
    pe[:, 1::2] = torch.cos(position * div)
    return pe


class Models:
    def __init__(self):
        config = json.loads((MODELS / "musetalkV15/musetalk.json").read_text())
        self.unet = UNet2DConditionModel(**{k: v for k, v in config.items() if not k.startswith("_")})
        self.unet.load_state_dict(torch.load(MODELS / "musetalkV15/unet.pth", map_location="cpu", mmap=True))
        self.unet.to(DEVICE, DTYPE).eval().requires_grad_(False)
        self.vae = AutoencoderKL.from_pretrained(MODELS / "vae").to(DEVICE, DTYPE).eval().requires_grad_(False)
        # Decodificador ligero: 10 veces más rápido y, en la zona de la boca, se ve igual.
        self.decoder = AutoencoderTiny.from_pretrained(MODELS / "taesd").to(DEVICE, DTYPE).eval().requires_grad_(False)
        self.whisper = WhisperModel.from_pretrained(MODELS / "whisper").encoder.to(DEVICE, DTYPE).eval()
        self.features = WhisperFeatureExtractor.from_pretrained(MODELS / "whisper")
        self.pe = positional_encoding(50).to(DEVICE, DTYPE)
        self.timestep = torch.tensor([0], device=DEVICE)

    @torch.inference_mode()
    def encode_faces(self, faces: np.ndarray) -> torch.Tensor:
        """Caras BGR de 256x256 -> entrada del modelo (mitad inferior tapada + referencia)."""
        x = torch.from_numpy(faces[..., ::-1].copy()).to(DEVICE).permute(0, 3, 1, 2).to(DTYPE) / 255
        masked = x.clone()
        masked[:, :, SIZE // 2 :] = 0
        encode = lambda img: self.vae.encode(img * 2 - 1).latent_dist.mode() * self.vae.config.scaling_factor
        return torch.cat([encode(masked), encode(x)], dim=1)

    @torch.inference_mode()
    def encode_audio(self, samples: np.ndarray) -> torch.Tensor:
        """Audio mono a 16 kHz -> características de cada cuadro de video."""
        chunks = [samples[i : i + 480_000] for i in range(0, len(samples), 480_000)]
        feats = []
        for chunk in chunks:
            mel = self.features(chunk, sampling_rate=16_000, return_tensors="pt").input_features
            states = self.whisper(mel.to(DEVICE, DTYPE), output_hidden_states=True).hidden_states
            feats.append(torch.stack(states, dim=2)[0])
        feat = torch.cat(feats)[: len(samples) * 50 // 16_000]  # 50 por segundo, 2 por cuadro
        pad = torch.zeros_like(feat[:1])
        feat = torch.cat([pad.expand(4, -1, -1), feat, pad.expand(12, -1, -1)])
        frames = len(samples) * FPS // 16_000
        windows = torch.stack([feat[i * 2 : i * 2 + 10] for i in range(frames)])  # 2 cuadros antes y 2 después
        return windows.flatten(1, 2) + self.pe

    @torch.inference_mode()
    def generate(self, latents: torch.Tensor, audio: torch.Tensor) -> torch.Tensor:
        out = self.unet(latents, self.timestep, encoder_hidden_states=audio).sample
        image = self.decoder.decode(out).sample
        return (image / 2 + 0.5).clamp(0, 1)


def read_frames(path: Path) -> np.ndarray:
    raw = subprocess.run(
        ["ffmpeg", "-v", "error", "-ss", str(SKIP_SECONDS), "-i", str(path), "-an", "-vf", f"setpts=N/{FPS}/TB,scale={WIDTH}:{HEIGHT}:force_original_aspect_ratio=increase:flags=lanczos,crop={WIDTH}:{HEIGHT}",
         "-r", str(FPS), "-f", "rawvideo", "-pix_fmt", "bgr24", "-"],
        capture_output=True, check=True,
    )  # fmt: skip
    return np.frombuffer(raw.stdout, np.uint8).reshape(-1, HEIGHT, WIDTH, 3)


def smooth(values: np.ndarray, radius: int = 3) -> np.ndarray:
    """Promedio en el tiempo: evita que el recorte tiemble."""
    padded = np.pad(values, [(radius, radius)] + [(0, 0)] * (values.ndim - 1), mode="wrap")  # es un bucle
    return np.stack([padded[i : i + 2 * radius + 1].mean(axis=0) for i in range(len(values))])


class Avatar:
    """Video de una persona preparado para ponerle voz."""

    def __init__(self, path: Path, models: Models):
        self.models = models
        frames = read_frames(path)
        frames, points = calm_loop(frames, self._landmarks(frames))
        points = smooth(points)

        oval = points[:, OVAL]
        middle, bottom = points[:, NOSE_MIDDLE, 1], oval[..., 1].max(1)
        x1, x2 = oval[..., 0].min(1), oval[..., 0].max(1)
        y1 = np.maximum(0, 2 * middle - bottom)  # la mitad de la nariz queda en el centro del recorte
        boxes = np.stack([x1, y1, x2, np.minimum(bottom + HEIGHT / 72, HEIGHT)], axis=1).round().astype(int)

        faces, masks = [], []
        for frame, box, pts in zip(frames, boxes, points):
            bx1, by1, bx2, by2 = box
            faces.append(cv2.resize(frame[by1:by2, bx1:bx2], (SIZE, SIZE), interpolation=cv2.INTER_LANCZOS4))
            masks.append(self._mask(pts, box))
        faces = np.stack(faces)
        latents = torch.cat([models.encode_faces(faces[i : i + BATCH]) for i in range(0, len(faces), BATCH)])

        self.frames = frames
        self.boxes = boxes
        self.masks = masks
        self.latents = latents

    def __len__(self):
        return len(self.frames)

    @staticmethod
    def _landmarks(frames: np.ndarray) -> np.ndarray:
        vision = mp.tasks.vision
        options = vision.FaceLandmarkerOptions(
            base_options=mp.tasks.BaseOptions(model_asset_path=str(MODELS / "face_landmarker.task")),
            running_mode=vision.RunningMode.VIDEO,
        )
        height, width = frames.shape[1:3]
        out = []
        with vision.FaceLandmarker.create_from_options(options) as detector:
            for i, frame in enumerate(frames):
                image = mp.Image(image_format=mp.ImageFormat.SRGB, data=cv2.cvtColor(frame, cv2.COLOR_BGR2RGB))
                found = detector.detect_for_video(image, i * 1000 // FPS).face_landmarks
                if not found:
                    raise RuntimeError(f"No se ve la cara en el cuadro {i}")
                out.append([(p.x * width, p.y * height) for p in found[0]])
        return np.array(out)

    @staticmethod
    def _mask(points: np.ndarray, box: np.ndarray) -> np.ndarray:
        """Zona que se reemplaza: boca, mejillas bajas y mandíbula, con bordes difuminados."""
        x1, y1, x2, y2 = box
        w, h = x2 - x1, y2 - y1
        mask = np.zeros((h, w), np.uint8)
        oval = (points[OVAL] - [x1, y1]).round().astype(np.int32)
        cv2.fillPoly(mask, [oval], 255)
        # Baja un poco para cubrir la barbilla cuando la boca se abre, y se mete hacia dentro a los lados.
        down = max(1, h // 40)
        mask = np.maximum(mask, np.pad(mask, ((down, 0), (0, 0)))[:h])
        mask = cv2.erode(mask, np.ones((1, max(3, w // 9) | 1), np.uint8))
        mask[: int(points[NOSE_BASE, 1] - y1 - h * 0.04)] = 0
        blur = max(3, int(w * 0.09)) | 1
        mask = cv2.GaussianBlur(mask, (blur, blur), 0)
        # Cerca del borde inferior del recorte tiene que llegar a cero.
        edge = max(2, h // 50)
        mask[-edge:] = (mask[-edge:] * np.linspace(1, 0, edge)[:, None]).astype(np.uint8)
        return mask.astype(np.float32)[..., None] / 255

    def render(self, samples: np.ndarray, start: int = 0):
        """Genera los cuadros (BGR) de un audio a 16 kHz, empezando en un punto del bucle."""
        audio = self.models.encode_audio(samples)
        for i in range(0, len(audio), BATCH):
            batch = audio[i : i + BATCH]
            idx = [(start + i + k) % len(self.frames) for k in range(len(batch))]
            with gpu_lock:
                image = self.models.generate(self.latents[idx], batch)
            for face, n in zip(image, idx):
                x1, y1, x2, y2 = self.boxes[n]
                face = F.interpolate(face[None].float(), (int(y2 - y1), int(x2 - x1)), mode="bicubic", antialias=True)
                face = (face[0].clamp(0, 1) * 255).permute(1, 2, 0).flip(-1).cpu().numpy()
                frame = self.frames[n].copy()
                region = frame[y1:y2, x1:x2]
                frame[y1:y2, x1:x2] = (region + (face - region) * self.masks[n]).round().astype(np.uint8)
                yield frame


def load_audio(wav: bytes) -> np.ndarray:
    samples, rate = sf.read(io.BytesIO(wav), dtype="float32", always_2d=True)
    tensor = torch.from_numpy(samples.mean(axis=1))[None, None]
    if rate != 16_000:
        tensor = F.interpolate(tensor, scale_factor=16_000 / rate, mode="linear", antialias=False)
    return tensor[0, 0].numpy()
