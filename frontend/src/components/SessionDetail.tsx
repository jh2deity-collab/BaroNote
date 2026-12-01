"use client";

import { AnimatePresence, motion } from "framer-motion";
import { AudioLines, Check, Copy, Download, Loader2, Pencil, RefreshCw, Search, Sparkles, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { api } from "@/lib/api";
import { buildMarkdown, downloadText } from "@/lib/export";
import { toast } from "@/lib/toast";
import type { Contact, SessionDetail as Detail } from "@/lib/types";
import { cn, formatClock, formatWhen } from "@/lib/utils";
import { Badge, Card, CardTitle } from "./ui/card";
import { Button } from "./ui/button";

type Tab = "summary" | "decisions" | "transcript";
const TABS: { key: Tab; label: string }[] = [
  { key: "summary", label: "핵심 요약" },
  { key: "decisions", label: "결정 사항" },
  { key: "transcript", label: "전체 녹취" },
];
const SOURCE_LABEL: Record<string, string> = { live: "실시간 녹음", upload: "파일 업로드", paste: "녹취 붙여넣기" };
const TALK_COLORS = ["bg-accent-cyan", "bg-accent-indigo", "bg-emerald-400", "bg-amber-300"];

function errorMessage(e: unknown) {
  return e instanceof Error ? e.message : String(e);
}

function escapeRegExp(s: string) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function Highlight({ text, query }: { text: string; query: string }) {
  if (!query.trim()) return <>{text}</>;
  const parts = text.split(new RegExp(`(${escapeRegExp(query.trim())})`, "gi"));
  return (
    <>
      {parts.map((part, i) =>
        i % 2 === 1 ? (
          <mark key={i} className="rounded bg-accent-cyan/20 px-0.5 text-accent-cyan">
            {part}
          </mark>
        ) : (
          <span key={i}>{part}</span>
        ),
      )}
    </>
  );
}

function TitleEditor({ session, onSaved }: { session: Detail; onSaved: (d: Detail) => void }) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(session.title);
  const [saving, setSaving] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => setDraft(session.title), [session.title]);
  useEffect(() => {
    if (editing) inputRef.current?.select();
  }, [editing]);

  const save = async () => {
    const next = draft.trim();
    if (!next || next === session.title) {
      setEditing(false);
      setDraft(session.title);
      return;
    }
    setSaving(true);
    try {
      onSaved(await api.updateSession(session.id, { title: next }));
      setEditing(false);
    } catch (e) {
      toast.error(`제목을 저장하지 못했습니다: ${errorMessage(e)}`);
    } finally {
      setSaving(false);
    }
  };

  if (!editing) {
    return (
      <button
        onClick={() => setEditing(true)}
        className="group flex max-w-full items-center gap-2.5 text-left"
        title="클릭해서 제목 수정"
      >
        <h2 className="truncate text-[26px] font-semibold tracking-tight text-ink">{session.title}</h2>
        <Pencil className="h-4 w-4 shrink-0 text-ink-muted/0 transition group-hover:text-ink-muted" />
      </button>
    );
  }
  return (
    <div className="flex items-center gap-2">
      <input
        ref={inputRef}
        value={draft}
        disabled={saving}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") void save();
          if (e.key === "Escape") {
            setEditing(false);
            setDraft(session.title);
          }
        }}
        onBlur={() => void save()}
        maxLength={200}
        className="h-11 w-full max-w-xl rounded-lg border border-accent-cyan/50 bg-surface px-3 text-[22px] font-semibold tracking-tight text-ink focus:outline-none focus:ring-2 focus:ring-accent-cyan/30"
      />
      {saving && <Loader2 className="h-4 w-4 animate-spin text-accent-cyan" />}
    </div>
  );
}

interface Props {
  session: Detail;
  contacts: Contact[];
  onChange: (next: Detail) => void;
}

