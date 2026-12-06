import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { vmAvatar } from "@/lib/vm";

/** Video en bucle del entrevistador escuchando. 404 si la VM no tiene video. */
export async function GET(_request: Request, { params }: RouteContext<"/api/avatar/[voice]">) {
  const supabase = await createClient();
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) return NextResponse.json({ error: "No autorizado" }, { status: 401 });

  const { voice } = await params;
  if (voice !== "hombre" && voice !== "mujer") return NextResponse.json({ error: "No existe" }, { status: 404 });

  const res = await vmAvatar(voice).catch(() => null);
  if (!res) return NextResponse.json({ error: "No hay video" }, { status: 404 });
  return new Response(res.body, { headers: { "Content-Type": "video/mp4", "Cache-Control": "private, max-age=3600" } });
}
