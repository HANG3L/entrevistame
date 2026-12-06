// Lenguaje corporal: qué se mide y cómo se explica. Se usa en el navegador y en el servidor.

/** Milisegundos acumulados. Los "…Total" son el tiempo en que se pudo medir cada cosa. */
export const BODY_KEYS = [
  "total",
  "face",
  "framed",
  "gazeTotal",
  "gaze",
  "postureTotal",
  "posture",
  "moveTotal",
  "still",
] as const;

export type BodyTimes = Record<(typeof BODY_KEYS)[number], number>;

export const emptyBody = (): BodyTimes => ({
  total: 0,
  face: 0,
  framed: 0,
  gazeTotal: 0,
  gaze: 0,
  postureTotal: 0,
  posture: 0,
  moveTotal: 0,
  still: 0,
});

export function addBody(a: BodyTimes, b: BodyTimes): BodyTimes {
  const sum = emptyBody();
  for (const k of BODY_KEYS) sum[k] = a[k] + b[k];
  return sum;
}

/** Valida datos que vienen del navegador o de la base. Devuelve null si no tienen sentido. */
export function parseBody(value: unknown): BodyTimes | null {
  if (typeof value !== "object" || value === null) return null;
  const out = emptyBody();
  for (const k of BODY_KEYS) {
    const n = (value as Record<string, unknown>)[k];
    if (typeof n !== "number" || !Number.isFinite(n) || n < 0) return null;
    out[k] = Math.round(n);
  }
  return out;
}

const MIN_MS = 15_000; // con menos tiempo el porcentaje no dice nada

export type BodyItem = { label: string; percent: number; text: string };

/** Convierte los tiempos en porcentajes con un consejo. Lista vacía si no hay datos suficientes. */
export function bodyReport(b: BodyTimes): BodyItem[] {
  const items: BodyItem[] = [];
  const add = (label: string, part: number, total: number, good: string, bad: string) => {
    if (total < MIN_MS) return;
    const percent = Math.min(100, Math.round((part / total) * 100));
    items.push({ label, percent, text: percent >= 75 ? good : bad });
  };
  add(
    "Mirada a la pantalla",
    b.gaze,
    b.gazeTotal,
    "Mantuviste la mirada en la conversación.",
    "Miraste bastante hacia otros lados. Pon la ventana de la llamada cerca de la cámara y vuelve a ella después de pensar.",
  );
  add(
    "Postura",
    b.posture,
    b.postureTotal,
    "Conservaste la postura con la que empezaste.",
    "Te fuiste encorvando o inclinando. Apoya la espalda y deja la pantalla a la altura de los ojos.",
  );
  add(
    "Encuadre",
    b.framed,
    b.total,
    "Se te vio bien centrado casi todo el tiempo.",
    "Estuviste fuera del cuadro, muy cerca o muy lejos. Procura que se vean tu cara y tus hombros en el centro.",
  );
  add(
    "Calma al moverte",
    b.still,
    b.moveTotal,
    "Tus movimientos fueron tranquilos.",
    "Te moviste bastante. Gesticular está bien; evita balancearte o girar en la silla.",
  );
  return items;
}
