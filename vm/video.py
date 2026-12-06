"""Video del entrevistador. Servicio interno en 127.0.0.1:8002: solo lo usa main.py.

Para cada frase pide la voz a voz.py, mueve los labios con MuseTalk (labios.py) y
transmite el MP4 mientras se genera, así la persona empieza a hablar enseguida.
"""

import asyncio
import logging
import os
import queue
import re
import subprocess
import tempfile
import threading
from pathlib import Path

import httpx
import numpy as np
from fastapi import FastAPI, HTTPException, Response
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field

from labios import BASE, FPS, HEIGHT, WIDTH, Avatar, Models, load_audio

VOZ_URL = os.getenv("VOZ_URL", "http://127.0.0.1:8001")
RATE = 16_000
SAMPLES_PER_FRAME = RATE // FPS

log = logging.getLogger("uvicorn.error")
log.info("Cargando MuseTalk...")
models = Models()
avatars: dict[str, Avatar] = {}
idle: dict[str, bytes] = {}

ENCODE = ["-c:v", "h264_nvenc", "-preset", "p4", "-tune", "ll", "-rc", "vbr", "-cq", "24", "-b:v", "0",
          "-maxrate", "4M", "-bufsize", "4M", "-bf", "0", "-g", str(FPS), "-pix_fmt", "yuv420p"]  # fmt: skip
RAW_VIDEO = ["-f", "rawvideo", "-pix_fmt", "bgr24", "-s", f"{WIDTH}x{HEIGHT}", "-r", str(FPS)]

# Sin esto ffmpeg espera varios segundos de audio antes de empezar, y todo se queda bloqueado.
NO_PROBE = ["-probesize", "32", "-analyzeduration", "0"]


def encode_idle(avatar: Avatar) -> bytes:
    """Bucle de la persona escuchando."""
    with tempfile.TemporaryDirectory() as folder:
        path = Path(folder) / "idle.mp4"
        frames = avatar.frames.tobytes()
        subprocess.run(
            ["ffmpeg", "-y", "-v", "error", *RAW_VIDEO, "-i", "-", *ENCODE, "-movflags", "+faststart", str(path)],
            input=frames, check=True,
        )  # fmt: skip
        return path.read_bytes()


for voice in ("hombre", "mujer"):
    source = BASE / "avatares" / f"{voice}.mp4"
    if not source.exists():
        log.warning("Falta %s: ese entrevistador solo tendrá voz", source)
        continue
    try:
        avatars[voice] = Avatar(source, models)
        idle[voice] = encode_idle(avatars[voice])
    except Exception:
        log.exception("No se pudo preparar %s", source)

if avatars:  # la primera generación es más lenta: mejor ahora que en plena entrevista
    for _ in next(iter(avatars.values())).render(np.zeros(RATE, dtype=np.float32)):
        pass

app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)


class VideoRequest(BaseModel):
    text: str = Field(min_length=1, max_length=3000)
    voice: str = "mujer"
    start: int = Field(default=0, ge=0)


def put(q: queue.Queue, item, stop: threading.Event) -> bool:
    """queue.put que se rinde si se canceló la petición."""
    while not stop.is_set():
        try:
            q.put(item, timeout=0.2)
            return True
        except queue.Full:
            pass
    return False


def get(q: queue.Queue, stop: threading.Event):
    while not stop.is_set():
        try:
            return q.get(timeout=0.2)
        except queue.Empty:
            pass
    return None


def group_sentences(text: str) -> list[str]:
    """Une las frases cortas con la siguiente: si no, se acaban antes de que esté lista la otra y hay una pausa."""
    groups: list[str] = []
    for sentence in re.findall(r"[^.!?]+[.!?]*", text):
        if not re.search(r"\w", sentence):
            continue
        if groups and len(groups[-1]) < 60:
            groups[-1] += " " + sentence.strip()
        else:
            groups.append(sentence.strip())
    return groups


