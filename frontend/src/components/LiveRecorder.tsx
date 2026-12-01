"use client";

import { motion } from "framer-motion";
import { AlertTriangle, Loader2, Mic, MonitorUp, Radio, Square } from "lucide-react";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api, fetchHealth, liveSocketUrl, missingKeysMessage, OFFLINE_MESSAGE } from "@/lib/api";
import { toast } from "@/lib/toast";
import type { Health, LiveServerMessage } from "@/lib/types";
import { cn, formatClock, INTENT_KEYWORDS } from "@/lib/utils";
import { Badge, Card, CardTitle } from "./ui/card";

/**
 * Real-time capture: an AudioWorklet turns the microphone (and optional tab audio) into 16-bit PCM
 * frames, which stream over /ws/live/{id} to Deepgram. Interim and final transcript lines come back
 * on the same socket and final segments are saved server-side as they arrive.
 */
const FRAME_SAMPLES = 2048; // ~43 ms at 48 kHz
const INTENT_RE = new RegExp(`(${INTENT_KEYWORDS.join("|")})`, "g");
const SPEAKER_STYLE = ["border-accent-cyan/40 text-accent-cyan", "border-accent-indigo/40 text-accent-indigo", "border-line text-ink-muted"];

const WORKLET_SRC = `
class PcmCapture extends AudioWorkletProcessor {
  constructor() { super(); this.parts = []; this.length = 0; }
  process(inputs) {
    const channel = inputs[0] && inputs[0][0];
    if (channel && channel.length) {
      this.parts.push(new Float32Array(channel));
      this.length += channel.length;
      if (this.length >= ${FRAME_SAMPLES}) {
        const out = new Float32Array(this.length);
        let offset = 0;
        for (const part of this.parts) { out.set(part, offset); offset += part.length; }
        this.parts = []; this.length = 0;
        this.port.postMessage(out, [out.buffer]);
      }
    }
    return true;
  }
}
registerProcessor("pcm-capture", PcmCapture);
`;

type Phase = "idle" | "connecting" | "live" | "stopping" | "analyzing";
interface Line {
  id: number;
  speaker: string;
  text: string;
  start_sec: number;
}

