"use client";

import { motion } from "framer-motion";
import { Check, Info, Loader2, Mic, Square, WifiOff } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { api, OFFLINE_MESSAGE } from "@/lib/api";
import { toast } from "@/lib/toast";
import { getRecognitionCtor, recognitionErrorMessage, type RecognitionEvent, type SpeechRecognitionLike } from "@/lib/speech";
import { cn, formatClock } from "@/lib/utils";
import { Badge, Card, CardTitle } from "./ui/card";
import { Waveform } from "./Waveform";

/**
 * Live capture without any API key. The browser's built-in speech recognition transcribes Korean speech;
 * the user marks who is talking ("나" / counterpart); each finished phrase is saved as it is recognised.
 * Analysis runs on the server with the offline rule engine (or OpenAI when a key is configured).
 */
type Phase = "idle" | "live" | "stopping" | "analyzing";
interface Line {
  id: number;
  speaker: string;
  text: string;
  start_sec: number;
  end_sec: number;
}

const ME = "나";
const SPEAKER_STYLE: Record<string, string> = {
  [ME]: "border-accent-cyan/40 text-accent-cyan",
};

function errorText(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

export function BrowserLiveRecorder({ offline }: { offline: boolean }) {
  const router = useRouter();
  const [phase, setPhase] = useState<Phase>("idle");
  const [supported, setSupported] = useState<boolean | null>(null);
  const [speaker, setSpeaker] = useState<string>(ME);
  const [counterpart, setCounterpart] = useState("");
  const [lines, setLines] = useState<Line[]>([]);
  const [interim, setInterim] = useState("");
  const [elapsed, setElapsed] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [analyser, setAnalyser] = useState<AnalyserNode | null>(null);

  const sessionRef = useRef<string | null>(null);
  const recRef = useRef<SpeechRecognitionLike | null>(null);
  const micRef = useRef<MediaStream | null>(null);
  const ctxRef = useRef<AudioContext | null>(null);
  const runningRef = useRef(false);
  const startedAtRef = useRef(0);
  const lastEndRef = useRef(0);
  const seqRef = useRef(0);
  const speakerRef = useRef(ME);
  const counterpartRef = useRef("");
  const interimRef = useRef("");
  const saveChainRef = useRef<Promise<void>>(Promise.resolve());
  const stoppedRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    setSupported(getRecognitionCtor() !== null);
    return () => {
      runningRef.current = false;
      recRef.current?.abort();
      micRef.current?.getTracks().forEach((t) => t.stop());
      ctxRef.current?.close().catch(() => undefined);
    };
  }, []);

  useEffect(() => {
    if (phase !== "live") return;
    const id = window.setInterval(() => setElapsed((Date.now() - startedAtRef.current) / 1000), 250);
    return () => window.clearInterval(id);
  }, [phase]);

  const now = () => (Date.now() - startedAtRef.current) / 1000;

  const enqueueSave = (sessionId: string, line: Line) => {
    const who = line.speaker;
    saveChainRef.current = saveChainRef.current.then(async () => {
      try {
        await api.pasteSegments(sessionId, [
          {
            speaker_label: who === ME ? "Speaker A" : "Speaker B",
            speaker_name: who,
            start_sec: line.start_sec,
            end_sec: line.end_sec,
            text: line.text,
          },
        ]);
      } catch (e) {
        toast.error(`발화 저장 실패: ${errorText(e)}`);
      }
    });
  };

  const commitFinal = (text: string) => {
    const clean = text.trim();
    if (!clean || !sessionRef.current) return;
    const end = now();
    const start = lastEndRef.current;
    lastEndRef.current = end;
    const line: Line = {
      id: ++seqRef.current,
      speaker: speakerRef.current === ME ? ME : counterpartRef.current || "상대방",
      text: clean,
      start_sec: start,
      end_sec: end,
    };
    setLines((prev) => [...prev, line]);
    enqueueSave(sessionRef.current, line);
  };

  const onResult = (e: RecognitionEvent) => {
    let pending = "";
    for (let i = e.resultIndex; i < e.results.length; i++) {
      const result = e.results[i];
      const text = result[0]?.transcript ?? "";
      if (result.isFinal) commitFinal(text);
      else pending += text;
    }
    interimRef.current = pending;
    setInterim(pending);
  };

  const startRecognition = () => {
    const Ctor = getRecognitionCtor();
    if (!Ctor) return;
    const rec = new Ctor();
    rec.lang = "ko-KR";
    rec.continuous = true;
    rec.interimResults = true;
    rec.onresult = onResult;
    rec.onerror = (e) => {
      const message = recognitionErrorMessage(e.error);
      if (message) {
        setError(message);
        if (e.error === "not-allowed" || e.error === "service-not-allowed" || e.error === "audio-capture") {
          runningRef.current = false;
        }
      }
    };
    rec.onend = () => {
      // Browsers end recognition after a stretch of silence; restart it while the session is live.
      if (runningRef.current) {
        try {
          rec.start();
          return;
        } catch {
          /* fall through to stop */
        }
      }
      if (stoppedRef.current) {
        stoppedRef.current();
        stoppedRef.current = null;
      } else {
        // Ended by an error (e.g. microphone denied) rather than by the user: reset the UI.
        releaseMedia();
        setPhase((prev) => (prev === "live" ? "idle" : prev));
      }
    };
    recRef.current = rec;
    rec.start();
  };

  const releaseMedia = () => {
    micRef.current?.getTracks().forEach((t) => t.stop());
    micRef.current = null;
    ctxRef.current?.close().catch(() => undefined);
    ctxRef.current = null;
    setAnalyser(null);
  };

  const start = async () => {
    setError(null);
    if (offline) return setError(OFFLINE_MESSAGE);
    if (!getRecognitionCtor()) return setError("이 브라우저는 음성 인식을 지원하지 않습니다. Chrome 또는 Edge를 사용하세요.");
    if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
      return setError("마이크는 localhost 또는 HTTPS 주소에서만 사용할 수 있습니다. http://localhost:3000 으로 접속하세요.");
    }

    try {
      const name = counterpart.trim();
      const session = await api.createSession(
        `실시간 대화 ${new Date().toLocaleString("ko-KR", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" })}`,
        "live",
        name ? [name] : [],
      );
      sessionRef.current = session.id;
      counterpartRef.current = name;

      // Separate stream for the waveform only; recognition manages its own microphone.
      const mic = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
      micRef.current = mic;
      const ctx = new AudioContext();
      ctxRef.current = ctx;
      const node = ctx.createAnalyser();
      node.fftSize = 512;
      ctx.createMediaStreamSource(mic).connect(node);
      setAnalyser(node);

      setLines([]);
      setInterim("");
      interimRef.current = "";
      seqRef.current = 0;
      lastEndRef.current = 0;
      setElapsed(0);
      startedAtRef.current = Date.now();
      runningRef.current = true;
      startRecognition();
      setPhase("live");
    } catch (e) {
      runningRef.current = false;
      releaseMedia();
      setError(e instanceof DOMException && (e.name === "NotAllowedError" || e.name === "SecurityError")
        ? "마이크 권한이 차단되어 있습니다. 주소창의 사이트 권한에서 마이크를 허용하세요."
        : e instanceof DOMException && e.name === "NotFoundError"
          ? "사용 가능한 마이크를 찾을 수 없습니다."
          : errorText(e));
      setPhase("idle");
    }
  };

  const stop = async () => {
    const sessionId = sessionRef.current;
    if (!sessionId) return;
    setPhase("stopping");
    runningRef.current = false;

    // Let the recogniser deliver its last result, then flush any phrase still in progress.
    const ended = new Promise<void>((resolve) => (stoppedRef.current = resolve));
    recRef.current?.stop();
    await Promise.race([ended, new Promise((r) => setTimeout(r, 2500))]);
    if (interimRef.current.trim()) commitFinal(interimRef.current);
    interimRef.current = "";
    setInterim("");
    await saveChainRef.current;
    releaseMedia();

    setPhase("analyzing");
    try {
      await api.analyze(sessionId);
      toast.success("분석이 완료되었습니다.");
      router.push(`/sessions/${sessionId}`);
    } catch (e) {
      toast.error(`분석 실패: ${errorText(e)}`);
      setPhase("idle");
    }
  };

  const counterpartLabel = counterpart.trim() || "상대방";
  const speakerOptions = [ME, counterpartLabel];

  const live = phase === "live";
  const busy = phase === "stopping" || phase === "analyzing";
  const badge = { idle: "대기", live: "실시간 인식", stopping: "마무리 중", analyzing: "분석 중" }[phase];

  return (
    <div className="flex h-full min-h-0">
      <section className="flex min-w-0 flex-1 flex-col">
        <header className="flex items-center justify-between border-b border-line bg-obsidian/60 px-8 pb-5 pt-6 backdrop-blur-md">
          <div>
            <p className="mb-1.5 text-[10.5px] font-medium uppercase tracking-[0.2em] text-accent-cyan/80">Real-time</p>
            <h1 className="text-[22px] font-semibold tracking-tight">실시간 캡처</h1>
            <p className="mt-1 text-[13px] text-ink-muted">
              API 키 없이 브라우저의 음성 인식으로 바로 받아 적습니다. 말하는 사람을 전환하면 화자가 구분됩니다.
            </p>
          </div>
          <Badge className={cn("px-2.5 py-1", live && "border-red-500/40 text-red-300")}>
            {live && <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-red-400" />}
            {badge}
          </Badge>
        </header>

        <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-8">
          {offline && (
            <div className="flex items-start gap-3 rounded-xl border border-red-500/30 bg-red-500/10 p-4 text-[13px] text-red-100">
              <WifiOff className="mt-0.5 h-4 w-4 shrink-0 text-red-300" />
              <p>{OFFLINE_MESSAGE}</p>
            </div>
          )}
          {supported === false && (
            <div className="flex items-start gap-3 rounded-xl border border-amber-400/30 bg-amber-400/10 p-4 text-[13px] text-amber-100">
              <Info className="mt-0.5 h-4 w-4 shrink-0 text-amber-300" />
              <p>이 브라우저는 음성 인식을 지원하지 않습니다. Chrome 또는 Edge에서 여시거나, 받은 녹음 화면의 녹취 붙여넣기를 사용하세요.</p>
            </div>
          )}

          <Card className="p-6">
            <div className="flex items-center justify-between">
              <CardTitle>Waveform</CardTitle>
              <span className="font-mono text-3xl tabular-nums tracking-tight text-ink">{formatClock(elapsed)}</span>
            </div>
            <Waveform analyser={analyser} className="mt-4 h-28 w-full" />

            <div className="mt-6 flex flex-wrap items-end justify-between gap-4">
              <div>
                <p className="mb-2 text-[11px] uppercase tracking-wider text-ink-muted">말하는 사람</p>
                <div className="inline-flex rounded-full border border-line bg-obsidian/60 p-1">
                  {speakerOptions.map((name) => (
                    <button
                      key={name}
                      onClick={() => {
                        speakerRef.current = name;
                        setSpeaker(name);
                      }}
                      className={cn(
                        "relative rounded-full px-4 py-1.5 text-xs transition-colors",
                        speaker === name ? "text-obsidian" : "text-ink-muted hover:text-ink",
                      )}
                    >
                      {speaker === name && (
                        <motion.span
                          layoutId="speaker-pill"
                          className="absolute inset-0 rounded-full bg-gradient-to-r from-accent-cyan to-accent-indigo"
                          transition={{ type: "spring", stiffness: 500, damping: 36 }}
                        />
                      )}
                      <span className="relative">{name}</span>
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex items-end gap-3">
                <label className="flex flex-col gap-1.5 text-[11px] text-ink-muted">
                  상대방 이름 (선택)
                  <input
                    value={counterpart}
                    disabled={live || busy}
                    onChange={(e) => setCounterpart(e.target.value.slice(0, 20))}
                    placeholder="예: 김민수"
                    className="h-9 w-40 rounded-lg border border-line bg-obsidian px-3 text-xs text-ink placeholder:text-ink-muted/50 focus:border-accent-cyan/60 focus:outline-none disabled:opacity-40"
                  />
                </label>
                {!live ? (
                  <motion.button
                    whileHover={{ scale: 1.03 }}
                    whileTap={{ scale: 0.96 }}
                    onClick={start}
                    disabled={busy || supported === false}
                    className="flex h-11 items-center gap-2 rounded-full bg-gradient-to-r from-accent-cyan to-accent-indigo px-6 text-sm font-semibold text-obsidian shadow-glow disabled:opacity-40"
                  >
                    {phase === "idle" ? <Mic className="h-4 w-4" /> : <Loader2 className="h-4 w-4 animate-spin" />}
                    녹음 시작
                  </motion.button>
                ) : (
                  <motion.button
                    whileTap={{ scale: 0.96 }}
                    onClick={stop}
                    className="flex h-11 items-center gap-2 rounded-full border border-red-500/40 bg-red-500/15 px-6 text-sm font-semibold text-red-200"
                  >
                    <Square className="h-3.5 w-3.5 fill-current" />
                    종료 &amp; 분석
                  </motion.button>
                )}
              </div>
            </div>

            {phase === "stopping" && (
              <p className="mt-4 flex items-center gap-2 text-xs text-accent-cyan">
                <Loader2 className="h-3.5 w-3.5 animate-spin" /> 마지막 발화를 저장하는 중…
              </p>
            )}
            {phase === "analyzing" && (
              <p className="mt-4 flex items-center gap-2 text-xs text-accent-cyan">
                <Loader2 className="h-3.5 w-3.5 animate-spin" /> 요약, 결정 사항, 액션, 일정을 정리하는 중…
              </p>
            )}
            {error && <p className="mt-4 text-xs leading-relaxed text-red-300">{error}</p>}
          </Card>

          <Card className="flex min-h-[260px] flex-1 flex-col p-6">
            <div className="flex items-center justify-between">
              <CardTitle>실시간 녹취</CardTitle>
              <span className="text-[11px] text-ink-muted">{lines.length}개 발화</span>
            </div>
            <ul className="mt-4 flex flex-1 flex-col gap-2.5 overflow-y-auto pr-1">
              {lines.length === 0 && !interim && (
                <li className="m-auto py-10 text-center text-xs text-ink-muted">
                  {live ? "말씀하시면 여기에 받아 적습니다." : "녹음을 시작하면 녹취 결과가 여기에 나타납니다."}
                </li>
              )}
              {lines.map((line) => (
                <motion.li key={line.id} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} className="flex items-start gap-3">
                  <span
                    className={cn(
                      "mt-0.5 shrink-0 rounded-full border px-2 py-0.5 text-[10px] font-medium",
                      SPEAKER_STYLE[line.speaker] ?? "border-accent-indigo/40 text-accent-indigo",
                    )}
                  >
                    {line.speaker}
                  </span>
                  <p className="flex-1 rounded-lg border border-line bg-obsidian/60 px-3 py-2 text-sm leading-relaxed text-ink">
                    {line.text}
                    <span className="ml-2 font-mono text-[10px] text-ink-muted/70">{formatClock(line.start_sec)}</span>
                  </p>
                </motion.li>
              ))}
              {interim && (
                <li className="flex items-start gap-3 opacity-60">
                  <span className="mt-0.5 shrink-0 rounded-full border border-dashed border-line px-2 py-0.5 text-[10px] text-ink-muted">
                    {speaker}
                  </span>
                  <p className="px-3 py-2 text-sm italic leading-relaxed text-ink-muted">{interim}</p>
                </li>
              )}
            </ul>
          </Card>
        </div>
      </section>

      <aside className="hidden w-[300px] shrink-0 flex-col gap-4 border-l border-line bg-surface/40 p-6 xl:flex">
        <CardTitle>처리 방식</CardTitle>
        <ul className="space-y-3 text-xs leading-relaxed text-ink-muted">
          <li className="flex gap-2.5">
            <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-400" />
            <span>음성 인식: 브라우저 내장 기능 (ko-KR), 키 불필요</span>
          </li>
          <li className="flex gap-2.5">
            <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-400" />
            <span>화자 구분: 말하는 사람을 직접 전환</span>
          </li>
          <li className="flex gap-2.5">
            <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-400" />
            <span>요약과 액션: 로컬 규칙 엔진, 외부 전송 없음</span>
          </li>
        </ul>
        <p className="mt-auto rounded-lg border border-line bg-obsidian/60 p-3 text-[11px] leading-relaxed text-ink-muted">
          Deepgram과 OpenAI 키를 추가하면 자동 화자 분리와 더 정확한 요약을 사용할 수 있습니다. 설정은 backend/.env에서 합니다.
        </p>
      </aside>
    </div>
  );
}
