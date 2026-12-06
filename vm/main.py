"""Servidor de modelos de Entrevistame (corre en la VM con GPU).

Solo ofrece los modelos; la lógica de la entrevista vive en Next.js.
  POST /stt  audio -> texto   (faster-whisper)
  POST /llm  prompt -> JSON   (Ollama)
  POST /tts  texto -> WAV     (XTTS en voz.py; Piper de respaldo)
  POST /video   texto -> MP4 que se transmite mientras se genera (video.py)
  GET  /avatar/{voz}  video en reposo del entrevistador
Todas las rutas exigen el header x-api-token.
"""

import hmac
import io
import json
import logging
import os
import re
import threading
import time
import wave
from pathlib import Path
from typing import Literal

import anyio
import httpx
from fastapi import Depends, FastAPI, File, Header, HTTPException, Response, UploadFile
from fastapi.responses import StreamingResponse
from faster_whisper import WhisperModel
from piper import PiperVoice
from pydantic import BaseModel, Field

BASE = Path(__file__).resolve().parent
TOKEN = (BASE / "token.txt").read_text().strip()
if len(TOKEN) < 32:
    raise RuntimeError("token.txt está vacío o es muy corto. Ejecuta install.sh.")

OLLAMA_URL = os.getenv("OLLAMA_URL", "http://127.0.0.1:11434")
LLM_MODEL = os.getenv("LLM_MODEL", "qwen2.5:7b")
WHISPER_MODEL = os.getenv("WHISPER_MODEL", "turbo")
WHISPER_DEVICE = os.getenv("WHISPER_DEVICE", "cuda")
VOZ_URL = os.getenv("VOZ_URL", "http://127.0.0.1:8001")
VIDEO_URL = os.getenv("VIDEO_URL", "http://127.0.0.1:8002")
PIPER_VOICES = {"mujer": "es_MX-claude-high", "hombre": "es_MX-ald-medium"}

MAX_AUDIO_BYTES = 15 * 1024 * 1024

log = logging.getLogger("uvicorn.error")

log.info("Cargando Whisper (%s, %s)...", WHISPER_MODEL, WHISPER_DEVICE)
whisper = WhisperModel(
    WHISPER_MODEL,
    device=WHISPER_DEVICE,
    compute_type="float16" if WHISPER_DEVICE == "cuda" else "int8",
)
log.info("Cargando Piper...")
piper = {
    kind: PiperVoice.load(str(path))
    for kind, name in PIPER_VOICES.items()
    if (path := BASE / "voces" / f"{name}.onnx").exists()
}

# Cada modelo atiende una petición a la vez.
whisper_lock = threading.Lock()
piper_lock = threading.Lock()


def preload_llm() -> None:
    """Carga el modelo en la GPU al encender la VM: si no, la primera persona espera más de un minuto."""
    for _ in range(10):
        try:
            httpx.post(f"{OLLAMA_URL}/api/generate", json={"model": LLM_MODEL, "keep_alive": -1}, timeout=300).raise_for_status()
            log.info("Modelo %s cargado", LLM_MODEL)
            return
        except httpx.HTTPError as e:
            log.warning("Ollama aún no responde (%s)", type(e).__name__)
            time.sleep(5)


threading.Thread(target=preload_llm, daemon=True).start()


def require_token(x_api_token: str = Header(default="")) -> None:
    if not hmac.compare_digest(x_api_token.encode(), TOKEN.encode()):
        raise HTTPException(401, "No autorizado")


app = FastAPI(
    title="Entrevistame",
    dependencies=[Depends(require_token)],
    docs_url=None,
    redoc_url=None,
    openapi_url=None,
)


def is_up(url: str) -> bool:
    try:
        return httpx.get(f"{url}/health", timeout=3).is_success
    except httpx.HTTPError:
        return False


@app.get("/health")
def health():
    return {"ok": True, "llm": LLM_MODEL, "stt": WHISPER_MODEL, "tts": "xtts" if is_up(VOZ_URL) else "piper", "video": is_up(VIDEO_URL)}


@app.post("/stt")
def stt(audio: UploadFile = File(...)):
    data = audio.file.read(MAX_AUDIO_BYTES + 1)
    if not data:
        raise HTTPException(422, "El audio está vacío")
    if len(data) > MAX_AUDIO_BYTES:
        raise HTTPException(413, "El audio es demasiado grande")
    try:
        with whisper_lock:
            segments, _ = whisper.transcribe(
                io.BytesIO(data),
                language="es",
                vad_filter=True,  # ignora los silencios
                condition_on_previous_text=False,
            )
            # La transcripción ocurre al recorrer los segmentos.
            text = " ".join(s.text.strip() for s in segments).strip()
    except Exception:
        log.exception("Error en /stt")
        raise HTTPException(500, "No se pudo transcribir el audio")
    return {"text": text}


