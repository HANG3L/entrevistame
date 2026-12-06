"use client";

import type { FaceLandmarker, FaceLandmarkerResult, PoseLandmarker, PoseLandmarkerResult } from "@mediapipe/tasks-vision";
import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import { addBody, emptyBody, type BodyTimes } from "@/lib/body";

type Status = "off" | "loading" | "ready" | "error";

type Sample = {
  x: number; // centro de la cara (0 a 1)
  y: number;
  width: number; // ancho de la cara respecto al cuadro
  yaw: number; // grados
  pitch: number;
  eyeX: number; // -1 a 1
  eyeY: number;
  blink: boolean;
  neck: number | null; // altura de la cabeza sobre los hombros, en anchos de hombros
  tilt: number | null; // inclinación de los hombros, en grados
};

type Baseline = Pick<Sample, "width" | "yaw" | "pitch" | "eyeX" | "eyeY"> & { neck: number | null; tilt: number | null };

const INTERVAL_MS = 200;
const BASELINE_SAMPLES = 15; // unos 3 segundos
const deg = (rad: number) => (rad * 180) / Math.PI;

const median = (values: number[]) => values.sort((a, b) => a - b)[Math.floor(values.length / 2)];

/** Convierte los puntos de MediaPipe en las medidas que usamos. null si no hay cara. */
function readSample(face: FaceLandmarkerResult, pose: PoseLandmarkerResult, aspect: number): Sample | null {
  const points = face.faceLandmarks[0];
  const matrix = face.facialTransformationMatrixes[0]?.data;
  if (!points || !matrix) return null;

  const xs = points.map((p) => p.x);
  const ys = points.map((p) => p.y);
  const [minX, maxX, minY, maxY] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];

  const shapes = new Map(face.faceBlendshapes[0]?.categories.map((c) => [c.categoryName, c.score]));
  const s = (name: string) => shapes.get(name) ?? 0;

  let neck: number | null = null;
  let tilt: number | null = null;
  const body = pose.landmarks[0];
  if (body && Math.min(body[11].visibility ?? 0, body[12].visibility ?? 0) > 0.6) {
    const dx = Math.abs(body[11].x - body[12].x) * aspect;
    const dy = body[11].y - body[12].y;
    const shoulders = Math.hypot(dx, dy);
    if (shoulders > 0.05) {
      neck = ((body[11].y + body[12].y) / 2 - body[0].y) / shoulders;
      tilt = deg(Math.atan2(dy, dx));
    }
  }

  return {
    x: (minX + maxX) / 2,
    y: (minY + maxY) / 2,
    width: maxX - minX,
    // La tercera columna de la matriz es hacia dónde apunta la cara.
    yaw: deg(Math.atan2(matrix[8], matrix[10])),
    pitch: deg(Math.atan2(-matrix[9], Math.hypot(matrix[8], matrix[10]))),
    eyeX: (s("eyeLookOutLeft") + s("eyeLookInRight") - s("eyeLookInLeft") - s("eyeLookOutRight")) / 2,
    eyeY: (s("eyeLookUpLeft") + s("eyeLookUpRight") - s("eyeLookDownLeft") - s("eyeLookDownRight")) / 2,
    blink: (s("eyeBlinkLeft") + s("eyeBlinkRight")) / 2 > 0.5,
    neck,
    tilt,
  };
}

/** Punto de partida de cada persona: su cámara y su silla no están igual que las de los demás. */
function makeBaseline(samples: Sample[]): Baseline {
  const of = (key: "width" | "yaw" | "pitch" | "eyeX" | "eyeY") => median(samples.map((s) => s[key]));
  const maybe = (key: "neck" | "tilt") => {
    const values = samples.map((s) => s[key]).filter((v): v is number => v !== null);
    return values.length >= samples.length / 2 ? median(values) : null;
  };
  return {
    width: of("width"),
    yaw: of("yaw"),
    pitch: of("pitch"),
    eyeX: of("eyeX"),
    eyeY: of("eyeY"),
    neck: maybe("neck"),
    tilt: maybe("tilt"),
  };
}

