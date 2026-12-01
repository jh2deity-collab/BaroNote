"use client";

import { AnimatePresence, motion } from "framer-motion";
import { AlertTriangle, Check, ChevronDown, Copy, Download, MessageSquareText, Monitor, Radio, RotateCw, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { type SpeechStatus } from "@/lib/call-recorder";
import { formatRecorded } from "@/lib/phone-format";
import { type TranscriptLine, type TranscriptSession } from "@/lib/transcript-store";
import { cn } from "@/lib/utils";

const mmss = (sec: number) => {
  const total = Math.max(0, Math.floor(sec));
  return `${String(Math.floor(total / 60)).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;
};

/** Full-screen transcript: live lines while recording, and the transcripts of earlier recordings. */
const STATUS_LABEL: Record<SpeechStatus["state"], string> = {
  listening: "듣는 중",
  hearing: "인식 중",
  error: "오류",
  stopped: "대기",
};

export function TranscriptScreen({
  open,
  onClose,
  live,
  sessions,
  onRetry,
  engine,
  desktop,
}: {
  open: boolean;
  onClose: () => void;
  live: { active: boolean; lines: TranscriptLine[]; interim: string; status: SpeechStatus };
  sessions: TranscriptSession[];
  /** Shown when recognition failed: restarts it. */
  onRetry?: () => void;
  /** The on-device Korean engine: install it once, then recording and transcription work offline. */
  engine: { installed: boolean; progress: number | null; error: string | null; onInstall: () => void };
  /** The desktop BaroNote transcribes uploaded recordings with Deepgram (same Wi-Fi). */
  desktop: { connected: boolean; name: string; pending: number; onConnect: () => void; onDisconnect: () => void };
}) {
  const [expanded, setExpanded] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const liveRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  // Keep the newest live line in view.
  useEffect(() => {
    liveRef.current?.scrollTo({ top: liveRef.current.scrollHeight, behavior: "smooth" });
  }, [live.lines.length, live.interim]);

  const copy = async (session: TranscriptSession) => {
    const text = session.lines.map((l) => `[${mmss(l.at)}] ${l.text}`).join("\n");
    try {
      await navigator.clipboard.writeText(text);
      setCopied(String(session.startedAt));
      window.setTimeout(() => setCopied(null), 1600);
    } catch {
      /* clipboard not available */
    }
  };

  return (
    <AnimatePresence>
      {open && (
        <motion.section
          key="transcript"
          role="dialog"
          aria-modal="true"
          aria-label="녹취"
          initial={{ opacity: 0, y: 24 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: 24 }}
          transition={{ type: "spring", damping: 30, stiffness: 300 }}
          className="fixed inset-0 z-[55] mx-auto flex max-w-md flex-col bg-obsidian bg-[radial-gradient(110%_40%_at_50%_-10%,rgba(139,92,246,0.25),transparent_60%)] px-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] pt-[max(1.25rem,env(safe-area-inset-top))] text-ink"
        >
          <header className="flex items-center justify-between">
            <div className="flex items-center gap-3">
              <div className="grid h-9 w-9 place-items-center rounded-xl bg-gradient-to-br from-amber-300 to-rose-400">
                <MessageSquareText className="h-4 w-4 text-obsidian" />
              </div>
              <div>
                <p className="text-[15px] font-semibold tracking-tight">녹취</p>
                <p className="text-[11px] text-ink-muted">실시간 받아 적기와 지난 기록</p>
              </div>
            </div>
            <button
              onClick={onClose}
              aria-label="녹취 닫기"
              className="grid h-9 w-9 place-items-center rounded-full border border-line text-ink-muted transition hover:text-ink"
            >
              <X className="h-4 w-4" />
            </button>
          </header>

          {/* Engine */}
          <section className="mt-6 rounded-3xl border border-white/[0.07] bg-surface/70 p-4">
            {engine.installed ? (
              <div className="flex items-center gap-3">
                <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-emerald-400/15 text-emerald-300">
                  <Check className="h-4 w-4" />
                </span>
                <div className="min-w-0">
                  <p className="text-sm text-ink">기기 안에서 받아쓰기 준비됨</p>
                  <p className="text-[11px] text-ink-muted">인터넷 없이 녹음과 녹취가 됩니다</p>
                </div>
              </div>
            ) : (
              <div className="space-y-3">
                <div className="flex items-center gap-3">
                  <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-gradient-to-br from-amber-300 to-rose-400 text-obsidian">
                    <Download className="h-4 w-4" />
                  </span>
                  <div className="min-w-0">
                    <p className="text-sm text-ink">받아쓰기 엔진 설치</p>
                    <p className="text-[11px] text-ink-muted">한국어 음성 모델 약 87MB · 최초 1회, 와이파이 권장</p>
                  </div>
                </div>
                {engine.progress !== null ? (
                  <div>
                    <div className="h-1.5 overflow-hidden rounded-full bg-white/[0.06]">
                      <div className="h-full rounded-full bg-gradient-to-r from-amber-300 to-rose-400 transition-[width] duration-300" style={{ width: `${engine.progress}%` }} />
                    </div>
                    <p className="mt-1.5 text-right text-[11px] text-ink-muted">{engine.progress}%</p>
                  </div>
                ) : (
                  <button
                    onClick={engine.onInstall}
                    className="flex h-10 w-full items-center justify-center gap-2 rounded-2xl bg-gradient-to-r from-amber-300 to-rose-400 text-sm font-semibold text-obsidian transition active:scale-[0.99]"
                  >
                    <Download className="h-4 w-4" /> 설치하기
                  </button>
                )}
                {engine.error && <p className="text-[11px] leading-relaxed text-red-200">{engine.error}</p>}
              </div>
            )}
          </section>

          {/* Desktop */}
          <section className="mt-3 rounded-3xl border border-white/[0.07] bg-surface/70 p-4">
            {desktop.connected ? (
              <div className="flex items-center gap-3">
                <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-sky-400/15 text-sky-300">
                  <Monitor className="h-4 w-4" />
                </span>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm text-ink">데스크톱 받아쓰기 · {desktop.name}</p>
                  <p className="text-[11px] text-ink-muted">
                    {desktop.pending > 0 ? `처리 중 ${desktop.pending}건 · 완료되면 자동으로 올라옵니다` : "녹음이 자동으로 올라가 더 정확하게 받아씁니다"}
                  </p>
                </div>
                <button onClick={desktop.onDisconnect} className="h-8 shrink-0 rounded-full border border-line px-3 text-[11px] text-ink-muted hover:text-ink">
                  연결 해제
                </button>
              </div>
            ) : (
              <button onClick={desktop.onConnect} className="flex w-full items-center gap-3 text-left">
                <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-white/[0.06] text-ink-muted">
                  <Monitor className="h-4 w-4" />
                </span>
                <div className="min-w-0 flex-1">
                  <p className="text-sm text-ink">데스크톱에 연결</p>
                  <p className="text-[11px] text-ink-muted">같은 Wi-Fi의 BaroNote에서 더 정확하게 받아씁니다</p>
                </div>
                <ChevronDown className="h-4 w-4 -rotate-90 text-ink-muted" />
              </button>
            )}
          </section>

          {/* Live */}
          <section className="mt-6 flex min-h-0 flex-col rounded-3xl border border-white/[0.07] bg-surface/70 p-5">
            <div className="flex items-center justify-between">
              <p className="text-[11px] uppercase tracking-[0.18em] text-ink-muted">실시간</p>
              <span
                className={cn(
                  "flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px]",
                  live.status.state === "error"
                    ? "bg-amber-400/15 text-amber-200"
                    : live.active
                      ? "bg-rose-500/15 text-rose-200"
                      : "bg-white/[0.05] text-ink-muted",
                )}
              >
                <Radio className={cn("h-3 w-3", live.active && live.status.state !== "error" && "animate-pulse")} />
                {live.active ? STATUS_LABEL[live.status.state] : "대기"}
              </span>
            </div>

            {live.active && live.status.state === "error" && (
              <div className="mt-3 flex items-start gap-3 rounded-2xl border border-amber-400/25 bg-amber-400/10 p-3">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-200" />
                <div className="min-w-0 flex-1">
                  <p className="text-xs leading-relaxed text-amber-100">{live.status.message}</p>
                  {onRetry && (
                    <button
                      onClick={onRetry}
                      className="mt-2 flex h-8 items-center gap-1.5 rounded-full border border-amber-300/30 px-3 text-[11px] text-amber-100 transition active:scale-95"
                    >
                      <RotateCw className="h-3 w-3" /> 다시 듣기
                    </button>
                  )}
                </div>
              </div>
            )}

            <div ref={liveRef} className="mt-4 max-h-[38dvh] min-h-[120px] space-y-3 overflow-y-auto pr-1">
              {live.lines.length === 0 && !live.interim ? (
                <p className="py-8 text-center text-sm text-ink-muted">
                  {!live.active
                    ? "녹음을 시작하면 실시간으로 받아 적습니다."
                    : live.status.state === "error"
                      ? "받아 적지 못한 상태입니다. 위의 이유를 확인하세요."
                      : "말씀하시면 여기에 실시간으로 나타납니다."}
                </p>
              ) : (
                <>
                  {live.lines.map((line, i) => (
                    <motion.div
                      key={`${line.at}-${i}`}
                      initial={{ opacity: 0, y: 6 }}
                      animate={{ opacity: 1, y: 0 }}
                      className="flex gap-3"
                    >
                      <span className="mt-0.5 shrink-0 font-mono text-[11px] tabular-nums text-ink-muted/80">{mmss(line.at)}</span>
                      <p className="text-sm leading-relaxed text-ink">{line.text}</p>
                    </motion.div>
                  ))}
                  {live.interim && (
                    <div className="flex gap-3">
                      <span className="mt-0.5 shrink-0 font-mono text-[11px] text-rose-300/80">●</span>
                      <p className="text-sm italic leading-relaxed text-ink-muted">{live.interim}</p>
                    </div>
                  )}
                </>
              )}
            </div>
          </section>

          {/* Earlier transcripts */}
          <section className="mt-6 flex min-h-0 flex-1 flex-col">
            <p className="mb-3 px-1 text-[11px] uppercase tracking-[0.18em] text-ink-muted">지난 녹취 {sessions.length > 0 && `· ${sessions.length}`}</p>
            {sessions.length === 0 ? (
              <div className="rounded-3xl border border-dashed border-white/10 py-8 text-center text-xs text-ink-muted">
                아직 저장된 녹취가 없습니다
              </div>
            ) : (
              <ul className="min-h-0 flex-1 space-y-2 overflow-y-auto pb-2">
                {sessions.map((s) => {
                  const id = String(s.startedAt);
                  const open = expanded === id;
                  const last = s.lines.at(-1)?.at ?? 0;
                  return (
                    <li key={id} className="overflow-hidden rounded-2xl border border-white/[0.06] bg-surface/60">
                      <button
                        onClick={() => setExpanded(open ? null : id)}
                        className="flex w-full items-center gap-3 px-4 py-3.5 text-left"
                        aria-expanded={open}
                      >
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-sm text-ink">{s.title}</p>
                          <p className="mt-0.5 text-[11px] text-ink-muted">
                            {formatRecorded(new Date(s.startedAt).toISOString())} · {s.lines.length}줄 · {mmss(last)}
                          </p>
                        </div>
                        <ChevronDown className={cn("h-4 w-4 shrink-0 text-ink-muted transition-transform", open && "rotate-180")} />
                      </button>
                      <AnimatePresence initial={false}>
                        {open && (
                          <motion.div
                            initial={{ height: 0, opacity: 0 }}
                            animate={{ height: "auto", opacity: 1 }}
                            exit={{ height: 0, opacity: 0 }}
                            className="overflow-hidden"
                          >
                            <div className="space-y-3 border-t border-white/[0.06] px-4 py-4">
                              {s.lines.map((line, i) => (
                                <div key={i} className="flex gap-3">
                                  <span className="mt-0.5 shrink-0 font-mono text-[11px] tabular-nums text-ink-muted/80">{mmss(line.at)}</span>
                                  <p className="text-sm leading-relaxed text-ink">{line.text}</p>
                                </div>
                              ))}
                              <button
                                onClick={() => void copy(s)}
                                className="mt-1 flex h-9 items-center gap-2 rounded-full border border-line px-4 text-xs text-ink-muted transition hover:text-ink"
                              >
                                <Copy className="h-3.5 w-3.5" /> {copied === id ? "복사했습니다" : "전체 복사"}
                              </button>
                            </div>
                          </motion.div>
                        )}
                      </AnimatePresence>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        </motion.section>
      )}
    </AnimatePresence>
  );
}