function toPcm16(f32: Float32Array): ArrayBuffer {
  const out = new ArrayBuffer(f32.length * 2);
  const view = new DataView(out);
  for (let i = 0; i < f32.length; i++) {
    const s = Math.max(-1, Math.min(1, f32[i]));
    view.setInt16(i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }
  return out;
}

function errorText(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

/** Map browser and API failures to a message the user can act on. */
function startErrorMessage(e: unknown): string {
  const name = e instanceof DOMException ? e.name : "";
  if (name === "NotAllowedError" || name === "SecurityError") {
    return "마이크 권한이 차단되어 있습니다. 주소창 왼쪽의 사이트 권한 설정에서 마이크를 허용한 뒤 다시 시도하세요.";
  }
  if (name === "NotFoundError" || name === "OverconstrainedError") {
    return "사용 가능한 마이크를 찾을 수 없습니다. 장치 연결과 시스템 입력 설정을 확인하세요.";
  }
  if (name === "NotReadableError") {
    return "다른 앱이 마이크를 사용 중이라 열 수 없습니다. 해당 앱을 종료한 뒤 다시 시도하세요.";
  }
  return `녹음을 시작할 수 없습니다: ${errorText(e)}`;
}

const PHASE_LABEL: Record<Phase, string> = {
  idle: "대기",
  connecting: "연결 중",
  live: "실시간 녹취",
  stopping: "마무리 중",
  analyzing: "분석 중",
};

export function LiveRecorder() {
  const router = useRouter();
  const [phase, setPhase] = useState<Phase>("idle");
  const [includeSystem, setIncludeSystem] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [lines, setLines] = useState<Line[]>([]);
  const [interim, setInterim] = useState<Line | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [health, setHealth] = useState<Health | null>(null);
  const [healthChecked, setHealthChecked] = useState(false);

  const sessionRef = useRef<string | null>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const ctxRef = useRef<AudioContext | null>(null);
  const nodeRef = useRef<AudioWorkletNode | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const streamsRef = useRef<MediaStream[]>([]);
  const startedAtRef = useRef(0);
  const lineSeq = useRef(0);
  const readyRef = useRef<{ resolve: () => void; reject: (e: Error) => void } | null>(null);
  const closedRef = useRef<(() => void) | null>(null);
  const stoppingRef = useRef(false);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  const releaseAudio = useCallback(() => {
    if (nodeRef.current) nodeRef.current.port.onmessage = null;
    nodeRef.current?.disconnect();
    streamsRef.current.forEach((s) => s.getTracks().forEach((t) => t.stop()));
    streamsRef.current = [];
    ctxRef.current?.close().catch(() => undefined);
    ctxRef.current = null;
    nodeRef.current = null;
    analyserRef.current = null;
  }, []);

  useEffect(() => {
    fetchHealth().then((h) => {
      setHealth(h);
      setHealthChecked(true);
    });
    return () => {
      wsRef.current?.close();
      releaseAudio();
    };
  }, [releaseAudio]);

  // Elapsed timer
  useEffect(() => {
    if (phase !== "live") return;
    const id = window.setInterval(() => setElapsed((Date.now() - startedAtRef.current) / 1000), 250);
    return () => window.clearInterval(id);
  }, [phase]);

  // Waveform visualiser
  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx2d = canvas?.getContext("2d");
    if (!canvas || !ctx2d) return;
    let raf = 0;
    const fit = () => {
      const dpr = window.devicePixelRatio || 1;
      canvas.width = canvas.clientWidth * dpr;
      canvas.height = canvas.clientHeight * dpr;
      ctx2d.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    fit();
    window.addEventListener("resize", fit);
    const draw = (t: number) => {
      const w = canvas.clientWidth;
      const h = canvas.clientHeight;
      ctx2d.clearRect(0, 0, w, h);
      const analyser = analyserRef.current;
      const data = new Uint8Array(analyser ? analyser.fftSize : 256);
      if (analyser) analyser.getByteTimeDomainData(data);
      else data.fill(128);
      const gradient = ctx2d.createLinearGradient(0, 0, w, 0);
      gradient.addColorStop(0, "#38BDF8");
      gradient.addColorStop(1, "#818CF8");
      ctx2d.strokeStyle = gradient;
      ctx2d.lineWidth = 2;
      ctx2d.shadowColor = "rgba(56,189,248,0.55)";
      ctx2d.shadowBlur = analyser ? 12 : 0;
      ctx2d.beginPath();
      const step = w / data.length;
      for (let i = 0; i < data.length; i++) {
        const live = data[i] / 128 - 1;
        const idle = Math.sin(t / 700 + i * 0.12) * 0.03;
        const y = h / 2 + (live * 0.9 + idle) * (h / 2);
        if (i === 0) ctx2d.moveTo(0, y);
        else ctx2d.lineTo(i * step, y);
      }
      ctx2d.stroke();
      raf = requestAnimationFrame(draw);
    };
    raf = requestAnimationFrame(draw);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("resize", fit);
    };
  }, []);

  const handleMessage = useCallback(
    (ev: MessageEvent) => {
      let msg: LiveServerMessage;
      try {
        msg = JSON.parse(ev.data as string) as LiveServerMessage;
      } catch {
        return;
      }
      switch (msg.type) {
        case "ready":
          readyRef.current?.resolve();
          readyRef.current = null;
          break;
        case "interim":
        case "final": {
          const line: Line = {
            id: ++lineSeq.current,
            speaker: msg.speaker,
            text: msg.text,
            start_sec: msg.start_sec,
          };
          if (msg.type === "interim") setInterim(line);
          else {
            setInterim(null);
            setLines((prev) => [...prev, line]);
          }
          break;
        }
        case "closed":
          closedRef.current?.();
          closedRef.current = null;
          break;
        case "error":
          if (readyRef.current) {
            readyRef.current.reject(new Error(msg.message));
            readyRef.current = null;
          } else if (!stoppingRef.current) {
            setError(msg.message);
          }
          closedRef.current?.();
          closedRef.current = null;
          break;
      }
    },
    [],
  );

  const start = async () => {
    setError(null);
    stoppingRef.current = false;

    const h = await fetchHealth();
    setHealth(h);
    if (!h) return setError(OFFLINE_MESSAGE);
    const missing = missingKeysMessage(h);
    if (missing) return setError(missing);
    if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
      return setError("마이크는 localhost 또는 HTTPS 주소에서만 사용할 수 있습니다. http://localhost:3000 으로 접속하세요.");
    }

    setPhase("connecting");
    try {
      const session = await api.createSession(
        `실시간 녹음 ${new Date().toLocaleString("ko-KR", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" })}`,
        "live",
      );
      sessionRef.current = session.id;
      setLines([]);
      setInterim(null);
      setElapsed(0);

      const mic = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, channelCount: 1 },
      });
      streamsRef.current = [mic];

      const ctx = new AudioContext();
      ctxRef.current = ctx;
      const workletUrl = URL.createObjectURL(new Blob([WORKLET_SRC], { type: "application/javascript" }));
      await ctx.audioWorklet.addModule(workletUrl);
      URL.revokeObjectURL(workletUrl);

      const node = new AudioWorkletNode(ctx, "pcm-capture", { numberOfInputs: 1, numberOfOutputs: 1 });
      nodeRef.current = node;
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 512;
      analyserRef.current = analyser;

      const micSource = ctx.createMediaStreamSource(mic);
      micSource.connect(node);
      micSource.connect(analyser);

      if (includeSystem) {
        try {
          const display = await navigator.mediaDevices.getDisplayMedia({ audio: true, video: true });
          streamsRef.current.push(display);
          display.getVideoTracks().forEach((t) => t.stop());
          if (display.getAudioTracks().length > 0) {
            const tabSource = ctx.createMediaStreamSource(new MediaStream(display.getAudioTracks()));
            tabSource.connect(node);
            tabSource.connect(analyser);
          } else {
            toast.info("공유 대상에 오디오가 없어 마이크만 녹음합니다.");
          }
        } catch {
          toast.info("시스템 오디오를 가져오지 못해 마이크만 녹음합니다.");
        }
      }

      // The worklet only runs while it is pulled into the graph; a silent sink keeps it alive without playback.
      const sink = ctx.createGain();
      sink.gain.value = 0;
      node.connect(sink).connect(ctx.destination);

      const ws = new WebSocket(liveSocketUrl(session.id));
      ws.binaryType = "arraybuffer";
      wsRef.current = ws;
      ws.onmessage = handleMessage;
      ws.onclose = () => {
        if (stoppingRef.current) return;
        readyRef.current?.reject(new Error("실시간 서버에 연결하지 못했습니다."));
        readyRef.current = null;
        setError((prev) => prev ?? "실시간 연결이 끊어졌습니다. 지금까지의 녹취는 저장되어 있습니다.");
        releaseAudio();
        setPhase("idle");
      };

      const ready = new Promise<void>((resolve, reject) => {
        readyRef.current = { resolve, reject };
      });
      await new Promise<void>((resolve, reject) => {
        ws.onopen = () => {
          ws.send(JSON.stringify({ type: "start", sample_rate: ctx.sampleRate }));
          resolve();
        };
        ws.onerror = () => reject(new Error(OFFLINE_MESSAGE));
      });
      await Promise.race([
        ready,
        new Promise<void>((_, reject) => setTimeout(() => reject(new Error("음성 인식 서버 응답이 없습니다.")), 10000)),
      ]);

      node.port.onmessage = (e: MessageEvent<Float32Array>) => {
        if (ws.readyState === WebSocket.OPEN) ws.send(toPcm16(e.data));
      };
      startedAtRef.current = Date.now();
      setPhase("live");
    } catch (e) {
      setError(e instanceof DOMException ? startErrorMessage(e) : errorText(e));
      wsRef.current?.close();
      wsRef.current = null;
      releaseAudio();
      setPhase("idle");
    }
  };

  const stop = async () => {
    const ws = wsRef.current;
    if (!ws || !sessionRef.current) return;
    stoppingRef.current = true;
    setPhase("stopping");
    if (nodeRef.current) nodeRef.current.port.onmessage = null;

    const closed = new Promise<void>((resolve) => (closedRef.current = resolve));
    if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: "stop" }));
    await Promise.race([closed, new Promise((r) => setTimeout(r, 20000))]);
    ws.close();
    wsRef.current = null;
    releaseAudio();

    setPhase("analyzing");
    try {
      await api.analyze(sessionRef.current);
      toast.success("분석이 완료되었습니다.");
      router.push(`/sessions/${sessionRef.current}`);
    } catch (e) {
      toast.error(`분석 실패: ${errorText(e)}`);
      setPhase("idle");
    }
  };

  const intents = useMemo(() => {
    const counts = new Map<string, { count: number; last: string }>();
    for (const line of lines) {
      for (const match of line.text.match(INTENT_RE) ?? []) {
        const prev = counts.get(match);
        counts.set(match, { count: (prev?.count ?? 0) + 1, last: line.text });
      }
    }
    return [...counts.entries()].sort((a, b) => b[1].count - a[1].count);
  }, [lines]);

  const speakerIndex = useMemo(() => {
    const order = new Map<string, number>();
    lines.forEach((l) => order.has(l.speaker) || order.set(l.speaker, order.size));
    return order;
  }, [lines]);

  const highlight = (text: string) =>
    text.split(INTENT_RE).map((part, i) =>
      i % 2 === 1 ? (
        <mark key={i} className="rounded bg-accent-cyan/15 px-0.5 text-accent-cyan">
          {part}
        </mark>
      ) : (
        <span key={i}>{part}</span>
      ),
    );

  const live = phase === "live";
  const busy = phase === "connecting" || phase === "stopping" || phase === "analyzing";
  const keysMissing = healthChecked && health !== null && !health.deepgram_configured;

  return (
    <div className="flex h-full min-h-0">
      <section className="flex min-w-0 flex-1 flex-col">
        <header className="flex items-center justify-between border-b border-line bg-obsidian/60 px-8 pb-5 pt-6 backdrop-blur-md">
          <div>
            <p className="mb-1.5 text-[10.5px] font-medium uppercase tracking-[0.2em] text-accent-cyan/80">Real-time</p>
            <h1 className="text-[22px] font-semibold tracking-tight">실시간 캡처</h1>
            <p className="mt-1 text-[13px] text-ink-muted">말하는 내용을 즉시 녹취하고, 화자를 구분하며, 종료하면 요약과 액션을 제안합니다.</p>
          </div>
          <Badge
            className={cn(
              "px-2.5 py-1",
              live ? "border-red-500/40 text-red-300" : phase === "idle" ? "" : "border-accent-cyan/40 text-accent-cyan",
            )}
          >
            {live && <Radio className="h-3 w-3 animate-pulse" />}
            {PHASE_LABEL[phase]}
          </Badge>
        </header>

        <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-8">
          {keysMissing && (
            <div className="flex items-start gap-3 rounded-xl border border-amber-400/30 bg-amber-400/10 p-4 text-[13px] text-amber-100">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-300" />
              <div>
                <p className="font-medium">API 키가 필요합니다</p>
                <p className="mt-1 text-xs text-amber-100/80">{missingKeysMessage(health)}</p>
              </div>
            </div>
          )}

          <Card className="relative overflow-hidden p-6">
            <div className="flex items-center justify-between">
              <CardTitle>Waveform</CardTitle>
              <span className="font-mono text-3xl tabular-nums tracking-tight text-ink">{formatClock(elapsed)}</span>
            </div>
            <canvas ref={canvasRef} className="mt-4 h-28 w-full" />
            <div className="mt-5 flex items-center justify-between gap-4">
              <label className={cn("flex items-center gap-2 text-xs text-ink-muted", (live || busy) && "opacity-40")}>
                <input
                  type="checkbox"
                  className="accent-cyan-400"
                  checked={includeSystem}
                  disabled={live || busy}
                  onChange={(e) => setIncludeSystem(e.target.checked)}
                />
                <MonitorUp className="h-3.5 w-3.5" /> 탭/시스템 오디오 포함
              </label>

              {!live ? (
                <motion.button
                  whileHover={{ scale: 1.03 }}
                  whileTap={{ scale: 0.96 }}
                  onClick={start}
                  disabled={busy || keysMissing}
                  className="flex h-11 items-center gap-2 rounded-full bg-gradient-to-r from-accent-cyan to-accent-indigo px-6 text-sm font-semibold text-obsidian shadow-glow disabled:opacity-40"
                >
                  {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Mic className="h-4 w-4" />}
                  {phase === "connecting" ? "연결 중…" : "녹음 시작"}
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
            {phase === "stopping" && (
              <p className="mt-4 flex items-center gap-2 text-xs text-accent-cyan">
                <Loader2 className="h-3.5 w-3.5 animate-spin" /> 마지막 발화를 확정하는 중…
              </p>
            )}
            {phase === "analyzing" && (
              <p className="mt-4 flex items-center gap-2 text-xs text-accent-cyan">
                <Loader2 className="h-3.5 w-3.5 animate-spin" /> 요약, 결정 사항, 액션, 일정을 추출하는 중…
              </p>
            )}
            {error && <p className="mt-4 text-xs leading-relaxed text-red-300">{error}</p>}
          </Card>

          <Card className="flex min-h-[240px] flex-1 flex-col p-6">
            <div className="flex items-center justify-between">
              <CardTitle>실시간 녹취</CardTitle>
              <span className="text-[11px] text-ink-muted">{lines.length}개 발화 확정</span>
            </div>
            <ul className="mt-4 flex flex-1 flex-col gap-2.5 overflow-y-auto pr-1">
              {lines.length === 0 && !interim && (
                <li className="m-auto py-10 text-center text-xs text-ink-muted">
                  {live ? "말씀하시면 여기에 실시간으로 표시됩니다." : "녹음을 시작하면 녹취 결과가 여기에 나타납니다."}
                </li>
              )}
              {lines.map((line) => (
                <motion.li
                  key={line.id}
                  initial={{ opacity: 0, y: 6 }}
                  animate={{ opacity: 1, y: 0 }}
                  className="flex items-start gap-3"
                >
                  <span
                    className={cn(
                      "mt-0.5 shrink-0 rounded-full border px-2 py-0.5 text-[10px] font-medium",
                      SPEAKER_STYLE[Math.min(speakerIndex.get(line.speaker) ?? 2, 2)],
                    )}
                  >
                    {line.speaker}
                  </span>
                  <p className="rounded-lg border border-line bg-obsidian/60 px-3 py-2 text-sm leading-relaxed text-ink">
                    {highlight(line.text)}
                  </p>
                </motion.li>
              ))}
              {interim && (
                <li className="flex items-start gap-3 opacity-60">
                  <span className="mt-0.5 shrink-0 rounded-full border border-dashed border-line px-2 py-0.5 text-[10px] text-ink-muted">
                    {interim.speaker}
                  </span>
                  <p className="px-3 py-2 text-sm italic leading-relaxed text-ink-muted">{interim.text}</p>
                </li>
              )}
            </ul>
          </Card>
        </div>
      </section>

      <aside className="hidden w-[300px] shrink-0 flex-col border-l border-line bg-surface/40 p-6 xl:flex">
        <CardTitle>감지된 의도</CardTitle>
        <p className="mt-1 text-xs text-ink-muted">대화 중 나온 핵심 키워드와 최근 문맥</p>
        <ul className="mt-5 space-y-3">
          {intents.length === 0 && <li className="text-xs text-ink-muted">아직 감지된 의도가 없습니다.</li>}
          {intents.map(([word, info]) => (
            <li key={word} className="rounded-lg border border-line bg-obsidian/50 p-3">
              <div className="flex items-center justify-between">
                <span className="text-sm font-medium text-accent-cyan">{word}</span>
                <span className="text-[11px] text-ink-muted">×{info.count}</span>
              </div>
              <p className="mt-1 line-clamp-2 text-xs text-ink-muted">{info.last}</p>
            </li>
          ))}
        </ul>
        <p className="mt-auto pt-6 text-[11px] leading-relaxed text-ink-muted">
          종료하면 요약, 결정 사항, 캘린더 일정과 할 일이 Agent Hub에 제안됩니다.
        </p>
      </aside>
    </div>
  );
}
