"""Voz natural (XTTS-v2). Servicio interno en 127.0.0.1:8001: solo lo usa main.py.

Va aparte y con su propio entorno de Python (venv-voz) para no mezclar sus
librerías con las de Whisper. Si este servicio falla, main.py usa Piper.
"""

import io
import logging
import os
import re
import textwrap
import threading
import wave
from pathlib import Path

import numpy as np
from fastapi import FastAPI, HTTPException, Response
from fastapi.responses import PlainTextResponse
from pydantic import BaseModel, Field
from TTS.api import TTS

SAMPLE_RATE = 24_000
DEFAULTS = {"hombre": "Luis Moray", "mujer": "Alma María"}
VOICES = {
    "hombre": os.getenv("VOZ_HOMBRE", DEFAULTS["hombre"]),
    "mujer": os.getenv("VOZ_MUJER", DEFAULTS["mujer"]),
}

log = logging.getLogger("uvicorn.error")
log.info("Cargando XTTS-v2...")
tts = TTS("tts_models/multilingual/multi-dataset/xtts_v2").to("cuda")
SPEAKERS = list(tts.speakers)

# Voces propias: cada carpeta de referencias/ es una voz y XTTS copia su timbre y acento.
# Usa solo grabaciones de personas que hayan dado su permiso.
model = tts.synthesizer.tts_model
for folder in sorted((Path(__file__).resolve().parent / "referencias").glob("*/")):
    clips = [str(p) for p in sorted(folder.glob("*.wav"))]
    if not clips:
        continue
    try:
        latent, embedding = model.get_conditioning_latents(
            audio_path=clips, gpt_cond_len=30, gpt_cond_chunk_len=4, sound_norm_refs=True
        )
        # El orden importa: XTTS lee los valores por posición.
        model.speaker_manager.speakers[folder.name] = {"gpt_cond_latent": latent, "speaker_embedding": embedding}
        SPEAKERS.append(folder.name)
    except Exception:
        log.exception("No se pudo cargar la voz %s", folder.name)

for kind, name in VOICES.items():
    if name not in SPEAKERS:
        log.error("La voz %r no existe: se usa %r", name, DEFAULTS[kind])
        VOICES[kind] = DEFAULTS[kind]

lock = threading.Lock()
app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)


class VozRequest(BaseModel):
    text: str = Field(min_length=1, max_length=3000)
    voice: str = "mujer"
    speaker: str | None = None  # para probar otras voces (muestras.sh)


def split_sentences(text: str) -> list[str]:
    """Frases sin el punto final: XTTS a veces lo lee ("...mucho gusto, punto") o inventa sonidos después."""
    out = []
    for sentence in re.findall(r"[^.!?]+[.!?]*", text):
        sentence = re.sub(r"[.\s]+$", "", sentence.strip())
        if re.search(r"\w", sentence):
            out += textwrap.wrap(sentence, 220)  # más largas, XTTS las corta
    return out


def trim_silence(samples: np.ndarray) -> np.ndarray:
    step = SAMPLE_RATE // 100
    blocks = samples[: len(samples) // step * step].reshape(-1, step)
    loud = np.flatnonzero(np.abs(blocks).max(axis=1) > 0.015)
    if len(loud) == 0:
        return samples
    return samples[max(0, loud[0] - 3) * step : (loud[-1] + 9) * step]


def say(sentence: str, speaker: str) -> np.ndarray:
    """Una frase. Si sale demasiado larga es que el modelo inventó algo: se repite y se usa la más corta."""
    limit = 1.2 + 0.11 * len(sentence)
    best = None
    for _ in range(3):
        with lock:
            raw = tts.tts(text=sentence, speaker=speaker, language="es", split_sentences=False)
        samples = trim_silence(np.asarray(raw, dtype=np.float32))
        if best is None or len(samples) < len(best):
            best = samples
        if len(best) <= limit * SAMPLE_RATE:
            break
    return best


def synthesize(text: str, speaker: str) -> bytes:
    pause = np.zeros(int(SAMPLE_RATE * 0.22), dtype=np.float32)
    parts = [p for sentence in split_sentences(text) for p in (say(sentence, speaker), pause)]
    samples = np.concatenate(parts) if parts else pause
    pcm = (np.clip(samples, -1, 1) * 32767).astype("<i2")
    buffer = io.BytesIO()
    with wave.open(buffer, "wb") as wav:
        wav.setnchannels(1)
        wav.setsampwidth(2)
        wav.setframerate(SAMPLE_RATE)
        wav.writeframes(pcm.tobytes())
    return buffer.getvalue()


# La primera vez es lenta: se hace al arrancar y no en plena entrevista.
synthesize("Hola, estoy lista para la entrevista.", VOICES["mujer"])


@app.get("/health")
def health():
    return {"ok": True, "voices": VOICES}


@app.get("/voces", response_class=PlainTextResponse)
def list_voices():
    return "\n".join(sorted(SPEAKERS)) + "\n"


@app.post("/tts")
def speak(req: VozRequest):
    speaker = req.speaker or VOICES.get(req.voice, VOICES["mujer"])
    if speaker not in SPEAKERS:
        raise HTTPException(422, "Esa voz no existe")
    try:
        return Response(synthesize(req.text, speaker), media_type="audio/wav")
    except Exception:
        log.exception("Error generando la voz")
        raise HTTPException(500, "No se pudo generar la voz")
