"use client";

import { useCallback, useEffect, useRef } from "react";
import type { VoiceKind } from "@/lib/interviewers";

const MAX_CHUNK = 200; // XTTS corta las frases en español de más de ~239 caracteres

/** Divide el texto en frases para empezar a hablar sin esperar a que se genere todo. */
function splitText(text: string) {
  const sentences = text.match(/[^.!?]+[.!?]*/g) ?? [text];
  const out: string[] = [];
  for (const sentence of sentences.map((s) => s.trim()).filter(Boolean)) {
    // Una frase muy larga se parte por comas o, si no hay, por palabras.
    const pieces =
      sentence.length <= MAX_CHUNK ? [sentence] : (sentence.match(/.{1,200}(?:[,;:]|\s|$)/g) ?? [sentence]);
    for (const piece of pieces.map((p) => p.trim()).filter(Boolean)) {
      const last = out[out.length - 1];
      // Las frases muy cortas ("Entiendo.") suenan mejor unidas a la siguiente.
      if (last && last.length < 40 && last.length + piece.length < MAX_CHUNK) out[out.length - 1] = `${last} ${piece}`;
      else out.push(piece);
    }
  }
  return out;
}

async function fetchAudio(text: string, voice: VoiceKind, signal: AbortSignal) {
  const res = await fetch("/api/tts", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ text, voice }),
    signal,
  });
  if (!res.ok) throw new Error(`/api/tts ${res.status}`);
  return res.blob();
}

function play(blob: Blob, signal: AbortSignal, onStart?: () => void) {
  return new Promise<void>((resolve, reject) => {
    if (signal.aborted) return resolve();
    const url = URL.createObjectURL(blob);
    const audio = new Audio(url);
    const finish = (error?: unknown) => {
      signal.removeEventListener("abort", onAbort);
      audio.pause();
      URL.revokeObjectURL(url);
      if (error) reject(error);
      else resolve();
    };
    const onAbort = () => finish();
    signal.addEventListener("abort", onAbort);
    audio.onended = () => finish();
    audio.onerror = () => finish(new Error("No se pudo reproducir el audio"));
    audio.play().then(onStart, finish);
  });
}

/** Voz del entrevistador generada en nuestro servidor. */
export function useServerSpeech(voice: VoiceKind) {
  const current = useRef<AbortController | null>(null);

  const cancel = useCallback(() => {
    current.current?.abort();
    current.current = null;
  }, []);

  /** Habla y se resuelve al terminar (o al cancelar). Devuelve el texto que no se pudo decir ("" si todo salió bien). */
  const speak = useCallback(
    async (text: string, onStart?: () => void): Promise<string> => {
      cancel();
      const controller = new AbortController();
      current.current = controller;
      const { signal } = controller;

      const parts = splitText(text);
      const request = (i: number) => {
        if (i >= parts.length) return null;
        const audio = fetchAudio(parts[i], voice, signal);
        audio.catch(() => {}); // el error se atiende al llegar su turno
        return audio;
      };

      let i = 0;
      try {
        let next = request(0);
        for (; next; i++) {
          const blob = await next;
          next = request(i + 1); // se genera la siguiente frase mientras suena esta
          await play(blob, signal, i === 0 ? onStart : undefined);
          if (signal.aborted) return "";
        }
        return "";
      } catch (e) {
        if (signal.aborted) return "";
        console.warn("Voz del servidor:", e);
        return parts.slice(i).join(" ");
      }
    },
    [cancel, voice],
  );

  useEffect(() => cancel, [cancel]);

  return { speak, cancel };
}
