"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { FullScreenLoader } from "@/components/FullScreenLoader";
import { Logo } from "@/components/Logo";
import { useBodyLanguage } from "@/hooks/useBodyLanguage";
import { useInterviewerVideo } from "@/hooks/useInterviewerVideo";
import { useMicLevel } from "@/hooks/useMicLevel";
import { openMicrophone, useMicrophones } from "@/hooks/useMicrophones";
import { useServerRecognition } from "@/hooks/useServerRecognition";
import { useServerSpeech } from "@/hooks/useServerSpeech";
import { recognitionErrorMessage, useSpeechRecognition } from "@/hooks/useSpeechRecognition";
import { useSpeechSynthesis } from "@/hooks/useSpeechSynthesis";
import type { TurnResponse } from "@/lib/interview";
import type { VoiceKind } from "@/lib/interviewers";

type Phase = "intro" | "connecting" | "ai" | "listening" | "thinking" | "retry" | "done";
type Line = { who: "ia" | "tu"; text: string };

type Props = {
  interviewId: string;
  interviewer: string;
  interviewerVoice: VoiceKind;
  puesto: string;
  candidateName: string;
  avatarUrl: string | null;
  totalQuestions: number;
  resuming: boolean;
  /** true: voz con nuestros modelos (Whisper y XTTS); false: la del navegador. */
  serverVoice: boolean;
};

const btn = "rounded-full px-4 py-2 text-sm font-semibold transition disabled:opacity-50";
const btnGhost = `${btn} bg-surface-2 text-ink hover:bg-line`;
const btnGo = `${btn} border-2 border-ink bg-brand text-brand-ink shadow-hard-sm hover:-translate-y-0.5 active:translate-y-px active:shadow-none`;