export function SessionDetail({ session, contacts, onChange }: Props) {
  const [tab, setTab] = useState<Tab>("summary");
  const [busy, setBusy] = useState(false);
  const [query, setQuery] = useState("");

  const speakerLabels = useMemo(() => [...new Set(session.segments.map((s) => s.speaker_label))], [session.segments]);
  // Choices: "나", every contact, and any name already present in this transcript (so it never shows as unassigned).
  const nameOptions = useMemo(() => {
    const names = ["나", ...contacts.map((c) => c.name), ...session.segments.map((s) => s.speaker_name ?? "")];
    return [...new Set(names.filter(Boolean))];
  }, [contacts, session.segments]);
  const currentName = (label: string) => session.segments.find((s) => s.speaker_label === label)?.speaker_name ?? "";

  const talk = useMemo(() => {
    const totals = new Map<string, number>();
    for (const s of session.segments) {
      const key = s.speaker_name ?? s.speaker_label;
      totals.set(key, (totals.get(key) ?? 0) + Math.max(0, s.end_sec - s.start_sec));
    }
    const sum = [...totals.values()].reduce((a, b) => a + b, 0) || 1;
    return [...totals.entries()].map(([name, sec]) => ({ name, sec, pct: (sec / sum) * 100 }));
  }, [session.segments]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return session.segments;
    return session.segments.filter((s) => s.text.toLowerCase().includes(q));
  }, [session.segments, query]);

  const run = async (fn: () => Promise<Detail>, success?: string) => {
    setBusy(true);
    try {
      onChange(await fn());
      if (success) toast.success(success);
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const copySummary = async () => {
    try {
      await navigator.clipboard.writeText(buildMarkdown(session));
      toast.success("Markdown으로 클립보드에 복사했습니다.");
    } catch {
      toast.error("클립보드에 복사하지 못했습니다.");
    }
  };

  const exportMarkdown = () => {
    const safe = session.title.replace(/[\\/:*?"<>|]/g, "_");
    downloadText(`${safe}.md`, buildMarkdown(session));
  };

  const summary = session.summary;

  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-6 px-8 py-8">
      <header className="space-y-4">
        <div className="flex flex-wrap items-center gap-2 text-xs text-ink-muted">
          <Badge>{SOURCE_LABEL[session.source] ?? session.source}</Badge>
          <span>{formatWhen(session.created_at)}</span>
          <span className="text-ink-muted/40">·</span>
          <span className="font-mono">{formatClock(session.duration_seconds)}</span>
          {session.participants.map((p) => (
            <Badge key={p} className="border-accent-indigo/30 text-accent-indigo">
              {p}
            </Badge>
          ))}
        </div>

        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0 flex-1">
            <TitleEditor session={session} onSaved={onChange} />
            {session.tags.length > 0 && (
              <div className="mt-3 flex flex-wrap gap-1.5">
                {session.tags.map((t) => (
                  <span key={t} className="rounded-full bg-white/[0.05] px-2.5 py-0.5 text-[11px] text-ink-muted">
                    #{t}
                  </span>
                ))}
              </div>
            )}
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            <Button variant="ghost" size="sm" onClick={copySummary} disabled={!summary} title="요약을 Markdown으로 복사">
              <Copy className="h-3.5 w-3.5" /> 복사
            </Button>
            <Button variant="ghost" size="sm" onClick={exportMarkdown} disabled={!summary} title="Markdown 파일로 내보내기">
              <Download className="h-3.5 w-3.5" /> 내보내기
            </Button>
            {summary && (
              <Button
                variant="outline"
                size="sm"
                disabled={busy}
                onClick={() => run(() => api.analyze(session.id), "분석을 다시 실행했습니다.")}
              >
                {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />}
                재분석
              </Button>
            )}
          </div>
        </div>

        {talk.length > 1 && (
          <div>
            <div className="flex h-1.5 overflow-hidden rounded-full bg-white/[0.05]">
              {talk.map((t, i) => (
                <motion.div
                  key={t.name}
                  initial={{ width: 0 }}
                  animate={{ width: `${t.pct}%` }}
                  transition={{ duration: 0.6, delay: i * 0.05 }}
                  className={cn("h-full", TALK_COLORS[i % TALK_COLORS.length])}
                  title={`${t.name} ${t.pct.toFixed(0)}%`}
                />
              ))}
            </div>
            <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-ink-muted">
              {talk.map((t, i) => (
                <span key={t.name} className="flex items-center gap-1.5">
                  <span className={cn("h-1.5 w-1.5 rounded-full", TALK_COLORS[i % TALK_COLORS.length])} />
                  {t.name} <span className="font-mono text-ink/80">{t.pct.toFixed(0)}%</span>
                </span>
              ))}
            </div>
          </div>
        )}
      </header>

      {session.status === "processing" && (
        <Card className="flex items-center gap-4 p-6">
          <Loader2 className="h-5 w-5 shrink-0 animate-spin text-accent-cyan" />
          <div>
            <p className="text-sm font-medium text-ink">휴대폰 녹음을 처리하고 있습니다</p>
            <p className="mt-1 text-xs text-ink-muted">녹취와 분석이 끝나면 이 화면이 자동으로 갱신됩니다.</p>
          </div>
        </Card>
      )}

      {session.status === "awaiting_transcription" && (
        <Card className="flex flex-col items-start gap-4 p-7">
          <div>
            <p className="text-sm font-medium text-ink">녹음은 저장되었습니다. 음성 녹취가 아직 없습니다</p>
            <p className="mt-1 text-xs leading-relaxed text-ink-muted">
              화자 분리 녹취는 Deepgram 키가 필요합니다. backend/.env에 키를 추가하고 API를 재시작한 뒤 아래 버튼을 누르세요.
            </p>
          </div>
          <Button
            variant="primary"
            size="md"
            disabled={busy}
            onClick={() => run(async () => {
              await api.transcribeLater(session.id);
              return api.getSession(session.id);
            }, "음성 녹취를 시작했습니다.")}
          >
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <AudioLines className="h-4 w-4" />}
            지금 음성 녹취
          </Button>
        </Card>
      )}

      {!summary && session.status !== "awaiting_transcription" && session.status !== "processing" && (
        <Card className="flex flex-col items-start gap-4 p-7">
          <div className="grid h-10 w-10 place-items-center rounded-xl bg-gradient-to-br from-accent-cyan/20 to-accent-indigo/20 ring-1 ring-line">
            <AudioLines className="h-5 w-5 text-accent-cyan" />
          </div>
          <div>
            <p className="text-sm font-medium text-ink">아직 분석되지 않은 세션입니다</p>
            <p className="mt-1 text-xs text-ink-muted">요약, 결정 사항, 액션, 일정을 한 번에 추출합니다.</p>
          </div>
          <Button
            variant="primary"
            size="md"
            disabled={busy || session.segments.length === 0}
            onClick={() => run(() => api.analyze(session.id), "분석이 완료되었습니다.")}
          >
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
            에이전트 분석 실행
          </Button>
          {session.segments.length === 0 && (
            <p className="text-xs text-ink-muted">녹취 내용이 없습니다. 녹음하거나 파일을 업로드하세요.</p>
          )}
        </Card>
      )}

      {session.segments.length > 0 && speakerLabels.length > 0 && (
        <Card className="p-4">
          <CardTitle>화자 매핑</CardTitle>
          <div className="mt-3 flex flex-wrap gap-4">
            {speakerLabels.map((label) => (
              <label key={label} className="flex items-center gap-2 text-xs text-ink-muted">
                <span className={cn("rounded-md border px-1.5 py-0.5 font-mono text-[11px]", speakerClass(label))}>{label}</span>
                <select
                  className="h-8 rounded-md border border-line bg-obsidian px-2 text-xs text-ink transition focus:border-accent-cyan/60 focus:outline-none"
                  value={currentName(label)}
                  disabled={busy}
                  onChange={(e) =>
                    run(() => api.mapSpeakers(session.id, { [label]: e.target.value }), "화자 이름을 저장했습니다.")
                  }
                >
                  <option value="">미지정</option>
                  {nameOptions.map((name) => (
                    <option key={name} value={name}>
                      {name}
                    </option>
                  ))}
                </select>
              </label>
            ))}
          </div>
        </Card>
      )}

      {summary && (
        <>
          <div className="flex items-center justify-between">
            <div className="relative inline-flex rounded-lg border border-line bg-surface p-0.5">
              {TABS.map((t) => (
                <button
                  key={t.key}
                  onClick={() => setTab(t.key)}
                  className={cn(
                    "relative rounded-md px-3.5 py-1.5 text-xs transition-colors",
                    tab === t.key ? "text-ink" : "text-ink-muted hover:text-ink",
                  )}
                >
                  {tab === t.key && (
                    <motion.span
                      layoutId="session-tab"
                      className="absolute inset-0 rounded-md bg-white/[0.08]"
                      transition={{ type: "spring", stiffness: 500, damping: 40 }}
                    />
                  )}
                  <span className="relative">{t.label}</span>
                </button>
              ))}
            </div>
            <span className="text-[11px] text-ink-muted" title="분석 엔진">
              분석 · {summary.engine}
            </span>
          </div>

          <AnimatePresence mode="wait">
            <motion.div
              key={tab}
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -4 }}
              transition={{ duration: 0.18 }}
            >
              {tab === "summary" && (
                <Card className="relative overflow-hidden p-7">
                  <div className="pointer-events-none absolute -right-24 -top-24 h-64 w-64 rounded-full bg-accent-cyan/10 blur-3xl" />
                  <CardTitle>Executive Summary</CardTitle>
                  <ol className="mt-5 space-y-5">
                    {summary.three_line_summary.map((line, i) => (
                      <li key={i} className="flex gap-4">
                        <span
                          className={cn(
                            "grid h-6 w-6 shrink-0 place-items-center rounded-md font-mono text-xs",
                            i === 0
                              ? "bg-gradient-to-br from-accent-cyan to-accent-indigo text-obsidian"
                              : "border border-line text-ink-muted",
                          )}
                        >
                          {i + 1}
                        </span>
                        <p className={cn("leading-relaxed", i === 0 ? "text-[17px] font-medium text-ink" : "text-sm text-ink/90")}>
                          {line}
                        </p>
                      </li>
                    ))}
                  </ol>
                </Card>
              )}

              {tab === "decisions" && (
                <Card className="p-7">
                  <CardTitle>Key Decisions</CardTitle>
                  {summary.decisions.length === 0 ? (
                    <p className="mt-5 text-sm text-ink-muted">확정된 결정 사항이 감지되지 않았습니다.</p>
                  ) : (
                    <ul className="mt-5 space-y-3">
                      {summary.decisions.map((d, i) => (
                        <li key={i} className="flex gap-3 rounded-lg border border-line bg-obsidian/50 p-3.5 text-sm leading-relaxed">
                          <Check className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />
                          {d}
                        </li>
                      ))}
                    </ul>
                  )}
                </Card>
              )}

              {tab === "transcript" && (
                <Card className="p-7">
                  <div className="flex items-center justify-between gap-4">
                    <CardTitle>Diarized Transcript</CardTitle>
                    <div className="flex h-8 w-64 items-center gap-2 rounded-lg border border-line bg-obsidian/60 px-2.5 focus-within:border-accent-cyan/50">
                      <Search className="h-3.5 w-3.5 text-ink-muted" />
                      <input
                        value={query}
                        onChange={(e) => setQuery(e.target.value)}
                        placeholder="녹취문 검색"
                        className="flex-1 bg-transparent text-xs text-ink placeholder:text-ink-muted/60 focus:outline-none"
                      />
                      {query && (
                        <button onClick={() => setQuery("")} className="text-ink-muted hover:text-ink" aria-label="검색 지우기">
                          <X className="h-3 w-3" />
                        </button>
                      )}
                    </div>
                  </div>
                  {query && (
                    <p className="mt-3 text-[11px] text-ink-muted">
                      {filtered.length}개 발화 일치
                    </p>
                  )}
                  <ul className="mt-5 space-y-5">
                    {filtered.map((seg) => (
                      <li key={seg.id} className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5">
                        <span className="pt-0.5 font-mono text-[11px] text-ink-muted">{formatClock(seg.start_sec)}</span>
                        <div>
                          <span className={cn("rounded-md border px-1.5 py-0.5 text-[11px]", speakerClass(seg.speaker_label))}>
                            {seg.speaker_name ?? seg.speaker_label}
                          </span>
                        </div>
                        <p className="col-start-2 text-sm leading-relaxed text-ink/90">
                          <Highlight text={seg.text} query={query} />
                        </p>
                      </li>
                    ))}
                    {filtered.length === 0 && <li className="text-xs text-ink-muted">일치하는 발화가 없습니다.</li>}
                  </ul>
                </Card>
              )}
            </motion.div>
          </AnimatePresence>
        </>
      )}
      {busy && !summary && <span className="sr-only">처리 중</span>}
    </div>
  );
}

function speakerClass(label: string): string {
  return label.endsWith("A")
    ? "border-accent-cyan/40 text-accent-cyan"
    : "border-accent-indigo/40 text-accent-indigo";
}