def fetch_voice(req: VideoRequest, out: queue.Queue, stop: threading.Event):
    """Pide el audio frase por frase, adelantándose al video."""
    try:
        for group in group_sentences(req.text):
            if stop.is_set():
                return
            res = httpx.post(f"{VOZ_URL}/tts", json={"text": group, "voice": req.voice}, timeout=25)
            res.raise_for_status()
            samples = load_audio(res.content)
            # Duración exacta en cuadros, para que voz y labios no se desfasen.
            samples = np.pad(samples, (0, -len(samples) % SAMPLES_PER_FRAME))
            if not put(out, samples, stop):
                return
        put(out, None, stop)
    except Exception as e:
        put(out, e, stop)


def generate(req: VideoRequest):
    avatar = avatars[req.voice]
    stop = threading.Event()
    voices: queue.Queue = queue.Queue(maxsize=2)
    threading.Thread(target=fetch_voice, args=(req, voices, stop), daemon=True).start()

    first = voices.get()  # antes de responder: si la voz falla, la app se entera y usa su respaldo
    if first is None or isinstance(first, Exception):
        stop.set()
        raise HTTPException(502, "No se pudo generar la voz") from first

    audio_read, audio_write = os.pipe()
    ffmpeg = subprocess.Popen(
        ["ffmpeg", "-v", "error", *NO_PROBE, "-thread_queue_size", "64", *RAW_VIDEO, "-i", "pipe:0",
         *NO_PROBE, "-thread_queue_size", "512", "-f", "s16le", "-ar", str(RATE), "-ch_layout", "mono", "-i", f"pipe:{audio_read}",
         "-map", "0:v", "-map", "1:a", *ENCODE, "-c:a", "aac", "-ar", "48000", "-b:a", "96k",
         "-f", "mp4", "-movflags", "+empty_moov+default_base_moof+frag_keyframe", "-frag_duration", "200000",
         "-flush_packets", "1", "pipe:1"],
        stdin=subprocess.PIPE, stdout=subprocess.PIPE, pass_fds=[audio_read],
    )  # fmt: skip
    os.close(audio_read)
    sounds: queue.Queue = queue.Queue()

    def write_audio():
        with open(audio_write, "wb", buffering=0) as pipe:
            while (samples := sounds.get()) is not None:
                try:
                    pipe.write((np.clip(samples, -1, 1) * 32767).astype("<i2").tobytes())
                except BrokenPipeError:
                    return

    def write_video():
        position, samples = req.start, first
        try:
            while samples is not None and not stop.is_set():
                if isinstance(samples, Exception):
                    raise samples
                sounds.put(samples)
                for frame in avatar.render(samples, position):
                    if stop.is_set():
                        return
                    ffmpeg.stdin.write(frame.tobytes())
                position += len(samples) // SAMPLES_PER_FRAME
                samples = get(voices, stop)
        except BrokenPipeError:
            pass
        except Exception:
            log.exception("Error generando el video")
        finally:
            sounds.put(None)
            try:
                ffmpeg.stdin.close()
            except BrokenPipeError:
                pass

    threading.Thread(target=write_audio, daemon=True).start()
    threading.Thread(target=write_video, daemon=True).start()

    async def stream():
        # Asíncrono para que, si el navegador se va, "finally" se ejecute al momento y la GPU quede libre.
        try:
            while data := await asyncio.to_thread(ffmpeg.stdout.read1, 65536):
                yield data
        finally:
            stop.set()
            ffmpeg.kill()
            threading.Thread(target=ffmpeg.wait, daemon=True).start()

    return stream()


@app.get("/health")
def health():
    return {"ok": True, "avatars": {name: len(a) for name, a in avatars.items()}}


@app.get("/avatar/{voice}")
def get_avatar(voice: str):
    if voice not in idle:
        raise HTTPException(404, "No hay video")
    return Response(idle[voice], media_type="video/mp4")


@app.post("/video")
def create_video(req: VideoRequest):
    if req.voice not in avatars:
        raise HTTPException(404, "No hay video para esa voz")
    return StreamingResponse(generate(req), media_type="video/mp4")
