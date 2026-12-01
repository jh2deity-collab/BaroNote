"use client";

import { motion } from "framer-motion";
import { AudioLines, BellRing, CheckCheck, CheckCircle2, FileAudio, Layers, Loader2, Mic, Search, Timer, Trash2, Upload, X } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { MobilePairing } from "@/components/MobilePairing";
import { PageHeader } from "@/components/PageHeader";
import { TranscriptPaste } from "@/components/TranscriptPaste";
import { Badge, Card } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { api } from "@/lib/api";
import { toast } from "@/lib/toast";
import type { SessionSummary } from "@/lib/types";
import { cn, formatClock, formatWhen } from "@/lib/utils";

const ACCEPT = ".wav,.mp3,.m4a,.webm";
const STATUS: Record<string, { label: string; tone: string }> = {
  recording: { label: "녹음 중", tone: "border-red-500/40 text-red-300" },
  transcribed: { label: "녹취 완료", tone: "border-amber-400/30 text-amber-200" },
  ready: { label: "분석 완료", tone: "border-emerald-400/30 text-emerald-300" },
  processing: { label: "처리 중", tone: "border-accent-cyan/40 text-accent-cyan" },
  awaiting_transcription: { label: "녹취 대기", tone: "border-amber-400/30 text-amber-200" },
  error: { label: "오류", tone: "border-red-500/40 text-red-300" },
};

type Filter = "all" | "active" | "ready" | "pending" | "error";
const FILTERS: { key: Filter; label: string }[] = [
  { key: "all", label: "전체" },
  { key: "active", label: "진행 중" },
  { key: "ready", label: "분석 완료" },
  { key: "pending", label: "승인 대기" },
  { key: "error", label: "오류" },
];
const ACTIVE_STATUSES = new Set(["recording", "transcribed", "processing", "awaiting_transcription"]);
const STATUS_STRIPE: Record<string, string> = {
  recording: "bg-red-400",
  transcribed: "bg-violet-400",
  ready: "bg-emerald-400",
  processing: "bg-sky-400",
  awaiting_transcription: "bg-amber-400",
  error: "bg-rose-400",
};

type Tone = "sky" | "emerald" | "amber" | "violet";
const TONES: Record<Tone, { bar: string; chip: string }> = {
  sky: { bar: "from-sky-400", chip: "bg-sky-400/15 text-sky-300 ring-sky-400/25" },
  emerald: { bar: "from-emerald-400", chip: "bg-emerald-400/15 text-emerald-300 ring-emerald-400/25" },
  amber: { bar: "from-amber-400", chip: "bg-amber-400/15 text-amber-300 ring-amber-400/25" },
  violet: { bar: "from-violet-400", chip: "bg-violet-400/15 text-violet-300 ring-violet-400/25" },
};

function errorMessage(e: unknown) {
  return e instanceof Error ? e.message : String(e);
}

function Stat({ label, value, hint, tone, icon: Icon }: { label: string; value: string; hint?: string; tone: Tone; icon: LucideIcon }) {
  const t = TONES[tone];
  return (
    <Card className="relative overflow-hidden p-4">
      <span className={cn("absolute inset-x-0 top-0 h-px bg-gradient-to-r to-transparent", t.bar)} />
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-[11px] font-medium uppercase tracking-wider text-ink-muted">{label}</p>
          <p className="mt-2 font-mono text-2xl tabular-nums text-ink">{value}</p>
          {hint && <p className="mt-1 text-[11px] text-ink-muted">{hint}</p>}
        </div>
        <span className={cn("grid h-9 w-9 shrink-0 place-items-center rounded-xl ring-1", t.chip)}>
          <Icon className="h-4 w-4" />
        </span>
      </div>
    </Card>
  );
}

