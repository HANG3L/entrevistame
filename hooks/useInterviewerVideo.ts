"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { VoiceKind } from "@/lib/interviewers";

const FPS = 25;
const START_DELAY_S = 2.2; // lo que suele tardar en empezar a hablar
const START_TIMEOUT_MS = 15_000;

/** Lee el códec H.264 exacto de la cabecera del MP4 (caja avcC). null si aún no ha llegado. */
function findCodec(bytes: Uint8Array) {
  for (let i = 0; i + 8 <= bytes.length; i++) {
    if (bytes[i] === 0x61 && bytes[i + 1] === 0x76 && bytes[i + 2] === 0x63 && bytes[i + 3] === 0x43) {
      const hex = [...bytes.subarray(i + 5, i + 8)].map((b) => b.toString(16).padStart(2, "0")).join("");
      return `video/mp4; codecs="avc1.${hex}, mp4a.40.2"`;
    }
  }
  return null;
}

const once = (target: EventTarget, event: string) =>
  new Promise<void>((resolve) => target.addEventListener(event, () => resolve(), { once: true }));

function concat(a: Uint8Array, b: Uint8Array) {
  const out = new Uint8Array(a.length + b.length);
  out.set(a);
  out.set(b, a.length);
  return out;
}

/** Pasa la respuesta al reproductor a medida que llega. */
async function pipe(body: ReadableStream<Uint8Array>, source: MediaSource) {
  const reader = body.getReader();
  let buffer: SourceBuffer | null = null;
  let pending: Uint8Array = new Uint8Array();
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (value) pending = concat(pending, value);
      if (!buffer) {
        const codec = findCodec(pending);
        if (codec) buffer = source.addSourceBuffer(codec);
      }
      if (buffer && pending.length > 0) {
        const updated = once(buffer, "updateend");
        buffer.appendBuffer(pending.slice());
        pending = new Uint8Array();
        await updated;
      }
      if (done) break;
    }
    if (!buffer) throw new Error("El video llegó vacío");
  } finally {
    if (source.readyState === "open") source.endOfStream();
  }
}

/**
 * Video del entrevistador (MuseTalk en la VM). Hay dos reproductores superpuestos:
 * uno en bucle escuchando y otro que aparece cuando habla.
 */
export function useInterviewerVideo(voice: VoiceKind, enabled: boolean) {
  const idleRef = useRef<HTMLVideoElement>(null);
  const talkRef = useRef<HTMLVideoElement>(null);
  const [idleSrc, setIdleSrc] = useState<string | null>(null);
  const [talking, setTalking] = useState(false);
  const current = useRef<AbortController | null>(null);

  // El bucle se descarga entero: así se puede saltar a cualquier punto sin cortes.
  useEffect(() => {
    if (!enabled || typeof MediaSource === "undefined") return;
    const controller = new AbortController();
    let url: string | null = null;
    fetch(`/api/avatar/${voice}`, { signal: controller.signal })
      .then((res) => (res.ok ? res.blob() : null))
      .then((blob) => {
        if (!blob || controller.signal.aborted) return;
        url = URL.createObjectURL(blob);
        setIdleSrc(url);
      })
      .catch(() => {}); // sin video: queda el avatar con la inicial
    return () => {
      controller.abort();
      if (url) URL.revokeObjectURL(url);
      setIdleSrc(null);
    };
  }, [voice, enabled]);

  const cancel = useCallback(() => {
    current.current?.abort();
    current.current = null;
  }, []);

  /** Habla y se resuelve al terminar (o al cancelar). Devuelve el texto si no se pudo, para usar solo la voz. onStart avisa cuando empieza a sonar. */
  const speak = useCallback(
    async (text: string, onStart?: () => void): Promise<string> => {
      const idle = idleRef.current;
      const talk = talkRef.current;
      if (!idle || !talk || !idle.duration) return text;

      cancel();
      const controller = new AbortController();
      const { signal } = controller;
      current.current = controller;
      const aborted = once(signal, "abort");

      let timedOut = false;
      const timer = window.setTimeout(() => {
        timedOut = true;
        controller.abort();
      }, START_TIMEOUT_MS);

      const source = new MediaSource();
      const url = URL.createObjectURL(source);
      let started = false;
      try {
        // Empieza en la misma postura que tendrá el bucle en ese momento.
        const start = Math.round((idle.currentTime + START_DELAY_S) * FPS);
        const res = await fetch("/api/video", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ text, voice, start }),
          signal,
        });
        if (!res.ok || !res.body) return text;

        const opened = once(source, "sourceopen");
        talk.src = url;
        await Promise.race([opened, aborted]);
        if (signal.aborted) return timedOut ? text : "";

        const failed = new Promise<never>((_, reject) => {
          talk.onerror = () => reject(talk.error ?? new Error("No se pudo reproducir el video"));
        });
        const ended = once(talk, "ended");
        const sent = pipe(res.body, source);
        sent.catch(() => {}); // se atiende abajo

        await Promise.race([talk.play(), failed, aborted, sent.then(() => new Promise<never>(() => {}))]);
        if (signal.aborted) return timedOut ? text : "";
        window.clearTimeout(timer);
        started = true;
        setTalking(true);
        onStart?.();

        await Promise.race([ended, failed, aborted]);
        if (signal.aborted) return "";

        // El bucle continúa desde donde quedó la persona al callarse.
        const seeked = once(idle, "seeked");
        idle.currentTime = (start / FPS + talk.currentTime) % idle.duration;
        await Promise.race([seeked, aborted, new Promise((r) => setTimeout(r, 300))]);
        return "";
      } catch (e) {
        if (signal.aborted && !timedOut) return "";
        console.warn("Video del entrevistador:", e);
        return started ? "" : text;
      } finally {
        window.clearTimeout(timer);
        controller.abort(); // por si la descarga sigue abierta
        // Si ya empezó otra frase, el reproductor es suyo.
        if (current.current === controller || current.current === null) {
          talk.onerror = null;
          talk.pause();
          setTalking(false);
        }
        URL.revokeObjectURL(url);
      }
    },
    [cancel, voice],
  );

  useEffect(() => cancel, [cancel]);

  return { idleRef, talkRef, idleSrc, talking, speak, cancel };
}
