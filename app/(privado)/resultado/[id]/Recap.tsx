"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";

/** Lo que necesita el recap (se calcula en el servidor). */
export type RecapData = {
  interviewId: string;
  puesto: string;
  entrevistador: string;
  personalidad: string;
  score: number;
  verdictLabel: string;
  headline: string;
  answers: number;
  totalWords: number;
  avgWords: number;
  topFiller: { word: string; count: number } | null;
  fillerTotal: number;
  best: { numero: number; pregunta: string; puntaje: number; bien: string } | null;
  competencies: { nombre: string; puntaje: number }[];
  body: { label: string; percent: number }[];
  improvement: { area: string; consejo: string } | null;
  nextSteps: string[];
};

const SLIDE_MS = 7000;

// Colores fijos: cada historia tiene su fondo, sin importar el tema claro u oscuro.
const THEMES = {
  ink: { bg: "#17140f", fg: "#f4efe5", accent: "#c8f135", muted: "rgb(244 239 229 / 0.65)" },
  lime: { bg: "#c8f135", fg: "#17140f", accent: "#17140f", muted: "rgb(23 20 15 / 0.65)" },
  coral: { bg: "#ff6b4a", fg: "#17140f", accent: "#17140f", muted: "rgb(23 20 15 / 0.7)" },
  paper: { bg: "#f5f1e8", fg: "#17140f", accent: "#c8401f", muted: "rgb(23 20 15 / 0.6)" },
} as const;

type Theme = keyof typeof THEMES;
type Slide = { theme: Theme; content: React.ReactNode };

const seenKey = (id: string) => `recap-visto-${id}`;

/** Entra con un pequeño salto; delay en ms para escalonar los elementos. */
function In({ delay = 0, className = "", children }: { delay?: number; className?: string; children: React.ReactNode }) {
  return (
    <div className={`motion-safe:animate-[recap-in_0.6s_cubic-bezier(.2,.9,.3,1.2)_both] ${className}`} style={{ animationDelay: `${delay}ms` }}>
      {children}
    </div>
  );
}

/** Número que cuenta desde 0. */
function CountUp({ to, ms = 1400 }: { to: number; ms?: number }) {
  const [n, setN] = useState(0);
  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      const id = requestAnimationFrame(() => setN(to));
      return () => cancelAnimationFrame(id);
    }
    let frame = 0;
    const start = performance.now();
    const tick = (t: number) => {
      const p = Math.min(1, (t - start) / ms);
      setN(Math.round(to * (1 - Math.pow(1 - p, 3))));
      if (p < 1) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [to, ms]);
  return <>{n}</>;
}

const eyebrow = "font-mono text-xs font-semibold uppercase tracking-[0.2em]";
const big = "font-display font-extrabold leading-[0.95] tracking-tight";

