import type { Metadata } from "next";
import Link from "next/link";
import { Logo } from "@/components/Logo";
import { ThemeToggle } from "@/components/ThemeToggle";

export const metadata: Metadata = {
  title: "Política de privacidad · Entrevistame",
  description: "Qué datos usa Entrevistame, para qué y cómo borrarlos.",
};

const sections = [
  {
    title: "Qué datos usamos",
    items: [
      "Tu nombre, correo y foto de tu cuenta de Google, solo para iniciar sesión y mostrarte tu perfil.",
      "El CV en PDF que subes y el texto que sacamos de él, para armar preguntas sobre tu experiencia.",
      "Las ofertas de trabajo que pegas, tus respuestas transcritas y el feedback de cada entrevista.",
      "Un resumen numérico de tu lenguaje corporal (por ejemplo, cuánto miraste a la cámara).",
    ],
  },
  {
    title: "Qué no guardamos",
    items: [
      "Tu video: la cámara se analiza dentro de tu navegador y nunca sale de tu dispositivo.",
      "Tu audio: se envía a nuestro propio servidor para pasarlo a texto y se descarta en ese momento.",
    ],
  },
  {
    title: "Dónde se procesan",
    items: [
      "Tu cuenta, tu CV y tus entrevistas se guardan en Supabase, y cada usuario solo puede ver lo suyo.",
      "La inteligencia artificial (preguntas, voz, transcripción y video del entrevistador) corre en un servidor propio del proyecto. No enviamos tus datos a servicios de IA de terceros.",
    ],
  },
  {
    title: "Para qué los usamos",
    items: [
      "Únicamente para que practiques entrevistas y recibas feedback. No vendemos, compartimos ni usamos tus datos para publicidad.",
    ],
  },
  {
    title: "Cómo borrarlos",
    items: [
      "Puedes eliminar tu CV desde tu perfil en cualquier momento.",
      "Si quieres que borremos tu cuenta y todas tus entrevistas, pídelo al equipo del proyecto y lo hacemos.",
    ],
  },
];

export default function PrivacyPage() {
  return (
    <div className="flex flex-1 flex-col">
      <header className="mx-auto flex w-full max-w-3xl items-center justify-between px-4 py-5 sm:px-6">
        <Logo />
        <ThemeToggle />
      </header>

      <main className="mx-auto flex w-full max-w-3xl flex-1 flex-col gap-8 px-4 pb-16 pt-6 sm:px-6">
        <div className="flex flex-col gap-3">
          <h1 className="font-display text-4xl font-extrabold sm:text-5xl">Política de privacidad</h1>
          <p className="text-muted">
            Entrevistame es un prototipo académico de la UTH para practicar entrevistas de trabajo. Aquí te contamos,
            sin letra chiquita, qué hacemos con tu información.
          </p>
          <p className="font-mono text-xs text-muted">Última actualización: 5 de diciembre de 2026</p>
        </div>

        {sections.map((s) => (
          <section key={s.title} className="rounded-3xl border-2 border-ink bg-surface p-6 shadow-hard-sm">
            <h2 className="font-display text-xl font-bold">{s.title}</h2>
            <ul className="mt-3 flex list-disc flex-col gap-2 pl-5 text-muted">
              {s.items.map((item) => (
                <li key={item}>{item}</li>
              ))}
            </ul>
          </section>
        ))}

        <Link href="/" className="self-start font-semibold underline underline-offset-4">
          ← Volver al inicio
        </Link>
      </main>
    </div>
  );
}
