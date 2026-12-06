"use client";

import { useEffect, useState } from "react";

const TIPS = [
  "Responde con el método STAR: situación, tarea, acción y resultado.",
  "Un ejemplo concreto vale más que tres adjetivos.",
  "Si no sabes algo, dilo y cuenta cómo lo aprenderías.",
  "Hablar un poco más lento suena más seguro.",
  "Prepara una pregunta para el final: muestra interés.",
  "Mira a la cámara como si fuera la persona que te entrevista.",
];

type Props = {
  title: string;
  /** Pasos que se van marcando con el tiempo; el último se queda activo hasta terminar. */
  steps: string[];
  /** Segundos por paso. */
  stepSeconds?: number;
  /** Fuerza el tema (la sala siempre es oscura). */
  theme?: "dark";
};

/** Pantalla de carga a pantalla completa mientras la IA trabaja. */
export function FullScreenLoader({ title, steps, stepSeconds = 6, theme }: Props) {
  const [step, setStep] = useState(0);
  const [tip, setTip] = useState(0);

  useEffect(() => {
    const s = window.setInterval(() => setStep((i) => Math.min(i + 1, steps.length - 1)), stepSeconds * 1000);
    const t = window.setInterval(() => setTip((i) => (i + 1) % TIPS.length), 7000);
    return () => {
      window.clearInterval(s);
      window.clearInterval(t);
    };
  }, [steps.length, stepSeconds]);

  return (
    <div
      data-theme={theme}
      role="status"
      aria-live="polite"
      className="dots fixed inset-0 z-[60] flex flex-col items-center justify-center gap-10 overflow-y-auto bg-bg px-4 py-10 text-ink"
    >
      {/* Burbuja del logo "escribiendo" */}
      <div className="relative">
        <span className="absolute inset-0 rounded-[2rem] bg-brand/40 motion-safe:animate-ping" />
        <div className="relative flex h-24 w-32 items-center justify-center gap-2.5 rounded-[2rem] rounded-bl-md border-[3px] border-ink bg-brand shadow-hard">
          {[0, 1, 2].map((i) => (
            <span
              key={i}
              className="h-3.5 w-3.5 rounded-full bg-[#17140f] motion-safe:animate-bounce"
              style={{ animationDelay: `${i * 150}ms` }}
            />
          ))}
        </div>
      </div>

      <div className="flex w-full max-w-md flex-col items-center gap-6 text-center">
        <h1 className="font-display text-3xl font-extrabold sm:text-4xl">{title}</h1>

        <div className="h-2.5 w-full overflow-hidden rounded-full border-2 border-ink bg-surface">
          <div className="h-full w-1/3 rounded-full bg-coral motion-safe:animate-[loader-slide_1.4s_ease-in-out_infinite]" />
        </div>

        <ol className="flex w-full flex-col gap-2.5 text-left">
          {steps.map((s, i) => (
            <li
              key={s}
              className={`flex items-center gap-3 rounded-2xl border-2 px-4 py-2.5 transition ${
                i === step ? "border-ink bg-surface shadow-hard-sm" : "border-transparent"
              } ${i > step ? "opacity-40" : ""}`}
            >
              <span
                className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full font-mono text-xs font-bold ${
                  i < step ? "bg-ok text-[#17140f]" : i === step ? "bg-brand text-[#17140f]" : "bg-surface-2 text-muted"
                }`}
              >
                {i < step ? "✓" : i + 1}
              </span>
              <span className={i === step ? "font-semibold" : ""}>
                {s}
                {i === step && <span className="motion-safe:animate-pulse">…</span>}
              </span>
            </li>
          ))}
        </ol>
      </div>

      <p className="max-w-md text-center text-sm text-muted">
        <span className="font-mono text-xs uppercase tracking-widest text-coral-text">Tip · </span>
        {TIPS[tip]}
      </p>
    </div>
  );
}
