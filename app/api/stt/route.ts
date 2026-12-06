import { NextResponse } from "next/server";
import { AiError } from "@/lib/ai-error";
import { createClient } from "@/lib/supabase/server";
import { vmTranscribe } from "@/lib/vm";

export const maxDuration = 60;

const MAX_BYTES = 9 * 1024 * 1024;
const errorJson = (error: string, status: number) => NextResponse.json({ error }, { status });

/** Recibe la grabación de una respuesta y devuelve el texto. */
export async function POST(request: Request) {
  const supabase = await createClient();
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) return errorJson("Tu sesión expiró. Vuelve a iniciar sesión.", 401);

  if (Number(request.headers.get("content-length")) > MAX_BYTES) {
    return errorJson("La respuesta es demasiado larga.", 413);
  }
  const audio = await request.blob();
  if (audio.size === 0) return errorJson("No se grabó ningún audio.", 422);
  if (audio.size > MAX_BYTES) return errorJson("La respuesta es demasiado larga.", 413);

  try {
    return NextResponse.json({ text: await vmTranscribe(audio) });
  } catch (e) {
    if (!(e instanceof AiError)) console.error("Error en /api/stt:", e);
    return errorJson(e instanceof AiError ? e.userMessage : "No se pudo transcribir tu respuesta.", 502);
  }
}