function buildSlides(d: RecapData): Slide[] {
  const slides: Slide[] = [];

  // 1. Portada
  slides.push({
    theme: "ink",
    content: (
      <>
        <In>
          <p className={eyebrow} style={{ color: THEMES.ink.accent }}>Tu recap</p>
        </In>
        <In delay={150}>
          <h2 className={`${big} mt-4 text-5xl`}>
            Tu entrevista para <span style={{ color: THEMES.ink.accent }}>{d.puesto}</span>
          </h2>
        </In>
        <In delay={450}>
          <p className="mt-6 text-lg" style={{ color: THEMES.ink.muted }}>
            Te tocó {d.entrevistador}, con un estilo <b style={{ color: THEMES.ink.fg }}>{d.personalidad.toLowerCase()}</b>. Veamos cómo te fue.
          </p>
        </In>
      </>
    ),
  });

  // 2. Tus números
  slides.push({
    theme: "coral",
    content: (
      <>
        <In>
          <p className={eyebrow}>En números</p>
        </In>
        <In delay={150}>
          <p className={`${big} mt-4 text-8xl`}>
            <CountUp to={d.totalWords} />
          </p>
          <p className="text-xl font-semibold">palabras dichas</p>
        </In>
        <In delay={500} className="mt-8 grid grid-cols-2 gap-3">
          <div className="rounded-2xl border-2 border-[#17140f] p-3">
            <p className={`${big} text-4xl`}>{d.answers}</p>
            <p className="text-sm">respuestas</p>
          </div>
          <div className="rounded-2xl border-2 border-[#17140f] p-3">
            <p className={`${big} text-4xl`}>{d.avgWords}</p>
            <p className="text-sm">palabras por respuesta</p>
          </div>
        </In>
        <In delay={800} className="mt-4 rounded-2xl bg-[#17140f] p-4 text-[#f4efe5]">
          {d.topFiller ? (
            <p>
              Tu muletilla favorita: <b className="text-[#c8f135]">“{d.topFiller.word}”</b>, {d.topFiller.count}{" "}
              {d.topFiller.count === 1 ? "vez" : "veces"}.
            </p>
          ) : (
            <p>Casi sin muletillas. Así se habla. 👏</p>
          )}
        </In>
      </>
    ),
  });

  // 3. Tu mejor momento
  if (d.best) {
    slides.push({
      theme: "lime",
      content: (
        <>
          <In>
            <p className={eyebrow}>Tu mejor momento</p>
          </In>
          <In delay={150}>
            <p className={`${big} mt-4 text-7xl`}>
              {d.best.puntaje}
              <span className="text-3xl">/10</span>
            </p>
            <p className="mt-1 font-mono text-sm">Pregunta {d.best.numero}</p>
          </In>
          <In delay={400}>
            <p className="mt-5 text-xl font-semibold leading-snug">“{d.best.pregunta}”</p>
          </In>
          <In delay={750}>
            <p className="mt-5 rounded-2xl bg-[#17140f] p-4 text-[#f4efe5]">{d.best.bien}</p>
          </In>
        </>
      ),
    });
  }

  // 4. Tu superpoder (competencias)
  if (d.competencies.length > 0) {
    const sorted = [...d.competencies].sort((a, b) => b.puntaje - a.puntaje);
    slides.push({
      theme: "paper",
      content: (
        <>
          <In>
            <p className={eyebrow} style={{ color: THEMES.paper.accent }}>Tu superpoder</p>
          </In>
          <In delay={150}>
            <h2 className={`${big} mt-4 text-5xl`}>{sorted[0].nombre}</h2>
          </In>
          <ul className="mt-8 flex flex-col gap-3">
            {sorted.map((c, i) => (
              <In key={c.nombre} delay={400 + i * 120}>
                <li>
                  <div className="flex justify-between text-sm font-semibold">
                    <span>{c.nombre}</span>
                    <span className="font-mono">{c.puntaje}/10</span>
                  </div>
                  <div className="mt-1 h-3 overflow-hidden rounded-full border-2 border-[#17140f] bg-white">
                    <div
                      className="h-full origin-left rounded-full motion-safe:animate-[recap-bar_1s_ease-out_both]"
                      style={{
                        width: `${c.puntaje * 10}%`,
                        background: i === 0 ? "#c8f135" : c.puntaje >= 6 ? "#17140f" : "#ff6b4a",
                        animationDelay: `${600 + i * 120}ms`,
                      }}
                    />
                  </div>
                </li>
              </In>
            ))}
          </ul>
        </>
      ),
    });
  }

  // 5. Lenguaje corporal
  if (d.body.length > 0) {
    slides.push({
      theme: "ink",
      content: (
        <>
          <In>
            <p className={eyebrow} style={{ color: THEMES.ink.accent }}>Lo que dijo tu cuerpo</p>
          </In>
          <div className="mt-6 grid grid-cols-2 gap-3">
            {d.body.map((b, i) => (
              <In key={b.label} delay={200 + i * 150}>
                <div className="rounded-2xl p-4" style={{ background: "rgb(244 239 229 / 0.08)" }}>
                  <p className={`${big} text-5xl`} style={{ color: b.percent >= 75 ? THEMES.ink.accent : "#ff8d72" }}>
                    <CountUp to={b.percent} />%
                  </p>
                  <p className="mt-1 text-sm" style={{ color: THEMES.ink.muted }}>
                    {b.label}
                  </p>
                </div>
              </In>
            ))}
          </div>
        </>
      ),
    });
  }

  // 6. Lo que más te va a subir el puntaje
  if (d.improvement) {
    slides.push({
      theme: "coral",
      content: (
        <>
          <In>
            <p className={eyebrow}>Tu siguiente nivel</p>
          </In>
          <In delay={150}>
            <h2 className={`${big} mt-4 text-5xl`}>{d.improvement.area}</h2>
          </In>
          <In delay={450}>
            <p className="mt-6 rounded-2xl bg-[#f5f1e8] p-4 text-lg">{d.improvement.consejo}</p>
          </In>
        </>
      ),
    });
  }

  // 7. El puntaje (al final, para dar suspenso)
  slides.push({
    theme: d.score >= 60 ? "lime" : "ink",
    content: (
      <div className="flex flex-col items-center text-center">
        <In>
          <p className={eyebrow}>Tu puntaje final</p>
        </In>
        <In delay={200}>
          <p className={`${big} mt-2 text-[9rem]`}>
            <CountUp to={d.score} ms={1800} />
          </p>
          <p className="-mt-2 font-mono text-sm">de 100</p>
        </In>
        <In delay={1900}>
          <span
            className="mt-6 inline-block rounded-full px-4 py-1.5 text-sm font-bold"
            style={d.score >= 60 ? { background: "#17140f", color: "#c8f135" } : { background: "#c8f135", color: "#17140f" }}
          >
            {d.verdictLabel}
          </span>
          <h2 className={`${big} mt-4 text-4xl`}>{d.headline}</h2>
        </In>
      </div>
    ),
  });

  // 8. Plan y cierre
  slides.push({
    theme: "paper",
    content: (
      <>
        <In>
          <p className={eyebrow} style={{ color: THEMES.paper.accent }}>Para la próxima</p>
        </In>
        <ol className="mt-5 flex flex-col gap-3">
          {d.nextSteps.slice(0, 3).map((s, i) => (
            <In key={i} delay={150 + i * 150}>
              <li className="flex gap-3 rounded-2xl border-2 border-[#17140f] bg-white p-3 shadow-[3px_3px_0_#17140f]">
                <span className={`${big} text-3xl text-[#c8401f]`}>0{i + 1}</span>
                <span className="pt-1 text-sm">{s}</span>
              </li>
            </In>
          ))}
        </ol>
      </>
    ),
  });

  return slides;
}