export default function InboxPage() {
  const router = useRouter();
  const [sessions, setSessions] = useState<SessionSummary[] | null>(null);
  const [dragging, setDragging] = useState(false);
  const [progress, setProgress] = useState<string | null>(null);
  const [filter, setFilter] = useState<Filter>("all");
  const [query, setQuery] = useState("");
  const [toDelete, setToDelete] = useState<SessionSummary | null>(null);
  const [deleting, setDeleting] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  // Keeps the list live: phone recordings appear here automatically while the page is open.
  useEffect(() => {
    let cancelled = false;
    const load = (initial: boolean) => {
      if (document.visibilityState === "hidden") return;
      api
        .listSessions()
        .then((list) => {
          if (!cancelled) setSessions(list);
        })
        .catch((e) => {
          if (initial && !cancelled) {
            setSessions([]);
            toast.error(`세션 목록을 불러오지 못했습니다: ${errorMessage(e)}`);
          }
        });
    };
    load(true);
    const id = window.setInterval(() => load(false), 8000);
    return () => {
      cancelled = true;
      window.clearInterval(id);
    };
  }, []);

  const stats = useMemo(() => {
    const list = sessions ?? [];
    const ready = list.filter((s) => s.status === "ready").length;
    const pending = list.reduce((n, s) => n + s.pending_actions + s.pending_events, 0);
    const totalSec = list.reduce((n, s) => n + s.duration_seconds, 0);
    return { total: list.length, ready, pending, totalSec };
  }, [sessions]);

  const counts = useMemo(() => {
    const list = sessions ?? [];
    return {
      all: list.length,
      active: list.filter((s) => ACTIVE_STATUSES.has(s.status)).length,
      ready: list.filter((s) => s.status === "ready").length,
      pending: list.filter((s) => s.pending_actions + s.pending_events > 0).length,
      error: list.filter((s) => s.status === "error").length,
    } satisfies Record<Filter, number>;
  }, [sessions]);

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (sessions ?? []).filter((s) => {
      const passes =
        filter === "all" ||
        (filter === "active" && ACTIVE_STATUSES.has(s.status)) ||
        (filter === "ready" && s.status === "ready") ||
        (filter === "pending" && s.pending_actions + s.pending_events > 0) ||
        (filter === "error" && s.status === "error");
      if (!passes) return false;
      if (!q) return true;
      return s.title.toLowerCase().includes(q) || s.participants.some((p) => p.toLowerCase().includes(q));
    });
  }, [sessions, filter, query]);

  const ingest = async (file: File) => {
    try {
      const stem = file.name.replace(/\.[^.]+$/, "");
      setProgress("세션 생성 중");
      const session = await api.createSession(stem, "upload");
      setProgress("음성 녹취 및 화자 분리 중");
      await api.uploadAudio(session.id, file, file.name);
      setProgress("에이전트 분석 중");
      await api.analyze(session.id);
      toast.success("분석이 끝났습니다. 세션을 엽니다.");
      router.push(`/sessions/${session.id}`);
    } catch (e) {
      toast.error(errorMessage(e));
      setProgress(null);
    }
  };

  const onDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (file && !progress) void ingest(file);
  };

  const confirmDelete = async () => {
    if (!toDelete) return;
    setDeleting(true);
    try {
      await api.deleteSession(toDelete.id);
      setSessions((list) => (list ?? []).filter((s) => s.id !== toDelete.id));
      toast.success("녹음을 삭제했습니다.");
      setToDelete(null);
    } catch (e) {
      toast.error(`삭제하지 못했습니다: ${errorMessage(e)}`);
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      <PageHeader
        eyebrow="Workspace"
        title="받은 녹음"
        subtitle="통화와 회의 녹음을 올리면 녹취, 요약, 액션 추출이 자동으로 실행됩니다."
        actions={
          <div className="flex items-center gap-2">
            <MobilePairing />
            <Link
              href="/live"
              className="inline-flex h-9 items-center gap-2 rounded-lg bg-gradient-to-r from-accent-cyan to-accent-indigo px-4 text-sm font-medium text-obsidian shadow-[0_6px_18px_-8px_rgba(56,189,248,0.7)] transition hover:brightness-110"
            >
              <Mic className="h-4 w-4" /> 새 녹음
            </Link>
          </div>
        }
      />

      <div className="flex-1 space-y-7 overflow-y-auto px-8 py-7">
        <section className="grid grid-cols-2 gap-4 xl:grid-cols-4">
          {sessions === null ? (
            Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} className="h-[92px] rounded-xl" />)
          ) : (
            <>
              <Stat tone="sky" icon={Layers} label="전체 세션" value={String(stats.total)} hint="라이브 · 업로드 · 휴대폰" />
              <Stat tone="emerald" icon={CheckCircle2} label="분석 완료" value={String(stats.ready)} hint={stats.total ? `${Math.round((stats.ready / stats.total) * 100)}% 처리됨` : "—"} />
              <Stat tone="amber" icon={BellRing} label="승인 대기" value={String(stats.pending)} hint="액션 · 일정 제안" />
              <Stat tone="violet" icon={Timer} label="총 녹음 시간" value={formatClock(stats.totalSec)} hint="전체 세션 합계" />
            </>
          )}
        </section>

        <motion.div
          onDragOver={(e) => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={onDrop}
          onClick={() => !progress && inputRef.current?.click()}
          animate={{ borderColor: dragging ? "rgba(56,189,248,0.7)" : "#27272A" }}
          className={cn(
            "group relative flex cursor-pointer flex-col items-center justify-center gap-3 overflow-hidden rounded-2xl border border-dashed bg-surface/60 px-6 py-12 text-center transition",
            dragging && "bg-accent-cyan/5 shadow-glow",
            !progress && "hover:border-accent-cyan/40",
          )}
        >
          <div className="pointer-events-none absolute inset-x-0 -top-px h-px bg-gradient-to-r from-transparent via-accent-cyan/40 to-transparent opacity-0 transition group-hover:opacity-100" />
          <input
            ref={inputRef}
            type="file"
            accept={ACCEPT}
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) void ingest(file);
              e.target.value = "";
            }}
          />
          <div className="grid h-12 w-12 place-items-center rounded-2xl bg-white/[0.04] ring-1 ring-line">
            {progress ? <Loader2 className="h-5 w-5 animate-spin text-accent-cyan" /> : <Upload className="h-5 w-5 text-ink-muted transition group-hover:text-accent-cyan" />}
          </div>
          {progress ? (
            <div>
              <p className="text-sm text-accent-cyan">{progress}…</p>
              <p className="mt-1 text-xs text-ink-muted">파일 길이에 따라 1–2분 걸릴 수 있습니다.</p>
            </div>
          ) : (
            <>
              <p className="text-sm font-medium text-ink">녹음 파일을 끌어놓거나 클릭해서 선택</p>
              <p className="text-xs text-ink-muted">.wav · .mp3 · .m4a · .webm · 최대 200 MB</p>
            </>
          )}
        </motion.div>

        <section>
          <TranscriptPaste />
        </section>

        <section>
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap gap-1.5" role="tablist" aria-label="세션 필터">
              {FILTERS.map((f) => (
                <button
                  key={f.key}
                  role="tab"
                  aria-selected={filter === f.key}
                  onClick={() => setFilter(f.key)}
                  className={cn(
                    "flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs transition",
                    filter === f.key
                      ? "border-accent-cyan/50 bg-accent-cyan/10 text-ink"
                      : "border-line text-ink-muted hover:border-accent-cyan/30 hover:text-ink",
                  )}
                >
                  {f.label}
                  <span className="font-mono text-[10px] text-ink-muted">{counts[f.key]}</span>
                </button>
              ))}
            </div>
            <div className="flex h-9 w-64 items-center gap-2 rounded-lg border border-line bg-surface px-3 focus-within:border-accent-cyan/50">
              <Search className="h-3.5 w-3.5 text-ink-muted" />
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="제목 · 참여자 검색"
                className="flex-1 bg-transparent text-xs text-ink placeholder:text-ink-muted/60 focus:outline-none"
              />
              {query && (
                <button onClick={() => setQuery("")} className="text-ink-muted hover:text-ink" aria-label="검색 지우기">
                  <X className="h-3 w-3" />
                </button>
              )}
            </div>
          </div>

          {sessions === null && (
            <div className="grid gap-3 lg:grid-cols-2">
              {Array.from({ length: 4 }).map((_, i) => (
                <Skeleton key={i} className="h-[112px] rounded-xl" />
              ))}
            </div>
          )}

          {sessions?.length === 0 && (
            <Card className="flex flex-col items-center gap-3 p-10 text-center">
              <AudioLines className="h-6 w-6 text-ink-muted" />
              <p className="text-sm text-ink">아직 세션이 없습니다</p>
              <p className="text-xs text-ink-muted">위에 녹음 파일을 올리거나 라이브 세션을 시작해 보세요.</p>
            </Card>
          )}

          {sessions && sessions.length > 0 && visible.length === 0 && (
            <Card className="p-8 text-center">
              <p className="text-sm text-ink">조건에 맞는 녹음이 없습니다</p>
              <button
                onClick={() => {
                  setFilter("all");
                  setQuery("");
                }}
                className="mt-2 text-xs text-accent-cyan hover:underline"
              >
                필터 초기화
              </button>
            </Card>
          )}

          <ul className="grid gap-3 lg:grid-cols-2">
            {visible.map((s, i) => {
              const status = STATUS[s.status] ?? { label: s.status, tone: "" };
              const pending = s.pending_actions + s.pending_events;
              return (
                <motion.li key={s.id} layout initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: i * 0.02 }}>
                  <div className="group relative">
                    <Link href={`/sessions/${s.id}`} className="block">
                      <Card className="relative overflow-hidden p-4 transition duration-200 hover:-translate-y-px hover:border-accent-cyan/40 hover:shadow-glow">
                        <span className={cn("absolute inset-y-0 left-0 w-[3px]", STATUS_STRIPE[s.status] ?? "bg-line")} />
                        <div className="flex items-start justify-between gap-3">
                          <div className="flex min-w-0 items-start gap-3">
                            <div className="mt-0.5 grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-white/[0.04] ring-1 ring-line">
                              <FileAudio className="h-4 w-4 text-accent-indigo" />
                            </div>
                            <div className="min-w-0">
                              <p className="truncate pr-16 text-sm font-medium text-ink transition group-hover:text-accent-cyan">{s.title}</p>
                              <p className="mt-1 line-clamp-2 text-xs leading-relaxed text-ink-muted">{s.headline ?? "분석 전입니다"}</p>
                            </div>
                          </div>
                          <Badge className={status.tone}>{status.label}</Badge>
                        </div>
                        <div className="mt-3.5 flex flex-wrap items-center gap-2 text-[11px] text-ink-muted">
                          <span>{formatWhen(s.created_at)}</span>
                          {s.source === "mobile" && <Badge className="border-accent-cyan/30 text-accent-cyan">휴대폰</Badge>}
                          <span className="text-ink-muted/40">·</span>
                          <span>발화 {s.segment_count}</span>
                          {s.participants.map((p) => (
                            <Badge key={p} className="border-accent-indigo/30 text-accent-indigo">
                              {p}
                            </Badge>
                          ))}
                          {pending > 0 && (
                            <span className="ml-auto flex items-center gap-1 text-amber-200">
                              <CheckCheck className="h-3.5 w-3.5" /> 승인 대기 {pending}
                            </span>
                          )}
                        </div>
                      </Card>
                    </Link>
                    <button
                      onClick={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        setToDelete(s);
                      }}
                      aria-label={`${s.title} 삭제`}
                      title="삭제"
                      className="absolute right-3 top-3 grid h-7 w-7 place-items-center rounded-lg border border-line bg-obsidian/80 text-ink-muted opacity-0 transition hover:border-red-500/40 hover:text-red-300 group-hover:opacity-100 focus-visible:opacity-100"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </motion.li>
              );
            })}
          </ul>
        </section>
      </div>

      <ConfirmDialog
        open={toDelete !== null}
        title="이 녹음을 삭제할까요?"
        description={toDelete ? `"${toDelete.title}"의 녹취, 요약, 제안된 액션과 일정이 함께 삭제됩니다. 되돌릴 수 없습니다.` : undefined}
        confirmLabel="삭제"
        danger
        busy={deleting}
        onConfirm={confirmDelete}
        onClose={() => !deleting && setToDelete(null)}
      />
    </div>
  );
}