async function loadModels(): Promise<[FaceLandmarker, PoseLandmarker]> {
  const { FaceLandmarker, FilesetResolver, PoseLandmarker } = await import("@mediapipe/tasks-vision");
  const files = await FilesetResolver.forVisionTasks("/mediapipe/wasm");
  const create = async (delegate: "GPU" | "CPU"): Promise<[FaceLandmarker, PoseLandmarker]> => {
    const face = await FaceLandmarker.createFromOptions(files, {
      baseOptions: { modelAssetPath: "/mediapipe/face_landmarker.task", delegate },
      runningMode: "VIDEO",
      numFaces: 1,
      outputFaceBlendshapes: true,
      outputFacialTransformationMatrixes: true,
    });
    try {
      const pose = await PoseLandmarker.createFromOptions(files, {
        baseOptions: { modelAssetPath: "/mediapipe/pose_landmarker_lite.task", delegate },
        runningMode: "VIDEO",
        numPoses: 1,
      });
      return [face, pose];
    } catch (e) {
      face.close();
      throw e;
    }
  };
  return create("GPU").catch(() => create("CPU"));
}

/**
 * Analiza rostro, mirada y postura con MediaPipe, dentro del navegador.
 * El video no se graba ni se envía: solo se acumulan tiempos, que se recogen con take().
 */