/** Recap tipo "historias": se abre solo la primera vez que ves el resultado. */
export function Recap({ data }: { data: RecapData }) {
  const [open, setOpen] = useState(false);
  const [index, setIndex] = useState(0);
  const [paused, setPaused] = useState(false);
  const slides = buildSlides(data);
  const last = slides.length - 1;
  const pressedAt = useRef(0);

  // La primera vez se abre solo (lo visto se recuerda en este navegador).
  useEffect(() => {
    let seen = true;
    try {
      seen = localStorage.getItem(seenKey(data.interviewId)) === "1";
    } catch {}
    if (seen) return;
    const id = requestAnimationFrame(() => {
      setOpen(true);
      try {
        localStorage.setItem(seenKey(data.interviewId), "1");
      } catch {}
    });
    return () => cancelAnimationFrame(id);
  }, [data.interviewId]);

  const close = useCallback(() => {
    setOpen(false);
    setIndex(0);
    setPaused(false);
  }, []);
  const next = useCallback(() => setIndex((i) => Math.min(i + 1, last)), [last]);
  const prev = useCallback(() => setIndex((i) => Math.max(i - 1, 0)), []);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
      else if (e.key === "ArrowRight" || e.key === " ") next();
      else if (e.key === "ArrowLeft") prev();
    };
    window.addEventListener("keydown", onKey);
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = "";
    };
  }, [open, close, next, prev]);

  const theme = THEMES[slides[index]?.theme ?? "ink"];

  return (
    <>
      <button
        onClick={() => setOpen(true)}
        className="inline-flex items-center gap-2 rounded-full border-2 border-ink bg-[#17140f] px-5 py-2.5 font-semibold text-[#f4efe5] shadow-hard-sm transition hover:-translate-y-0.5"
      >
        <span className="flex h-5 w-5 items-center justify-center rounded-full bg-brand text-[10px] text-[#17140f]">▶</span>
        Ver mi recap
      </button>

      {open && (
        <div
          className="fixed inset-0 z-[70]"
          role="dialog"
          aria-modal="true"
          aria-label="Recap de tu entrevista"
        >
          <div
            className="relative flex h-dvh w-full select-none flex-col overflow-hidden transition-colors duration-500"
            style={{ background: theme.bg, color: theme.fg }}
          >
            {/* Puntitos de fondo */}
            <div
              className="pointer-events-none absolute inset-0 opacity-60"
              style={{ backgroundImage: `radial-gradient(${theme.muted} 1px, transparent 1px)`, backgroundSize: "20px 20px", maskImage: "linear-gradient(to bottom, black, transparent 70%)" }}
            />

            {/* Barras de progreso */}
            <div className="relative z-10 flex gap-1.5 px-4 pt-4 sm:px-8 sm:pt-6">
              {slides.map((_, i) => (
                <div key={i} className="h-1 flex-1 overflow-hidden rounded-full" style={{ background: `${theme.muted}` }}>
                  {(i < index || (i === index && index === last)) && <div className="h-full w-full" style={{ background: theme.fg }} />}
                  {i === index && index !== last && (
                    <div
                      key={index}
                      className="h-full origin-left animate-[recap-progress_linear_both]"
                      style={{ background: theme.fg, animationDuration: `${SLIDE_MS}ms`, animationPlayState: paused ? "paused" : "running" }}
                      onAnimationEnd={next}
                    />
                  )}
                </div>
              ))}
            </div>

            <div className="relative z-10 flex items-center justify-between px-4 pt-3 sm:px-8">
              <span className="font-mono text-xs" style={{ color: theme.muted }}>
                entrevista<b>me</b> · recap
              </span>
              <button onClick={close} aria-label="Cerrar recap" className="rounded-full p-2 text-lg leading-none hover:bg-black/10">
                ✕
              </button>
            </div>

            {/* Contenido: tocar a la izquierda regresa, a la derecha avanza; mantener presionado pausa. */}
            <div
              className="relative z-10 flex flex-1 cursor-pointer flex-col justify-center overflow-y-auto px-7 pb-6 sm:px-10"
              onPointerDown={() => {
                pressedAt.current = Date.now();
                setPaused(true);
              }}
              onPointerUp={(e) => {
                setPaused(false);
                if (Date.now() - pressedAt.current > 350) return; // fue una pausa, no un toque
                const r = e.currentTarget.getBoundingClientRect();
                if (e.clientX - r.left < r.width / 3) prev();
                else next();
              }}
              onPointerLeave={() => setPaused(false)}
            >
              {/* En pantallas grandes el contenido se agranda en vez de quedarse chiquito en medio. */}
              <div key={index} className="mx-auto w-full max-w-md sm:[zoom:1.2] lg:[zoom:1.4]">
                {slides[index].content}
              </div>
            </div>

            {index === last && (
              <div className="relative z-10 mx-auto flex w-full max-w-md flex-col gap-2 px-7 pb-7 sm:pb-10">
                <button onClick={close} className="rounded-full bg-[#17140f] py-3 font-semibold text-[#f4efe5] transition hover:opacity-90">
                  Ver el reporte completo
                </button>
                <Link
                  href={`/nueva?puesto=${encodeURIComponent(data.puesto)}`}
                  className="rounded-full border-2 border-[#17140f] bg-[#c8f135] py-3 text-center font-semibold text-[#17140f]"
                >
                  Practicar otra vez
                </Link>
              </div>
            )}
          </div>
        </div>
      )}
    </>
  );
}