class LlmRequest(BaseModel):
    prompt: str = Field(min_length=1, max_length=60_000)
    system: str = Field(default="", max_length=10_000)
    # Esquema JSON de la respuesta; sin él, devuelve cualquier JSON válido.
    # (alias porque "schema" ya es un nombre de pydantic)
    json_schema: dict | None = Field(default=None, alias="schema")
    temperature: float = Field(default=0.5, ge=0, le=2)


@app.post("/llm")
def llm(req: LlmRequest):
    messages = [{"role": "user", "content": req.prompt}]
    if req.system:
        messages.insert(0, {"role": "system", "content": req.system})
    try:
        res = httpx.post(
            f"{OLLAMA_URL}/api/chat",
            json={
                "model": LLM_MODEL,
                "messages": messages,
                "stream": False,
                "format": req.json_schema or "json",
                "options": {"temperature": req.temperature, "num_predict": 6000},
            },
            timeout=180,
        )
        res.raise_for_status()
        body = res.json()
    except httpx.HTTPError:
        log.exception("Error llamando a Ollama")
        raise HTTPException(502, "Ollama no respondió")

    try:
        data = json.loads(body["message"]["content"])
    except (KeyError, ValueError):
        log.error("Respuesta de Ollama sin JSON válido (done_reason=%s)", body.get("done_reason"))
        raise HTTPException(502, "El modelo no devolvió un JSON válido")
    return {"data": data, "model": LLM_MODEL}


class TtsRequest(BaseModel):
    text: str = Field(min_length=1, max_length=3000)
    voice: Literal["hombre", "mujer"] = "mujer"


def speakable(text: str) -> str:
    """Cambia las abreviaturas que las voces leen mal."""
    text = re.sub(r"\bJr\b\.?", "junior", text, flags=re.IGNORECASE)
    return re.sub(r"\bSr\b\.?", "senior", text)


@app.post("/tts")
def tts(req: TtsRequest):
    text = speakable(req.text)

    try:
        res = httpx.post(f"{VOZ_URL}/tts", json={"text": text, "voice": req.voice}, timeout=25)
        res.raise_for_status()
        return Response(res.content, media_type="audio/wav")
    except httpx.HTTPError as e:
        log.warning("Voz natural no disponible (%s): se usa Piper", type(e).__name__)

    buffer = io.BytesIO()
    try:
        voice = piper.get(req.voice) or next(iter(piper.values()))
        with piper_lock, wave.open(buffer, "wb") as wav:
            voice.synthesize_wav(text, wav)
    except Exception:
        log.exception("Error en /tts")
        raise HTTPException(500, "No se pudo generar la voz")
    return Response(buffer.getvalue(), media_type="audio/wav")


class VideoRequest(TtsRequest):
    start: int = Field(default=0, ge=0, le=100_000)  # cuadro del bucle de reposo en el que empieza


@app.post("/video")
async def video(req: VideoRequest):
    client = httpx.AsyncClient(timeout=httpx.Timeout(30, connect=3))
    body = {"text": speakable(req.text), "voice": req.voice, "start": req.start}
    try:
        upstream = await client.send(client.build_request("POST", f"{VIDEO_URL}/video", json=body), stream=True)
    except httpx.HTTPError as e:
        await client.aclose()
        raise HTTPException(503, f"Video no disponible ({type(e).__name__})")
    if not upstream.is_success:
        await upstream.aclose()
        await client.aclose()
        raise HTTPException(503, "Video no disponible")

    async def stream():
        try:
            async for data in upstream.aiter_raw():
                yield data
        finally:  # también si el navegador cancela: al cerrar la conexión, video.py deja de generar
            with anyio.CancelScope(shield=True):
                await upstream.aclose()
                await client.aclose()

    return StreamingResponse(stream(), media_type="video/mp4")


@app.get("/avatar/{voice}")
def avatar(voice: Literal["hombre", "mujer"]):
    try:
        res = httpx.get(f"{VIDEO_URL}/avatar/{voice}", timeout=10)
        res.raise_for_status()
    except httpx.HTTPError:
        raise HTTPException(404, "No hay video")
    return Response(res.content, media_type="video/mp4")
