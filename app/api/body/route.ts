import { NextResponse } from "next/server";
import { addBody, emptyBody, parseBody } from "@/lib/body";
import { createClient } from "@/lib/supabase/server";

const MAX_MS = 60 * 60 * 1000; // por envío: una respuesta no dura más de una hora
const errorJson = (error: string, status: number) => NextResponse.json({ error }, { status });

/** Suma los tiempos de lenguaje corporal de una respuesta a los de la entrevista. */
export async function POST(request: Request) {
  const supabase = await createClient();
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) return errorJson("No autorizado", 401);

  const payload = (await request.json().catch(() => null)) as { interviewId?: unknown; times?: unknown } | null;
  const times = parseBody(payload?.times);
  if (typeof payload?.interviewId !== "string" || !times || Object.values(times).some((ms) => ms > MAX_MS)) {
    return errorJson("Datos no válidos", 422);
  }

  // RLS: solo encuentra entrevistas del usuario con sesión.
  const { data: row, error } = await supabase
    .from("interviews")
    .select("body_language")
    .eq("id", payload.interviewId)
    .maybeSingle<{ body_language: unknown }>();
  if (error) {
    console.error("Lenguaje corporal (¿ejecutaste supabase/migrations/004_body_language.sql?):", error.message);
    return errorJson("No se pudo guardar", 500);
  }
  if (!row) return errorJson("Entrevista no encontrada", 404);

  const { error: updateError } = await supabase
    .from("interviews")
    .update({ body_language: addBody(parseBody(row.body_language) ?? emptyBody(), times) })
    .eq("id", payload.interviewId);
  if (updateError) {
    console.error("Error guardando el lenguaje corporal:", updateError.message);
    return errorJson("No se pudo guardar", 500);
  }
  return NextResponse.json({ ok: true });
}
