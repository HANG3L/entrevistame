import { NextResponse } from "next/server";
import { AiError, generateJson } from "@/lib/ai";
import { withoutGreeting, type InterviewRow, type PlannedQuestion, type Turn, type TurnKind, type TurnResponse } from "@/lib/interview";
import { interviewerPersonality } from "@/lib/interviewers";
import { TURN_SCHEMA, TURN_SYSTEM, turnPrompt } from "@/lib/prompts";
import { createClient } from "@/lib/supabase/server";

const MAX_ANSWER_CHARS = 4000;

type Decision = { accion: "repreguntar" | "aclarar" | "siguiente"; reaccion: string; texto: string };

const clean = (s: string | undefined) => (s ?? "").replace(/[*_#`]/g, "").replace(/\s+/g, " ").trim();

/** El candidato pide que le repitan o expliquen la pregunta (solo en respuestas cortas). */
function asksToRepeat(answer: string) {
  return (
    answer.split(/\s+/).length <= 25 &&
    /rep[ií]t|rep[ií]te|no (te |le |la |lo )?(entend|entiend|escuch|o[ií])|a qu[eé] te refieres|qu[eé] quieres decir|no me qued[oó] clar|expl[ií]ca(me|rme)/i.test(answer)
  );
}

/** Corrige lo que los modelos pequeños suelen confundir al decidir el turno. */
function normalizeDecision(d: Decision, question: PlannedQuestion, answer: string): Decision {
  let reaccion = clean(d.reaccion);
  let texto = clean(d.texto);

  if (asksToRepeat(answer)) {
    return { accion: "aclarar", reaccion: "Claro, te lo explico de otra forma.", texto: texto || question.pregunta };
  }
  // A veces ponen la pregunta en "reaccion" en vez de "texto": se quita y se conserva el comentario (y su tono).
  if (reaccion.includes("?")) {
    const asked = reaccion.match(/¿?[^.!?¿]*\?/g)?.join(" ").trim() ?? "";
    if (d.accion !== "siguiente" && !texto) texto = asked;
    const rest = reaccion.replace(/¿?[^.!?¿]*\?/g, "").replace(/[\s,;:]+$/, "").trim();
    reaccion = rest ? (/[.!]$/.test(rest) ? rest : `${rest}.`) : "Entiendo.";
  }
  // En el cierre no se insiste: si no tiene preguntas, la entrevista termina.
  if (d.accion === "siguiente" || question.tipo === "cierre" || !texto) {
    return { accion: "siguiente", reaccion: reaccion || "Entiendo.", texto: "" };
  }
  // Solo se "aclara" cuando lo pidió; si no, sonaría raro decir que se explica de otra forma.
  if (d.accion === "aclarar") reaccion = "Entiendo.";
  return { accion: "repreguntar", reaccion, texto };
}

const errorJson = (error: string, status: number) => NextResponse.json({ error }, { status });

/**
 * Avanza la entrevista un turno.
 * - Sin respuesta y sin turnos previos: empieza (saludo + primera pregunta).
 * - Sin respuesta y con turnos: devuelve lo último que dijo la IA (para retomar).
 * - Con respuesta: la guarda y decide si repreguntar, aclarar o pasar a la siguiente.
 */
export async function POST(request: Request) {
  const supabase = await createClient();
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) return errorJson("No autorizado", 401);

  const body = (await request.json().catch(() => null)) as { interviewId?: unknown; answer?: unknown } | null;
  const interviewId = typeof body?.interviewId === "string" ? body.interviewId : "";
  const answer = typeof body?.answer === "string" ? body.answer.trim().slice(0, MAX_ANSWER_CHARS) : "";

  // RLS: solo encuentra entrevistas del usuario con sesión.
  const { data: interview } = await supabase
    .from("interviews")
    .select("id, job_title, level, plan, status, created_at")
    .eq("id", interviewId)
    .maybeSingle<InterviewRow>();
  if (!interview?.plan) return errorJson("Entrevista no encontrada", 404);

  const plan = interview.plan;
  const total = plan.preguntas.length;

  const { data: turnRows, error: turnsError } = await supabase
    .from("turns")
    .select("role, content, position, question_id, kind")
    .eq("interview_id", interview.id)
    .order("position");
  if (turnsError) {
    console.error("Error leyendo turnos:", turnsError.message);
    return errorJson("No se pudo leer la entrevista. ¿Ejecutaste supabase/migrations/002_turn_meta.sql?", 500);
  }
  const turns = (turnRows ?? []) as Turn[];

  const numberOf = (questionId: number | null) =>
    Math.max(0, plan.preguntas.findIndex((q) => q.id === questionId)) + 1;

  async function addTurns(rows: Omit<Turn, "position">[]) {
    const { error } = await supabase.from("turns").insert(
      rows.map((r, i) => ({ ...r, interview_id: interview!.id, position: turns.length + i })),
    );
    if (error) throw new Error(error.message);
  }

  try {
    // --- Entrevista terminada ---
    if (interview.status === "terminada") {
      const last = turns.findLast((t) => t.role === "ia");
      return NextResponse.json<TurnResponse>({
        say: last?.content ?? "La entrevista ya terminó.",
        kind: "despedida",
        questionNumber: total,
        totalQuestions: total,
        done: true,
      });
    }

    // --- Inicio ---
    if (turns.length === 0) {
      const first = plan.preguntas[0];
      const firstQuestion = withoutGreeting(first.pregunta); // ya saludó
      await addTurns([
        { role: "ia", content: plan.saludo, question_id: null, kind: "saludo" },
        { role: "ia", content: firstQuestion, question_id: first.id, kind: "pregunta" },
      ]);
      await supabase.from("interviews").update({ status: "en_curso" }).eq("id", interview.id);
      return NextResponse.json<TurnResponse>({
        say: `${plan.saludo} ${firstQuestion}`,
        kind: "pregunta",
        questionNumber: 1,
        totalQuestions: total,
        done: false,
      });
    }

    const lastAi = turns.findLast((t) => t.role === "ia")!;

    // --- Retomar (recargó la página) ---
    if (!answer) {
      return NextResponse.json<TurnResponse>({
        say: lastAi.content,
        kind: lastAi.kind ?? "pregunta",
        questionNumber: numberOf(lastAi.question_id),
        totalQuestions: total,
        done: false,
      });
    }

    // --- Respuesta del candidato ---
    const personality = interviewerPersonality(plan);
    const maxFollowups = personality.maxFollowups; // repreguntas + aclaraciones por pregunta
    const qIndex = Math.max(0, plan.preguntas.findIndex((q) => q.id === lastAi.question_id));
    const question = plan.preguntas[qIndex];

    const conversation = [
      ...turns.filter((t) => t.question_id === question.id),
      { role: "usuario" as const, content: answer },
    ];
    const followups = turns.filter(
      (t) => t.role === "ia" && t.question_id === question.id && (t.kind === "repregunta" || t.kind === "aclaracion"),
    ).length;

    let decision: Decision = { accion: "siguiente", reaccion: "Gracias.", texto: "" };
    try {
      decision = await generateJson<Decision>(
        turnPrompt({
          puesto: plan.puesto,
          nivel: plan.nivel,
          pregunta: question.pregunta,
          objetivo: question.objetivo,
          senales: question.senales,
          conversacion: conversation,
          repreguntasHechas: followups,
          maxRepreguntas: maxFollowups,
          esCierre: question.tipo === "cierre",
          estilo: personality.style,
        }),
        { system: TURN_SYSTEM, schema: TURN_SCHEMA, fast: true, temperature: 0.6 },
      );
    } catch (e) {
      // Si la IA falla, la entrevista sigue con la siguiente pregunta del plan.
      if (!(e instanceof AiError)) throw e;
    }

    const { accion, reaccion: reaction, texto: followupText } = normalizeDecision(decision, question, answer);
    const userTurn = { role: "usuario" as const, content: answer, question_id: question.id, kind: "respuesta" as const };

    // Repregunta o aclaración
    if (accion !== "siguiente" && followups < maxFollowups) {
      const kind: TurnKind = accion === "aclarar" ? "aclaracion" : "repregunta";
      const say = `${reaction} ${followupText}`.trim();
      await addTurns([userTurn, { role: "ia", content: say, question_id: question.id, kind }]);
      return NextResponse.json<TurnResponse>({
        say,
        kind,
        questionNumber: qIndex + 1,
        totalQuestions: total,
        done: false,
      });
    }

    // Ya no se puede aclarar más: no tendría sentido decir "te lo explico" y cambiar de tema.
    const closing = accion === "aclarar" ? "No te preocupes, sigamos." : reaction;

    // Siguiente pregunta
    const next = plan.preguntas[qIndex + 1];
    if (next) {
      const say = `${closing} ${next.pregunta}`.trim();
      await addTurns([userTurn, { role: "ia", content: say, question_id: next.id, kind: "pregunta" }]);
      return NextResponse.json<TurnResponse>({
        say,
        kind: "pregunta",
        questionNumber: qIndex + 2,
        totalQuestions: total,
        done: false,
      });
    }

    // Fin de la entrevista
    const goodbye = `${closing} ${personality.goodbye} En unos momentos verás tu retroalimentación para seguir mejorando.`.trim();
    await addTurns([userTurn, { role: "ia", content: goodbye, question_id: null, kind: "despedida" }]);
    await supabase.from("interviews").update({ status: "terminada" }).eq("id", interview.id);
    return NextResponse.json<TurnResponse>({
      say: goodbye,
      kind: "despedida",
      questionNumber: total,
      totalQuestions: total,
      done: true,
    });
  } catch (e) {
    console.error("Error en /api/turn:", e);
    return errorJson("No se pudo guardar el turno. Intenta de nuevo.", 500);
  }
}