export function useBodyLanguage(opts: {
  videoRef: RefObject<HTMLVideoElement | null>;
  /** Cámara encendida y análisis permitido. */
  enabled: boolean;
  /** Solo se acumula durante la conversación. */
  measuring: boolean;
  /** Al escribir se mira el teclado: ahí no se mide la mirada. */
  measureGaze: boolean;
}) {
  const { videoRef, enabled, measuring, measureGaze } = opts;
  const [status, setStatus] = useState<Status>("off");
  const [tip, setTip] = useState<string | null>(null);

  const times = useRef<BodyTimes>(emptyBody());
  const flags = useRef({ measuring, measureGaze });
  useEffect(() => {
    flags.current = { measuring, measureGaze };
  }, [measuring, measureGaze]);

  useEffect(() => {
    if (!enabled) return;
    let stopped = false;
    let timer = 0;
    let models: [FaceLandmarker, PoseLandmarker] | null = null;

    const warmup: Sample[] = [];
    let baseline: Baseline | null = null;
    let previous: { sample: Sample; time: number } | null = null; // última vez que se vio la cara
    let restless = 0; // velocidad suavizada, en anchos de cara por segundo
    let lastGazeOk = true;
    let lastTime = performance.now();
    // Cuánto lleva cada problema: los avisos solo salen si se mantiene.
    const since: Record<string, number> = {};

    function lasting(key: string, active: boolean, now: number, ms: number) {
      if (!active) {
        delete since[key];
        return false;
      }
      since[key] ??= now;
      return now - since[key] >= ms;
    }

    function tick() {
      if (stopped || !models) return;
      timer = window.setTimeout(tick, INTERVAL_MS);
      const video = videoRef.current;
      const now = performance.now();
      const dt = Math.min(1000, now - lastTime); // en segundo plano el navegador frena los temporizadores
      if (!video || video.readyState < 2 || !video.videoWidth || document.hidden) {
        lastTime = now;
        return;
      }
      lastTime = now;

      const aspect = video.videoWidth / video.videoHeight;
      const sample = readSample(models[0].detectForVideo(video, now), models[1].detectForVideo(video, now), aspect);

      if (sample && !baseline && !sample.blink) {
        warmup.push(sample);
        if (warmup.length > BASELINE_SAMPLES) warmup.shift();
        // Antes de entrar se sigue actualizando; al empezar queda fija.
        if (flags.current.measuring && warmup.length === BASELINE_SAMPLES) baseline = makeBaseline(warmup);
      }

      const tooFar = sample !== null && sample.width < 0.085;
      const tooClose = sample !== null && sample.width > 0.45;
      const offCenter =
        sample !== null && (sample.x < 0.25 || sample.x > 0.75 || sample.y < 0.15 || sample.y > 0.75);

      let gazeOk = lastGazeOk;
      let postureOk: boolean | null = null;
      if (sample && baseline) {
        // Al parpadear, los ojos parecen mirar hacia abajo: se conserva lo anterior.
        if (!sample.blink) {
          gazeOk =
            Math.abs(sample.yaw - baseline.yaw) < 25 &&
            Math.abs(sample.pitch - baseline.pitch) < 18 &&
            Math.abs(sample.eyeX - baseline.eyeX) < 0.4 &&
            Math.abs(sample.eyeY - baseline.eyeY) < 0.45;
          lastGazeOk = gazeOk;
        }
        if (sample.neck !== null && sample.tilt !== null && baseline.neck !== null && baseline.tilt !== null) {
          postureOk =
            sample.neck > baseline.neck * 0.8 &&
            Math.abs(sample.tilt - baseline.tilt) < 10 &&
            sample.width < baseline.width * 1.4;
        }
      }
      // Con un movimiento brusco la cara se pierde un instante: se compara con la última vez que se vio.
      const gap = sample && previous ? (now - previous.time) / 1000 : 0;
      const canMeasureMove = gap > 0 && gap < 1;
      if (sample && previous && canMeasureMove) {
        const last = previous.sample;
        const distance = Math.hypot((sample.x - last.x) * aspect, sample.y - last.y) / (sample.width * aspect);
        restless += (distance / gap - restless) * Math.min(1, gap / 2);
      }

      const { measuring, measureGaze } = flags.current;
      if (measuring) {
        const t = times.current;
        t.total += dt;
        if (sample) {
          t.face += dt;
          if (!tooFar && !tooClose && !offCenter) t.framed += dt;
        }
        if (sample && baseline && measureGaze) {
          t.gazeTotal += dt;
          if (gazeOk) t.gaze += dt;
        }
        if (postureOk !== null) {
          t.postureTotal += dt;
          if (postureOk) t.posture += dt;
        }
        if (canMeasureMove) {
          t.moveTotal += dt;
          if (restless < 0.6) t.still += dt;
        }
      }
      if (sample) previous = { sample, time: now };

      // Un solo aviso a la vez, el más importante. Se evalúan todos para llevar la cuenta de cada uno.
      const tips: [boolean, string][] = [
        [lasting("face", !sample, now, 2500), "No te veo: céntrate y acércate a la cámara"],
        [lasting("far", tooFar, now, 2500), "Acércate un poco"],
        [lasting("close", tooClose, now, 2500), "Aléjate un poco"],
        [lasting("center", offCenter, now, 2500), "Céntrate en el cuadro"],
        [lasting("gaze", measuring && measureGaze && sample !== null && !gazeOk, now, 5000), "Vuelve a mirar la pantalla"],
        [lasting("posture", measuring && postureOk === false, now, 7000), "Endereza la espalda"],
      ];
      setTip(tips.find(([show]) => show)?.[1] ?? null);
    }

    async function begin() {
      setStatus("loading");
      try {
        const loaded = await loadModels();
        if (stopped) {
          loaded.forEach((m) => m.close());
          return;
        }
        models = loaded;
        setStatus("ready");
        lastTime = performance.now();
        tick();
      } catch (e) {
        console.warn("Lenguaje corporal:", e);
        if (!stopped) setStatus("error");
      }
    }
    void begin();

    return () => {
      stopped = true;
      window.clearTimeout(timer);
      models?.forEach((m) => m.close());
      setStatus("off");
      setTip(null);
    };
  }, [enabled, videoRef]);

  /** Devuelve lo acumulado y empieza de cero. */
  const take = useCallback(() => {
    const t = times.current;
    times.current = emptyBody();
    return t;
  }, []);

  /** Devuelve a la cuenta lo que no se pudo guardar. */
  const restore = useCallback((t: BodyTimes) => {
    times.current = addBody(times.current, t);
  }, []);

  return { status, tip, take, restore };
}