export function InterviewRoom(props: Props) {
  const { interviewId, interviewer, interviewerVoice, puesto, candidateName, avatarUrl, totalQuestions, resuming, serverVoice } = props;
  const tts = useSpeechSynthesis();
  const serverTts = useServerSpeech(interviewerVoice);
  const { idleRef, talkRef, idleSrc, talking, speak: speakOnVideo } = useInterviewerVideo(interviewerVoice, serverVoice);
  const browserStt = useSpeechRecognition("es-MX");
  const serverStt = useServerRecognition();
  const stt = serverVoice ? { ...serverStt, interim: "", error: null } : browserStt;

  const [phase, setPhase] = useState<Phase>("intro");
  const [current, setCurrent] = useState<TurnResponse | null>(null);
  const [lines, setLines] = useState<Line[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [pendingAnswer, setPendingAnswer] = useState<string | null>(null);
  const [typingChoice, setTypingChoice] = useState(false);
  const [typed, setTyped] = useState("");
  const [showTranscript, setShowTranscript] = useState(false);
  const [captions, setCaptions] = useState(true);

  // La referencia permite usar el micrófono en cuanto se concede, sin esperar otro render.
  const micRef = useRef<MediaStream | null>(null);
  const [micStream, setMicStream] = useState<MediaStream | null>(null);
  const [camStream, setCamStream] = useState<MediaStream | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const level = useMicLevel(micStream);
  const [analyzeBody, setAnalyzeBody] = useState(true);

  const [startedAt, setStartedAt] = useState<number | null>(null);
  const [now, setNow] = useState(0);
  const alive = useRef(true);

  const mics = useMicrophones();
  const [testingMic, setTestingMic] = useState(false);
  const [checkingMic, setCheckingMic] = useState(false);

  // Si el reconocimiento de voz falla, se puede seguir respondiendo por escrito.
  const typingMode = typingChoice || !stt.supported || stt.error !== null;
  const sttErrorMessage = recognitionErrorMessage(stt.error);

  const body = useBodyLanguage({
    videoRef,
    enabled: camStream !== null && analyzeBody,
    measuring: phase === "ai" || phase === "listening" || phase === "thinking",
    measureGaze: !typingMode,
  });

  // ---------- Efectos ----------

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  useEffect(() => {
    if (!startedAt || phase === "done") return;
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [startedAt, phase]);

  // La cámara se muestra en distintos lugares (antes de entrar y en la llamada): cada video nuevo recibe la imagen.
  const attachCamera = useCallback(
    (el: HTMLVideoElement | null) => {
      videoRef.current = el;
      if (el && el.srcObject !== camStream) el.srcObject = camStream;
    },
    [camStream],
  );

  // Libera micrófono y cámara al salir de la sala.
  useEffect(() => () => micStream?.getTracks().forEach((t) => t.stop()), [micStream]);
  useEffect(() => () => camStream?.getTracks().forEach((t) => t.stop()), [camStream]);

  // ---------- Flujo de la entrevista ----------

  async function callTurn(answer?: string): Promise<TurnResponse> {
    const res = await fetch("/api/turn", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ interviewId, answer }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error ?? "Se perdió la conexión con el servidor.");
    return data as TurnResponse;
  }

  /** Guarda los tiempos de lenguaje corporal. Si falla no interrumpe: se suman al siguiente envío. */
  async function saveBody() {
    const times = body.take();
    if (times.total < 1000) return;
    const res = await fetch("/api/body", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ interviewId, times }),
    }).catch(() => null);
    if (!res?.ok) body.restore(times);
  }

  function startListening() {
    if (!serverVoice) browserStt.start();
    else if (micRef.current) serverStt.start(micRef.current);
  }

  /**
   * Habla en video; si falla, solo con la voz del servidor, y si también falla, con la del navegador.
   * onStart se llama cuando empieza a sonar, para que el texto aparezca a la vez.
   */
  async function speak(text: string, onStart?: () => void) {
    let started = false;
    const start = () => {
      if (started || !alive.current) return;
      started = true;
      onStart?.();
    };
    let pending = text;
    if (serverVoice) {
      pending = await speakOnVideo(text, start);
      if (pending && alive.current) pending = await serverTts.speak(pending, start);
    }
    start(); // la voz del navegador empieza al momento
    if (pending && alive.current) await tts.speak(pending);
  }

  function releaseMic() {
    micRef.current?.getTracks().forEach((t) => t.stop());
    micRef.current = null;
    setMicStream(null);
  }

  function listen() {
    setNotice(null);
    setTyped("");
    setPhase("listening");
    if (!typingMode) startListening();
  }

  async function aiSays(turn: TurnResponse) {
    await speak(turn.say, () => {
      setCurrent(turn);
      setLines((l) => [...l, { who: "ia", text: turn.say }]);
      setPhase("ai");
    });
    if (!alive.current) return;
    if (turn.done) {
      setPhase("done");
      releaseMic();
      setCamStream(null);
      return;
    }
    listen();
  }

  /** Pide el micrófono y devuelve false (mostrando el motivo) si no se pudo. */
  async function ensureMic() {
    if (micRef.current?.getAudioTracks().some((t) => t.readyState === "live")) return true;
    try {
      const stream = await openMicrophone();
      micRef.current = stream;
      setMicStream(stream);
      void mics.refresh(); // con el permiso ya se pueden ver los nombres
      return true;
    } catch (e) {
      const name = (e as DOMException).name;
      setError(
        name === "NotFoundError"
          ? "No se encontró ningún micrófono. Revisa que esté conectado y seleccionado en Windows."
          : name === "NotReadableError"
            ? "Otra aplicación está usando el micrófono (Zoom, Teams, Discord…). Ciérrala y vuelve a intentar."
            : "El navegador bloqueó el micrófono. Haz clic en el candado de la barra de direcciones, permite el micrófono y recarga la página.",
      );
      return false;
    }
  }

  async function changeMic(id: string) {
    mics.select(id);
    setError(null);
    const wasTesting = testingMic;
    if (wasTesting) stt.abort();
    releaseMic();
    if (!wasTesting) return;
    if (await ensureMic()) startListening();
    else setTestingMic(false);
  }

  async function toggleMicTest() {
    if (testingMic) {
      if (serverVoice) {
        // La transcripción del servidor llega al terminar de grabar.
        setCheckingMic(true);
        try {
          if (!(await serverStt.stop())) setError("No se escuchó nada. Revisa el micrófono y prueba otra vez.");
        } catch (e) {
          setError((e as Error).message);
        }
        setCheckingMic(false);
      } else {
        stt.abort();
      }
      setTestingMic(false);
      return;
    }
    setError(null);
    if (!(await ensureMic())) return;
    setTestingMic(true);
    if (stt.supported) startListening();
  }

  async function join() {
    setPhase("connecting");
    setError(null);
    if (testingMic) {
      stt.abort();
      setTestingMic(false);
    }
    if (!typingMode && !(await ensureMic())) {
      setPhase("intro");
      return;
    }
    try {
      const turn = await callTurn();
      setStartedAt(Date.now());
      setNow(Date.now());
      await aiSays(turn);
    } catch (e) {
      setError((e as Error).message);
      setPhase("intro");
    }
  }

  async function sendAnswer(text: string) {
    setPhase("thinking");
    setError(null);
    try {
      void saveBody();
      const turn = await callTurn(text);
      setPendingAnswer(null);
      await aiSays(turn);
    } catch (e) {
      setPendingAnswer(text);
      setError((e as Error).message);
      setPhase("retry");
    }
  }

  async function finishAnswer() {
    let text = typed.trim();
    if (!typingMode) {
      setPhase("thinking");
      setError(null);
      try {
        text = await stt.stop();
      } catch (e) {
        // La grabación se conserva: "Reintentar" vuelve a enviarla.
        setError((e as Error).message);
        setPhase("retry");
        return;
      }
      if (!alive.current) return;
    }
    if (text.split(/\s+/).filter(Boolean).length < 2) {
      setNotice(typingMode ? "Escribe tu respuesta antes de enviarla." : "No alcancé a escucharte. Intenta de nuevo.");
      listen();
      return;
    }
    setLines((l) => [...l, { who: "tu", text }]);
    await sendAnswer(text);
  }

  async function repeat() {
    if (!current) return;
    stt.abort();
    setPhase("thinking");
    await speak(current.say, () => setPhase("ai"));
    if (alive.current) listen();
  }

  function switchToTyping() {
    stt.abort();
    setTypingChoice(true);
    setNotice(null);
    setError(null);
    setPhase("listening");
  }

  async function toggleCamera() {
    if (camStream) {
      camStream.getTracks().forEach((t) => t.stop());
      setCamStream(null);
      return;
    }
    setNotice(null);
    try {
      setCamStream(await navigator.mediaDevices.getUserMedia({ video: true }));
    } catch {
      setNotice("No se pudo abrir la cámara. Revisa el permiso del navegador o sigue sin ella.");
    }
  }

  // ---------- Vista ----------

  const elapsed = startedAt ? Math.max(0, Math.floor((now - startedAt) / 1000)) : 0;
  const clock = `${String(Math.floor(elapsed / 60)).padStart(2, "0")}:${String(elapsed % 60).padStart(2, "0")}`;
  const questionLabel = current?.questionNumber
    ? `Pregunta ${current.questionNumber} de ${current.totalQuestions}`
    : `${totalQuestions} preguntas`;
  const initial = (name: string) => name.trim().charAt(0).toUpperCase() || "?";
  const role = interviewerVoice === "mujer" ? "Entrevistadora" : "Entrevistador";
  const listeningByVoice = phase === "listening" && !typingMode;

  const transcriptButton = (
    <RoundButton
      label={showTranscript ? "Ocultar transcripción" : "Ver transcripción"}
      onClick={() => setShowTranscript((s) => !s)}
      tone={showTranscript ? "on" : "plain"}
    >
      <ChatIcon />
    </RoundButton>
  );

  const selfAvatar = (size: string) => (
    <div
      className={`flex items-center justify-center overflow-hidden rounded-full bg-coral font-display font-extrabold text-[#17140f] ${size}`}
    >
      {avatarUrl ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={avatarUrl} alt="" className="h-full w-full object-cover" referrerPolicy="no-referrer" />
      ) : (
        initial(candidateName)
      )}
    </div>
  );

  const camera = (
    <video ref={attachCamera} autoPlay muted playsInline className="absolute inset-0 h-full w-full -scale-x-100 object-cover" />
  );

  // ---------- Antes de entrar (como la pantalla "¿Todo listo para unirte?") ----------
  if (phase === "intro") {
    return (
      <div data-theme="dark" className="fixed inset-0 z-50 overflow-y-auto bg-bg text-ink">
        <header className="flex items-center justify-between gap-3 px-4 py-3 sm:px-6">
          <Logo href="/dashboard" />
          <Link href={`/entrevista/${interviewId}`} className="text-sm font-medium text-muted hover:text-ink">
            ← Volver
          </Link>
        </header>

        <div className="mx-auto grid w-full max-w-6xl items-center gap-8 px-4 pb-10 pt-2 sm:px-6 lg:min-h-[calc(100dvh-4rem)] lg:grid-cols-[1.35fr_1fr]">
          {/* Vista previa de tu cámara */}
          <div className="flex flex-col gap-3">
            <div className="relative aspect-[4/3] overflow-hidden rounded-3xl bg-surface-2 sm:aspect-video">
              {camStream ? (
                camera
              ) : (
                <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 pb-16">
                  {selfAvatar("h-20 w-20 text-4xl sm:h-28 sm:w-28 sm:text-5xl")}
                  <p className="text-sm text-muted">La cámara está apagada</p>
                </div>
              )}
              <span className="absolute left-4 top-4 rounded-full bg-black/60 px-3 py-1 text-sm text-[#f4efe5]">
                {candidateName}
              </span>
              {testingMic && (
                <span className="absolute right-4 top-4 flex h-9 w-9 items-center justify-center rounded-full bg-brand">
                  <LevelBars level={level} />
                </span>
              )}
              {camStream && (body.tip || body.status === "loading") && (
                <span className="absolute left-1/2 top-16 -translate-x-1/2 whitespace-nowrap rounded-full bg-black/70 px-3 py-1 text-xs text-[#f4efe5]">
                  {body.tip ?? "Preparando el análisis…"}
                </span>
              )}
              <div className="absolute inset-x-0 bottom-4 flex justify-center gap-3">
                {stt.supported && (
                  <RoundButton
                    label={checkingMic ? "Transcribiendo…" : testingMic ? "Detener prueba de micrófono" : "Probar micrófono"}
                    onClick={toggleMicTest}
                    disabled={checkingMic}
                    tone={testingMic ? "on" : "glass"}
                  >
                    <MicIcon />
                  </RoundButton>
                )}
                <RoundButton
                  label={camStream ? "Apagar cámara" : "Encender cámara"}
                  onClick={toggleCamera}
                  tone={camStream ? "glass" : "off"}
                >
                  <CamIcon off={!camStream} />
                </RoundButton>
              </div>
            </div>

            {(testingMic || checkingMic || (serverVoice && stt.transcript)) && (
              <p className="rounded-2xl bg-surface px-4 py-3 text-sm">
                {checkingMic ? (
                  <span className="text-muted">Transcribiendo…</span>
                ) : stt.transcript || stt.interim ? (
                  <>
                    <span className="text-muted">Entendí: </span>“{`${stt.transcript} ${stt.interim}`.trim()}”
                  </>
                ) : (
                  <span className="text-muted">
                    Di algo como “Hola, estoy listo para la entrevista”
                    {serverVoice ? " y vuelve a pulsar el micrófono para ver lo que entendí." : "…"}
                  </span>
                )}
                {!serverVoice && testingMic && !stt.listening && !stt.error && (
                  <span className="block text-warn">El reconocimiento se detuvo. Vuelve a pulsar el micrófono.</span>
                )}
              </p>
            )}
          </div>

          {/* Unirse y ajustes */}
          <div className="flex flex-col gap-5">
            <div className="flex items-center gap-4">
              <div className="relative h-16 w-16 shrink-0 overflow-hidden rounded-full border-2 border-coral bg-coral">
                {idleSrc ? (
                  <video src={idleSrc} autoPlay loop muted playsInline className="h-full w-full object-cover" />
                ) : (
                  <span className="flex h-full items-center justify-center font-display text-2xl font-extrabold text-[#17140f]">
                    {initial(interviewer)}
                  </span>
                )}
              </div>
              <div className="min-w-0">
                <p className="font-mono text-xs uppercase tracking-widest text-muted">{puesto}</p>
                <h1 className="text-3xl font-extrabold leading-tight sm:text-4xl">
                  {resuming ? "Continúa donde te quedaste" : "¿Todo listo para unirte?"}
                </h1>
              </div>
            </div>
            <p className="text-muted">
              {interviewer} te está esperando · {totalQuestions} preguntas
            </p>

            {error && <p className="rounded-2xl bg-bad-soft px-4 py-3 text-sm text-bad">{error}</p>}
            {notice && <p className="text-sm text-warn">{notice}</p>}

            <button onClick={join} className={`${btnGo} self-start px-8 py-3 text-base`}>
              {resuming ? "Continuar entrevista" : "Unirme ahora"}
            </button>

            <div className="flex flex-col gap-4 rounded-3xl bg-surface p-5 text-sm">
              {!stt.supported && (
                <p className="text-warn">
                  Tu navegador no reconoce voz. Puedes responder escribiendo, o abrir la app en Chrome o Edge para hablar.
                </p>
              )}
              {stt.supported && serverVoice && (
                <label className="flex flex-col gap-1.5">
                  <span className="flex items-center gap-2 text-muted">
                    <MicIcon small /> Micrófono
                  </span>
                  {mics.devices.length > 0 ? (
                    <select
                      value={mics.deviceId}
                      onChange={(e) => changeMic(e.target.value)}
                      disabled={checkingMic}
                      className="w-full min-w-0 rounded-xl bg-surface-2 px-3 py-2"
                    >
                      <option value="">Predeterminado del sistema</option>
                      {mics.devices.map((d) => (
                        <option key={d.deviceId} value={d.deviceId}>
                          {d.label}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <span>Pulsa el botón del micrófono y da permiso para elegir cuál usar.</span>
                  )}
                </label>
              )}
              {serverVoice ? (
                <div className="flex items-center justify-between gap-2">
                  <span className="flex items-center gap-2 text-muted">
                    <SpeakerIcon /> Voz de {interviewer}
                  </span>
                  <button
                    type="button"
                    onClick={() => speak(`Hola, soy ${interviewer}. Así sonará mi voz durante la entrevista.`)}
                    className={btnGhost}
                  >
                    Probar voz
                  </button>
                </div>
              ) : tts.voices.length > 0 ? (
                <label className="flex flex-col gap-1.5">
                  <span className="flex items-center gap-2 text-muted">
                    <SpeakerIcon /> Voz del entrevistador
                  </span>
                  <div className="flex gap-2">
                    <select
                      value={tts.voice?.voiceURI ?? ""}
                      onChange={(e) => tts.setVoiceURI(e.target.value)}
                      className="min-w-0 flex-1 rounded-xl bg-surface-2 px-3 py-2"
                    >
                      {tts.voices.map((v) => (
                        <option key={v.voiceURI} value={v.voiceURI}>
                          {v.name} ({v.lang})
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      onClick={() => tts.speak(`Hola, soy ${interviewer}. Así sonará mi voz durante la entrevista.`)}
                      className={btnGhost}
                    >
                      Probar
                    </button>
                  </div>
                </label>
              ) : (
                <p className="text-warn">No encontramos voces en español en tu navegador; las preguntas se verán en pantalla.</p>
              )}
              <label className="flex cursor-pointer items-start gap-2">
                <input
                  type="checkbox"
                  checked={analyzeBody}
                  onChange={(e) => setAnalyzeBody(e.target.checked)}
                  className="mt-1 accent-brand"
                />
                <span>
                  Analizar mi mirada y postura
                  <span className="block text-muted">
                    Necesita la cámara. Se hace en tu navegador: el video no se graba ni se envía.
                  </span>
                </span>
              </label>
              {camStream && body.status === "ready" && (
                <p className="text-muted">Siéntate como en una entrevista y mira la pantalla: esa será tu referencia.</p>
              )}
              {body.status === "error" && <p className="text-warn">No se pudo cargar el análisis. La cámara funciona igual.</p>}
              {sttErrorMessage && <p className="text-warn">{sttErrorMessage}</p>}
            </div>

            <ul className="flex flex-col gap-1 text-sm text-muted">
              <li>· Cuando termines cada respuesta, pulsa “Terminé de responder”.</li>
              <li>· Tu progreso se guarda: si sales, puedes continuar después.</li>
              {serverVoice && <li>· {interviewer} es un personaje creado con inteligencia artificial.</li>}
            </ul>
          </div>
        </div>
      </div>
    );
  }

  // ---------- En la llamada ----------
  return (
    <div data-theme="dark" className="fixed inset-0 z-50 flex flex-col bg-[#0b0a09] text-ink">
      {phase === "connecting" && (
        <FullScreenLoader
          theme="dark"
          title={`Conectando con ${interviewer}`}
          steps={["Entrando a la sala", `${interviewer} repasa tu CV`, "Encendiendo su cámara"]}
          stepSeconds={3}
        />
      )}

      <div className="flex min-h-0 flex-1 gap-3 p-3">
        {/* Escenario */}
        <main className="relative flex min-w-0 flex-1 items-center justify-center [container-type:size]">
          <div
            className={`relative overflow-hidden rounded-3xl bg-surface ring-2 transition max-sm:!h-full max-sm:!w-full sm:aspect-video ${
              phase === "ai" ? "ring-coral" : "ring-transparent"
            }`}
            style={{ width: "min(100cqw, 177.7cqh)" }}
          >
            {idleSrc ? (
              <>
                <video ref={idleRef} src={idleSrc} autoPlay loop muted playsInline className="absolute inset-0 h-full w-full object-cover" />
                <video
                  ref={talkRef}
                  playsInline
                  className={`absolute inset-0 h-full w-full object-cover transition-opacity duration-200 ${talking ? "opacity-100" : "opacity-0"}`}
                />
              </>
            ) : (
              <div className="dots absolute inset-0 flex items-center justify-center">
                {phase === "ai" && <span className="absolute h-32 w-32 rounded-full bg-coral/30 motion-safe:animate-ping" />}
                <div className="relative flex h-32 w-32 items-center justify-center rounded-full bg-coral font-display text-6xl font-extrabold text-[#17140f]">
                  {initial(interviewer)}
                </div>
              </div>
            )}
            <span className="absolute bottom-3 left-3 rounded-full bg-black/60 px-3 py-1 text-sm text-[#f4efe5]">
              {interviewer} · {role}
            </span>
            {phase === "ai" && (
              <span className="absolute right-3 top-3 flex h-9 w-9 items-center justify-center rounded-full bg-coral">
                <LevelBars level={0.7} animated />
              </span>
            )}
            {phase === "thinking" && (
              <span className="absolute right-3 top-3 rounded-full bg-black/60 px-3 py-1 font-mono text-xs uppercase tracking-widest text-[#f4efe5] motion-safe:animate-pulse">
                Pensando…
              </span>
            )}

            {/* Final */}
            {phase === "done" && (
              <div className="absolute inset-0 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm">
                <div className="flex max-w-md flex-col items-center gap-3 rounded-3xl bg-surface p-6 text-center">
                  <h2 className="text-3xl font-extrabold">¡Lo lograste! 🎉</h2>
                  <p className="text-sm text-muted">Duraste {clock}. Ahora la IA revisará cada respuesta.</p>
                  <Link href={`/resultado/${interviewId}`} className={`${btnGo} px-6 py-3 text-base`}>
                    Ver mi feedback
                  </Link>
                </div>
              </div>
            )}
          </div>

          {/* Tú, en miniatura */}
          <div
            className={`absolute bottom-2 right-2 aspect-video w-36 overflow-hidden rounded-2xl border border-line bg-surface-2 shadow-2xl ring-2 transition sm:w-60 ${
              listeningByVoice ? "ring-brand" : "ring-transparent"
            }`}
          >
            {camStream ? (
              camera
            ) : (
              <div className="absolute inset-0 flex items-center justify-center">{selfAvatar("h-14 w-14 text-2xl sm:h-20 sm:w-20 sm:text-4xl")}</div>
            )}
            <span className="absolute bottom-1.5 left-1.5 rounded-full bg-black/60 px-2 py-0.5 text-xs text-[#f4efe5]">Tú</span>
            {listeningByVoice && (
              <span className="absolute right-1.5 top-1.5 flex h-7 w-7 items-center justify-center rounded-full bg-brand">
                <LevelBars level={level} />
              </span>
            )}
            {camStream && body.tip && (
              <span className="absolute left-1.5 right-10 top-1.5 truncate rounded-full bg-black/70 px-2 py-0.5 text-center text-[11px] text-[#f4efe5]">
                {body.tip}
              </span>
            )}
          </div>

          {/* Avisos */}
          {(notice || error || sttErrorMessage) && (
            <div className="absolute left-1/2 top-3 flex w-[min(92%,32rem)] -translate-x-1/2 flex-col gap-2">
              {error && <p className="rounded-2xl bg-bad px-4 py-2 text-center text-sm font-medium text-[#17140f]">{error}</p>}
              {notice && <p className="rounded-2xl bg-warn px-4 py-2 text-center text-sm font-medium text-[#17140f]">{notice}</p>}
              {sttErrorMessage && (
                <p className="rounded-2xl bg-warn px-4 py-2 text-center text-sm font-medium text-[#17140f]">
                  {sttErrorMessage} Mientras tanto puedes responder escribiendo.
                </p>
              )}
            </div>
          )}
        </main>

        {/* Transcripción */}
        {showTranscript && (
          <aside className="fixed inset-x-3 bottom-24 top-3 z-10 flex flex-col rounded-3xl bg-surface md:static md:w-80 md:shrink-0">
            <div className="flex items-center justify-between px-5 pb-2 pt-4">
              <h2 className="text-lg font-bold">Transcripción</h2>
              <button onClick={() => setShowTranscript(false)} aria-label="Cerrar" className="rounded-full p-2 text-muted hover:bg-surface-2 hover:text-ink">
                ✕
              </button>
            </div>
            <ol className="flex flex-1 flex-col gap-3 overflow-y-auto px-5 pb-5 text-sm">
              {lines.length === 0 && <li className="text-muted">Aquí aparecerá la conversación.</li>}
              {lines.map((l, i) => (
                <li key={i}>
                  <p className={`text-xs font-semibold ${l.who === "tu" ? "text-brand-text" : "text-coral-text"}`}>
                    {l.who === "tu" ? "Tú" : interviewer}
                  </p>
                  <p>{l.text}</p>
                </li>
              ))}
            </ol>
          </aside>
        )}
      </div>

      {/* Subtítulos o respuesta escrita */}
      {phase === "listening" && typingMode ? (
        <div className="mx-auto w-full max-w-3xl px-3">
          <textarea
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
            rows={3}
            autoFocus
            placeholder="Escribe tu respuesta…"
            className="w-full rounded-2xl border-2 border-line bg-surface px-4 py-3 outline-none focus:border-brand"
          />
        </div>
      ) : (
        captions &&
        phase !== "done" && (
          <div className="mx-auto flex min-h-16 w-full max-w-3xl items-center justify-center px-3">
            <p className="rounded-xl bg-black/70 px-4 py-2 text-center text-lg leading-snug">
              {listeningByVoice ? (
                <>
                  <span className="mr-2 text-sm font-semibold text-brand-text">Tú</span>
                  {stt.transcript}{" "}
                  <span className="text-muted">{stt.interim || (!stt.transcript && "Te escucho… responde cuando quieras.")}</span>
                </>
              ) : phase === "thinking" ? (
                <span className="text-muted motion-safe:animate-pulse">…</span>
              ) : current ? (
                <>
                  <span className="mr-2 text-sm font-semibold text-coral-text">{interviewer}</span>
                  {current.say}
                </>
              ) : null}
            </p>
          </div>
        )
      )}

      {/* Barra de controles */}
      <footer className="flex flex-col items-center gap-2 px-3 py-3 sm:grid sm:grid-cols-[1fr_auto_1fr] sm:px-5">
        <div className="hidden min-w-0 items-center gap-3 text-sm lg:flex">
          <span className="font-mono tabular-nums">{clock}</span>
          <span className="h-4 w-px bg-line" />
          <span className="truncate">
            <span className="font-semibold">{puesto}</span> <span className="text-muted">· {questionLabel}</span>
          </span>
        </div>

        <div className="flex flex-wrap items-center justify-center gap-2 sm:col-start-2 sm:gap-3">
          {phase === "listening" && (
            <button onClick={finishAnswer} className={`${btnGo} h-12 px-6 max-sm:w-full`}>
              {typingMode ? "Enviar respuesta" : "Terminé de responder"}
            </button>
          )}
          {phase === "retry" && (
            <button onClick={() => (pendingAnswer ? sendAnswer(pendingAnswer) : finishAnswer())} className={`${btnGo} h-12 px-6 max-sm:w-full`}>
              Reintentar
            </button>
          )}
          {phase !== "done" && (
            <>
              <RoundButton label={camStream ? "Apagar cámara" : "Encender cámara"} onClick={toggleCamera} tone={camStream ? "glass" : "off"}>
                <CamIcon off={!camStream} />
              </RoundButton>
              <RoundButton
                label={captions ? "Ocultar subtítulos" : "Mostrar subtítulos"}
                onClick={() => setCaptions((c) => !c)}
                tone={captions ? "on" : "glass"}
              >
                <CaptionsIcon />
              </RoundButton>
              <RoundButton label="Repetir pregunta" onClick={repeat} disabled={phase !== "listening"} tone="glass">
                <RepeatIcon />
              </RoundButton>
              {!typingMode && (phase === "listening" || (phase === "retry" && !pendingAnswer)) && (
                <RoundButton label="Prefiero escribir" onClick={switchToTyping} tone="glass">
                  <KeyboardIcon />
                </RoundButton>
              )}
            </>
          )}
          <Link
            href={`/entrevista/${interviewId}`}
            aria-label="Salir de la entrevista"
            title="Salir de la entrevista"
            className="flex h-12 w-16 items-center justify-center rounded-full bg-[#ea4335] text-white transition hover:brightness-110"
          >
            <HangUpIcon />
          </Link>
          <span className="sm:hidden">{transcriptButton}</span>
        </div>

        <div className="hidden justify-end sm:flex">{transcriptButton}</div>
      </footer>
    </div>
  );
}

// ---------- Piezas de la vista ----------

function RoundButton({
  label,
  onClick,
  disabled,
  tone,
  children,
}: {
  label: string;
  onClick: () => void;
  disabled?: boolean;
  /** on: activado (lima) · off: apagado (rojo) · glass: normal · plain: sin fondo */
  tone: "on" | "off" | "glass" | "plain";
  children: React.ReactNode;
}) {
  const tones = {
    on: "bg-brand text-[#17140f]",
    off: "bg-[#ea4335] text-white",
    glass: "bg-white/15 text-[#f4efe5] backdrop-blur hover:bg-white/25",
    plain: "text-[#f4efe5] hover:bg-white/10",
  };
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={label}
      title={label}
      className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-full transition disabled:opacity-40 ${tones[tone]}`}
    >
      {children}
    </button>
  );
}

/** Tres barritas que suben con el volumen (como el indicador de quién habla en Meet). */
function LevelBars({ level, animated }: { level: number; animated?: boolean }) {
  const heights = [0.55, 1, 0.55].map((f) => Math.max(0.2, Math.min(1, level * 2.2 * f)));
  return (
    <span className="flex h-3.5 items-center gap-[3px]" aria-hidden="true">
      {heights.map((h, i) => (
        <span
          key={i}
          className={`w-[3px] rounded-full bg-[#17140f] ${animated ? "motion-safe:animate-pulse" : "transition-[height] duration-75"}`}
          style={{ height: `${h * 100}%`, animationDelay: `${i * 200}ms` }}
        />
      ))}
    </span>
  );
}

const svg = {
  width: 22,
  height: 22,
  viewBox: "0 0 24 24",
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 2,
  strokeLinecap: "round" as const,
  strokeLinejoin: "round" as const,
  "aria-hidden": true,
};

function MicIcon({ small }: { small?: boolean }) {
  return (
    <svg {...svg} width={small ? 16 : 22} height={small ? 16 : 22}>
      <rect x="9" y="2" width="6" height="12" rx="3" />
      <path d="M5 11a7 7 0 0 0 14 0M12 18v4" />
    </svg>
  );
}

function CamIcon({ off }: { off?: boolean }) {
  return (
    <svg {...svg}>
      <rect x="2" y="6" width="14" height="12" rx="2" />
      <path d="m16 10 6-3v10l-6-3" />
      {off && <path d="M3 3l18 18" />}
    </svg>
  );
}

function CaptionsIcon() {
  return (
    <svg {...svg}>
      <rect x="3" y="5" width="18" height="14" rx="2" />
      <path d="M10 10.5a2 2 0 1 0 0 3M17 10.5a2 2 0 1 0 0 3" />
    </svg>
  );
}

function RepeatIcon() {
  return (
    <svg {...svg}>
      <path d="M3 12a9 9 0 1 0 3-6.7L3 8" />
      <path d="M3 3v5h5" />
    </svg>
  );
}

function KeyboardIcon() {
  return (
    <svg {...svg}>
      <rect x="2" y="6" width="20" height="12" rx="2" />
      <path d="M6 10h.01M10 10h.01M14 10h.01M18 10h.01M7 14h10" />
    </svg>
  );
}

function ChatIcon() {
  return (
    <svg {...svg}>
      <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
      <path d="M8 9h8M8 13h5" />
    </svg>
  );
}

function SpeakerIcon() {
  return (
    <svg {...svg} width={16} height={16}>
      <path d="M11 5 6 9H2v6h4l5 4z" />
      <path d="M15.5 8.5a5 5 0 0 1 0 7M19 5a10 10 0 0 1 0 14" />
    </svg>
  );
}

function HangUpIcon() {
  return (
    <svg {...svg} width={26} height={26} fill="currentColor" stroke="none">
      <path d="M12 9c-2.9 0-5.6.6-8 1.7-.8.4-1.2 1.2-1.2 2.1v2.4c0 .7.7 1.2 1.4 1l3.3-.9c.5-.1.9-.6.9-1.2v-1.6c1.1-.3 2.3-.5 3.6-.5s2.5.2 3.6.5v1.6c0 .6.4 1 .9 1.2l3.3.9c.7.2 1.4-.3 1.4-1v-2.4c0-.9-.5-1.7-1.2-2.1C17.6 9.6 14.9 9 12 9z" />
    </svg>
  );
}
