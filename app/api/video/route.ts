import { NextResponse } from "next/server";
import { AiError } from "@/lib/ai-error";
import { createClient } from "@/lib/supabase/server";
import { vmVideo } from "@/lib/vm";

export const maxDuration = 60;

const MAX_CHARS = 3000;
const errorJson = (error: string, status: number) => NextResponse.json({ error }, { status });

/** Transmite el video del entrevistador diciendo un texto, mientras la VM lo genera. */
export async function POST(request: Request) {
  const supabase = await createClient();
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) return errorJson("Tu sesión expiró. Vuelve a iniciar sesión.", 401);

  const body = (await request.json().catch(() => null)) as { text?: unknown; voice?: unknown; start?: unknown } | null;
  const text = typeof body?.text === "string" ? body.text.trim().slice(0, MAX_CHARS) : "";
  const voice = body?.voice === "hombre" ? "hombre" : "mujer";
  const start = typeof body?.start === "number" && body.start >= 0 && body.start < 100_000 ? Math.floor(body.start) : 0;
  if (!text) return errorJson("Falta el texto.", 422);

  try {
    // Si el navegador cancela, se corta también la petición a la VM y deja de usar la GPU.
    const res = await vmVideo(text, voice, start, request.signal);
    return new Response(res.body, { headers: { "Content-Type": "video/mp4", "Cache-Control": "no-store" } });
  } catch (e) {
    if (!(e instanceof AiError)) console.error("Error en /api/video:", e);
    return errorJson("El video no está disponible.", 502);
  }
}
