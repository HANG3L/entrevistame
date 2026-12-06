// Tipos de la entrevista (se usan en el servidor y en el navegador).
import type { PersonalityId, VoiceKind } from "@/lib/interviewers";

export const QUESTION_TYPES = {
  apertura: "Apertura",
  tecnica: "Técnica",
  comportamiento: "Comportamiento",
  situacional: "Situacional",
  cierre: "Cierre",
} as const;

export type QuestionType = keyof typeof QUESTION_TYPES;

export type PlannedQuestion = {
  id: number;
  tipo: QuestionType;
  pregunta: string; // Lo que la IA dirá en voz alta
  objetivo: string; // Qué quiere evaluar con la pregunta
  senales: string[]; // Qué esperaría escuchar en una buena respuesta
};

export type InterviewPlan = {
  puesto: string;
  nivel: string;
  oferta: string | null;
  entrevistador: string; // Nombre del entrevistador virtual
  voz?: VoiceKind; // Falta en las entrevistas antiguas
  personalidad?: PersonalityId; // Falta en las entrevistas antiguas (= profesional)
  saludo: string;
  resumen_candidato: string;
  fortalezas: string[];
  brechas: string[];
  preguntas: PlannedQuestion[];
};

export const LENGTHS = [
  { value: "corta", label: "Corta", questions: 4, hint: "~10 min" },
  { value: "normal", label: "Normal", questions: 6, hint: "~15 min" },
  { value: "larga", label: "Larga", questions: 8, hint: "~25 min" },
] as const;

export type InterviewLength = (typeof LENGTHS)[number]["value"];

export type InterviewRow = {
  id: string;
  job_title: string;
  level: string | null;
  plan: InterviewPlan | null;
  status: "pendiente" | "en_curso" | "terminada";
  created_at: string;
};

export type TurnKind = "saludo" | "pregunta" | "repregunta" | "aclaracion" | "respuesta" | "despedida";

export type Turn = {
  role: "ia" | "usuario";
  content: string;
  position: number;
  question_id: number | null;
  kind: TurnKind | null;
};

// ---------- Feedback (fase 5) ----------

export const VERDICTS = {
  listo: { label: "Listo para entrevistas", headline: "Vas con todo.", className: "bg-ok-soft text-ok" },
  casi: { label: "Casi listo", headline: "Estás muy cerca.", className: "bg-warn-soft text-warn" },
  practicar: { label: "Necesita más práctica", headline: "Buen comienzo. A seguir practicando.", className: "bg-bad-soft text-bad" },
} as const;

export type Verdict = keyof typeof VERDICTS;

export const COMPETENCIES = {
  comunicacion: "Comunicación y claridad",
  conocimiento: "Conocimiento técnico del puesto",
  ejemplos: "Ejemplos concretos y resultados",
  ajuste: "Ajuste al puesto y motivación",
  seguridad: "Seguridad y manejo de la presión",
} as const;

export type Competency = { nombre: string; puntaje: number; comentario: string };
export type Improvement = { area: string; consejo: string };
export type QuestionFeedback = {
  question_id: number;
  puntaje: number;
  bien: string;
  mejorar: string;
  respuesta_modelo: string;
};

export type FeedbackRow = {
  interview_id: string;
  overall_score: number;
  verdict: Verdict;
  summary: string;
  competencies: Competency[];
  strengths: string[];
  improvements: Improvement[];
  per_question: QuestionFeedback[];
  next_steps: string[];
  created_at: string;
};

// Lo que devuelve /api/turn al navegador.
export type TurnResponse = {
  say: string; // Lo que la IA dice en voz alta
  kind: TurnKind;
  questionNumber: number; // 1..total (0 en el saludo)
  totalQuestions: number;
  done: boolean;
};

/** Quita el saludo inicial de una pregunta ("Hola Marta, cuéntame…" -> "Cuéntame…"). */
export function withoutGreeting(question: string) {
  const rest = question.replace(/^[¡\s]*(?:hola|buen[oa]s\s+(?:d[ií]as|tardes|noches))\b(?:,\s*\p{L}+\s*[!,.]+|[^.,!?¿]{0,25}[.,!]+)?\s*/iu, "");
  return rest.length < 10 ? question : rest.charAt(0).toUpperCase() + rest.slice(1);
}
