"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";

const noopSubscribe = () => () => {};
const isSupported = () => typeof MediaRecorder !== "undefined";
const FORMATS = ["audio/webm;codecs=opus", "audio/ogg;codecs=opus", "audio/mp4"];

/**
 * Graba el micrófono y lo transcribe en nuestro servidor (Whisper).
 * Funciona en cualquier navegador; el texto llega al terminar de hablar.
 */
export function useServerRecognition() {
  const supported = useSyncExternalStore(noopSubscribe, isSupported, () => true);
  const [listening, setListening] = useState(false);
  const [transcript, setTranscript] = useState("");

  const recorder = useRef<MediaRecorder | null>(null);
  const chunks = useRef<Blob[]>([]);
  // Se conserva hasta transcribirla, para reintentar sin que el usuario repita la respuesta.
  const recording = useRef<Blob | null>(null);

  const discard = useCallback(() => {
    const rec = recorder.current;
    recorder.current = null;
    recording.current = null;
    if (rec && rec.state !== "inactive") {
      rec.ondataavailable = null;
      rec.onstop = null;
      rec.stop();
    }
  }, []);

  const start = useCallback(
    (stream: MediaStream) => {
      discard();
      setTranscript("");
      const mimeType = FORMATS.find((f) => MediaRecorder.isTypeSupported(f));
      const rec = new MediaRecorder(stream, { mimeType, audioBitsPerSecond: 32_000 });
      const parts: Blob[] = [];
      chunks.current = parts;
      rec.ondataavailable = (e) => {
        if (e.data.size > 0) parts.push(e.data);
      };
      rec.start();
      recorder.current = rec;
      setListening(true);
    },
    [discard],
  );

  /** Termina de grabar y devuelve la transcripción. Si falla, llamarla otra vez reintenta. */
  const stop = useCallback(async () => {
    const rec = recorder.current;
    if (rec) {
      recorder.current = null;
      if (rec.state !== "inactive") {
        await new Promise<void>((resolve) => {
          rec.onstop = () => resolve();
          rec.stop();
        });
      }
      recording.current = new Blob(chunks.current, { type: rec.mimeType });
      setListening(false);
    }
    const audio = recording.current;
    if (!audio || audio.size === 0) return "";

    const res = await fetch("/api/stt", { method: "POST", body: audio }).catch(() => null);
    if (!res) throw new Error("Se perdió la conexión con el servidor.");
    const data = (await res.json().catch(() => ({}))) as { text?: string; error?: string };
    if (!res.ok) throw new Error(data.error ?? "No se pudo transcribir tu respuesta.");

    recording.current = null;
    const text = (data.text ?? "").trim();
    setTranscript(text);
    return text;
  }, []);

  /** Deja de grabar y descarta lo dicho. */
  const abort = useCallback(() => {
    discard();
    setListening(false);
  }, [discard]);

  useEffect(() => discard, [discard]);

  return { supported, listening, transcript, start, stop, abort };
}
