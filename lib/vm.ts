import "server-only";
import { AiError, type JsonOptions } from "@/lib/ai-error";
import type { VoiceKind } from "@/lib/interviewers";

// Servidor de modelos propios (carpeta vm/): Ollama, Whisper y la voz del entrevistador.
const VM_URL = (process.env.VM_URL ?? "").replace(/\/+$/, "");
const API_TOKEN = process.env.API_TOKEN ?? "";

export const isVmConfigured = Boolean(VM_URL && API_TOKEN);

/** Llama a la VM con el token. Lanza AiError si no responde o devuelve un error. */
async function vmFetch(path: string, body: BodyInit | null, opts: { json?: boolean; timeoutMs: number; signal?: AbortSignal }) {
  if (!isVmConfigured) throw new AiError("Falta VM_URL o API_TOKEN", "El servidor de IA no está configurado.");

  // Sin HTTPS el token viajaría a la vista: solo se permite por el túnel SSH (localhost).
  const { protocol, hostname } = new URL(VM_URL);
  if (protocol !== "https:" && hostname !== "127.0.0.1" && hostname !== "localhost") {
    throw new AiError("VM_URL debe usar https", "El servidor de IA está mal configurado.");
  }

  let res: Response;
  try {
    res = await fetch(`${VM_URL}${path}`, {
      method: body === null ? "GET" : "POST",
      headers: { "x-api-token": API_TOKEN, ...(opts.json ? { "Content-Type": "application/json" } : {}) },
      body,
      cache: "no-store",
      signal: AbortSignal.any([AbortSignal.timeout(opts.timeoutMs), ...(opts.signal ? [opts.signal] : [])]),
    });
  } catch (e) {
    if (!opts.signal?.aborted) console.error(`VM ${path} no respondió:`, e);
    throw new AiError(
      String(e),
      "No se pudo conectar con el servidor de IA. Revisa que la VM esté encendida y el túnel abierto.",
    );
  }
  if (!res.ok) {
    const detail = (await res.text().catch(() => "")).slice(0, 300);
    console.error(`VM ${path} respondió ${res.status}:`, detail);
    throw new AiError(
      `VM ${path} ${res.status}`,
      res.status === 401
        ? "El servidor de IA rechazó el token. Revisa API_TOKEN."
        : "El servidor de IA tuvo un problema. Intenta de nuevo.",
    );
  }
  return res;
}

/** Pide una respuesta en JSON al modelo de Ollama. */
export async function vmJson<T>(prompt: string, opts: JsonOptions = {}): Promise<T> {
  const body = JSON.stringify({
    prompt,
    system: opts.system,
    schema: opts.schema,
    temperature: opts.temperature,
  });
  const res = await vmFetch("/llm", body, { json: true, timeoutMs: 180_000 });
  return ((await res.json()) as { data: T }).data;
}

/** Transcribe un audio en español con Whisper. */
export async function vmTranscribe(audio: Blob) {
  const form = new FormData();
  form.append("audio", audio, "respuesta");
  const res = await vmFetch("/stt", form, { timeoutMs: 60_000 });
  return ((await res.json()) as { text: string }).text;
}

/** Convierte texto en voz (WAV). */
export async function vmSpeak(text: string, voice: VoiceKind) {
  const res = await vmFetch("/tts", JSON.stringify({ text, voice }), { json: true, timeoutMs: 45_000 });
  return res.arrayBuffer();
}

/** Video (MP4) del entrevistador hablando. Llega por partes, mientras se genera. */
export function vmVideo(text: string, voice: VoiceKind, start: number, signal: AbortSignal) {
  return vmFetch("/video", JSON.stringify({ text, voice, start }), { json: true, timeoutMs: 120_000, signal });
}

/** Video en bucle del entrevistador escuchando. */
export function vmAvatar(voice: VoiceKind) {
  return vmFetch(`/avatar/${voice}`, null, { timeoutMs: 15_000 });
}
