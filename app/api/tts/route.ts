import { NextResponse } from "next/server";
import { AiError } from "@/lib/ai-error";
import { createClient } from "@/lib/supabase/server";
import { vmSpeak } from "@/lib/vm";

export const maxDuration = 60;

const MAX_CHARS = 3000;
const errorJson = (error: string, status: number) => NextResponse.json({ error }, { status });

/** Devuelve el audio (WAV) de lo que dice el entrevistador. */
export async function POST(request: Request) {
  const supabase = await createClient();
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) return errorJson("Tu sesión expiró. Vuelve a iniciar sesión.", 401);

  const body = (await request.json().catch(() => null)) as { text?: unknown; voice?: unknown } | null;
  const text = typeof body?.text === "string" ? body.text.trim().slice(0, MAX_CHARS) : "";
  const voice = body?.voice === "hombre" ? "hombre" : "mujer";
  if (!text) return errorJson("Falta el texto.", 422);

  try {
    return new Response(await vmSpeak(text, voice), {
      headers: { "Content-Type": "audio/wav", "Cache-Control": "no-store" },
    });
  } catch (e) {
    if (!(e instanceof AiError)) console.error("Error en /api/tts:", e);
    return errorJson(e instanceof AiError ? e.userMessage : "No se pudo generar la voz.", 502);
  }
}
