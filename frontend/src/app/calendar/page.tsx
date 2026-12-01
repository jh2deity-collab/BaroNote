"use client";

import { AnimatePresence, motion } from "framer-motion";
import { CalendarDays, Check, ChevronLeft, ChevronRight, Clock, Download, MapPin } from "lucide-react";
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { PageHeader } from "@/components/PageHeader";
import { Badge, Card } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { api } from "@/lib/api";
import { toast } from "@/lib/toast";
import type { AgendaEvent, AgendaTask } from "@/lib/types";
import { cn, parseApiDate } from "@/lib/utils";

/* ------------------------------------------------------------------ */
/* Date helpers (all local time; API timestamps are parsed as UTC)     */
/* ------------------------------------------------------------------ */
const WEEKDAYS = ["월", "화", "수", "목", "금", "토", "일"];
const dayKey = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
const addDays = (d: Date, n: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
const mondayOf = (d: Date) => addDays(startOfDay(d), -((d.getDay() + 6) % 7));
const timeOf = (iso: string) => parseApiDate(iso).toLocaleTimeString("ko-KR", { hour: "2-digit", minute: "2-digit", hour12: false });
const dayLabel = (d: Date) => `${d.getMonth() + 1}월 ${d.getDate()}일 (${WEEKDAYS[(d.getDay() + 6) % 7]})`;
const dateOfIso = (iso: string) => {
  const d = parseApiDate(iso);
  return startOfDay(d);
};

const PRIORITY: Record<string, { label: string; tone: string }> = {
  high: { label: "긴급", tone: "border-red-500/40 bg-red-500/10 text-red-300" },
  medium: { label: "보통", tone: "border-amber-400/30 bg-amber-400/10 text-amber-200" },
  low: { label: "낮음", tone: "border-line text-ink-muted" },
};

type Bucket = "overdue" | "today" | "week" | "later" | "nodate" | "done";
const BUCKETS: { key: Bucket; label: string; tone: string }[] = [
  { key: "overdue", label: "기한 지남", tone: "text-red-300" },
  { key: "today", label: "오늘", tone: "text-accent-cyan" },
  { key: "week", label: "이번 주", tone: "text-accent-indigo" },
  { key: "later", label: "나중에", tone: "text-ink-muted" },
  { key: "nodate", label: "날짜 없음", tone: "text-ink-muted" },
  { key: "done", label: "완료", tone: "text-emerald-300" },
];

function bucketOf(task: AgendaTask, today: Date): Bucket {
  if (task.status === "done") return "done";
  if (!task.due_date) return "nodate";
  const due = new Date(`${task.due_date}T00:00:00`);
  const diff = Math.round((due.getTime() - today.getTime()) / 86400000);
  if (diff < 0) return "overdue";
  if (diff === 0) return "today";
  if (diff <= 7 - ((today.getDay() + 6) % 7) - 1) return "week";
  return "later";
}

/* ------------------------------------------------------------------ */
/* Page                                                                */
/* ------------------------------------------------------------------ */
export default function CalendarPage() {
  const [events, setEvents] = useState<AgendaEvent[] | null>(null);
  const [tasks, setTasks] = useState<AgendaTask[] | null>(null);
  const [today] = useState(() => startOfDay(new Date()));
  const [selected, setSelected] = useState(() => startOfDay(new Date()));
  const [busyTask, setBusyTask] = useState<string | null>(null);
  const [showDone, setShowDone] = useState(false);

  useEffect(() => {
    const onErr = (e: unknown) => toast.error(`캘린더를 불러오지 못했습니다: ${e instanceof Error ? e.message : String(e)}`);
    api.agendaEvents().then(setEvents).catch(onErr);
    api.agendaTasks().then(setTasks).catch(onErr);
  }, []);

  const eventsByDay = useMemo(() => {
    const map = new Map<string, AgendaEvent[]>();
    for (const ev of events ?? []) {
      const key = dayKey(dateOfIso(ev.start_iso));
      map.set(key, [...(map.get(key) ?? []), ev]);
    }
    for (const list of map.values()) list.sort((a, b) => a.start_iso.localeCompare(b.start_iso));
    return map;
  }, [events]);

  const [viewMonth, setViewMonth] = useState(() => new Date(today.getFullYear(), today.getMonth(), 1));
  const select = (d: Date) => {
    setSelected(d);
    setViewMonth(new Date(d.getFullYear(), d.getMonth(), 1));
  };
  const shiftMonth = (n: number) => setViewMonth((v) => new Date(v.getFullYear(), v.getMonth() + n, 1));

  // Six full weeks, starting on the Monday on or before the 1st, so the grid never has gaps.
  const monthCells = useMemo(() => {
    const start = mondayOf(viewMonth);
    return Array.from({ length: 42 }, (_, i) => addDays(start, i));
  }, [viewMonth]);

  const tasksByDay = useMemo(() => {
    const map = new Map<string, number>();
    for (const t of tasks ?? []) {
      if (t.status === "done" || !t.due_date) continue;
      map.set(t.due_date, (map.get(t.due_date) ?? 0) + 1);
    }
    return map;
  }, [tasks]);

  const dayEvents = eventsByDay.get(dayKey(selected)) ?? [];

  const nextEvent = useMemo(() => {
    const now = Date.now();
    return (events ?? []).filter((e) => parseApiDate(e.start_iso).getTime() >= now).sort((a, b) => a.start_iso.localeCompare(b.start_iso))[0] ?? null;
  }, [events]);

  const groups = useMemo(() => {
    const map: Record<Bucket, AgendaTask[]> = { overdue: [], today: [], week: [], later: [], nodate: [], done: [] };
    for (const t of tasks ?? []) map[bucketOf(t, today)].push(t);
    for (const key of Object.keys(map) as Bucket[]) {
      map[key].sort((a, b) => (a.due_date ?? "9999").localeCompare(b.due_date ?? "9999"));
    }
    return map;
  }, [tasks, today]);

  const stats = useMemo(() => {
    const todayCount = eventsByDay.get(dayKey(today))?.length ?? 0;
    const weekEnd = addDays(mondayOf(today), 7);
    const weekCount = (events ?? []).filter((e) => {
      const d = dateOfIso(e.start_iso);
      return d >= mondayOf(today) && d < weekEnd;
    }).length;
    const open = (tasks ?? []).filter((t) => t.status !== "done").length;
    const total = (tasks ?? []).length;
    return { todayCount, weekCount, open, overdue: groups.overdue.length, done: groups.done.length, total };
  }, [eventsByDay, events, groups, tasks, today]);

  const toggleTask = async (task: AgendaTask) => {
    const next = task.status === "done" ? "approved" : "done";
    setBusyTask(task.id);
    try {
      const updated = await api.setItemStatus(task.id, next);
      setTasks((list) => (list ?? []).map((t) => (t.id === task.id ? { ...t, status: updated.status } : t)));
    } catch (e) {
      toast.error(`상태를 바꾸지 못했습니다: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setBusyTask(null);
    }
  };

  const loading = events === null || tasks === null;

  return (
    <div className="flex h-full min-h-0 flex-col">
      <PageHeader
        eyebrow="Agenda"
        title="캘린더 · 할 일"
        subtitle="승인한 일정과 할 일을 한눈에 봅니다. 날짜를 골라 그날의 흐름을 확인하세요."
        actions={
          <a
            href={api.icsUrl()}
            className="inline-flex h-9 items-center gap-2 rounded-lg border border-line bg-surface px-4 text-sm text-ink transition hover:border-accent-cyan/50 hover:text-accent-cyan"
          >
            <Download className="h-4 w-4" /> .ics 내보내기
          </a>
        }
      />

      <div className="flex-1 space-y-6 overflow-y-auto px-8 py-7">
        {/* Summary */}
        <section className="grid grid-cols-2 gap-4 xl:grid-cols-4">
          {loading ? (
            Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} className="h-[96px] rounded-xl" />)
          ) : (
            <>
              <Tile label="오늘 일정" value={stats.todayCount} hint={`${WEEKDAYS[(today.getDay() + 6) % 7]}요일`} accent="cyan" />
              <Tile label="이번 주 일정" value={stats.weekCount} hint="월요일부터 일요일까지" accent="indigo" />
              <Tile label="진행 중 할 일" value={stats.open} hint={stats.total ? `전체 ${stats.total}개 중` : "승인된 할 일 없음"} accent="cyan" />
              <Tile label="기한 지남" value={stats.overdue} hint={stats.overdue ? "지금 확인이 필요합니다" : "모두 기한 안에 있습니다"} accent={stats.overdue ? "red" : "emerald"} />
            </>
          )}
        </section>

        <div className="grid gap-6 xl:grid-cols-[1.25fr_1fr]">
          {/* Calendar */}
          <Card className="flex flex-col gap-5 p-6">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-[11px] uppercase tracking-[0.16em] text-ink-muted">Calendar</p>
                <h2 className="mt-1 text-lg font-semibold tracking-tight">
                  {viewMonth.getFullYear()}년 {viewMonth.getMonth() + 1}월
                </h2>
              </div>
              <div className="flex items-center gap-1.5">
                <IconButton label="이전 달" onClick={() => shiftMonth(-1)}>
                  <ChevronLeft className="h-4 w-4" />
                </IconButton>
                <button
                  onClick={() => select(today)}
                  className="h-8 rounded-lg border border-line px-3 text-xs text-ink-muted transition hover:border-accent-cyan/40 hover:text-ink"
                >
                  오늘
                </button>
                <IconButton label="다음 달" onClick={() => shiftMonth(1)}>
                  <ChevronRight className="h-4 w-4" />
                </IconButton>
              </div>
            </div>

            <MonthGrid
              cells={monthCells}
              viewMonth={viewMonth}
              today={today}
              selected={selected}
              eventsByDay={eventsByDay}
              tasksByDay={tasksByDay}
              onSelect={select}
            />

            <div className="flex items-center justify-between border-t border-line pt-5">
              <p className="text-sm font-medium text-ink">{dayLabel(selected)}</p>
              <span className="text-[11px] text-ink-muted">{dayEvents.length > 0 ? `일정 ${dayEvents.length}건` : "일정 없음"}</span>
            </div>

            {/* Day timeline */}
            <div className="min-h-[220px]">
              {loading && <Skeleton className="h-40 w-full" />}
              {!loading && dayEvents.length === 0 && (
                <div className="flex flex-col items-center gap-3 rounded-xl border border-dashed border-line py-10 text-center">
                  <div className="grid h-11 w-11 place-items-center rounded-xl bg-white/[0.04] ring-1 ring-line">
                    <CalendarDays className="h-5 w-5 text-ink-muted" />
                  </div>
                  <p className="text-sm text-ink">이 날은 일정이 없습니다</p>
                  {nextEvent ? (
                    <button
                      onClick={() => select(dateOfIso(nextEvent.start_iso))}
                      className="text-xs text-accent-cyan hover:underline"
                    >
                      다음 일정 보기 · {dayLabel(dateOfIso(nextEvent.start_iso))} {timeOf(nextEvent.start_iso)}
                    </button>
                  ) : (
                    <p className="max-w-xs text-xs leading-relaxed text-ink-muted">
                      녹음 세션의 Agent Hub에서 일정 제안을 <span className="text-ink">Approve &amp; Sync</span> 하면 여기에 나타납니다.
                    </p>
                  )}
                </div>
              )}
              <AnimatePresence mode="popLayout">
                {dayEvents.length > 0 && (
                  <motion.ol
                    key={dayKey(selected)}
                    initial={{ opacity: 0, y: 6 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0 }}
                    className="relative space-y-3 pl-6"
                  >
                    <span className="absolute bottom-2 left-[7px] top-2 w-px bg-gradient-to-b from-accent-cyan/60 via-accent-indigo/40 to-transparent" />
                    {dayEvents.map((ev) => {
                      const past = parseApiDate(ev.end_iso) < new Date();
                      return (
                        <li key={ev.id} className="relative">
                          <span
                            className={cn(
                              "absolute -left-6 top-4 grid h-4 w-4 place-items-center rounded-full ring-4 ring-surface",
                              past ? "bg-ink-muted/40" : "bg-gradient-to-br from-accent-cyan to-accent-indigo",
                            )}
                          />
                          <div
                            className={cn(
                              "group rounded-xl border border-line bg-obsidian/60 p-4 transition hover:border-accent-cyan/30",
                              past && "opacity-60",
                            )}
                          >
                            <div className="flex items-start justify-between gap-4">
                              <div className="min-w-0">
                                <p className="truncate text-sm font-medium text-ink">{ev.title}</p>
                                <div className="mt-2 flex flex-wrap items-center gap-3 text-[11px] text-ink-muted">
                                  <span className="flex items-center gap-1 font-mono">
                                    <Clock className="h-3 w-3" /> {timeOf(ev.start_iso)} – {timeOf(ev.end_iso)}
                                  </span>
                                  {ev.location && (
                                    <span className="flex items-center gap-1">
                                      <MapPin className="h-3 w-3" /> {ev.location}
                                    </span>
                                  )}
                                </div>
                              </div>
                              <Link
                                href={`/sessions/${ev.session_id}`}
                                className="shrink-0 rounded-lg border border-line px-2.5 py-1 text-[11px] text-ink-muted transition hover:border-accent-cyan/40 hover:text-accent-cyan"
                              >
                                녹음 보기
                              </Link>
                            </div>
                            <p className="mt-2 truncate text-[11px] text-ink-muted/80">출처 · {ev.session_title}</p>
                          </div>
                        </li>
                      );
                    })}
                  </motion.ol>
                )}
              </AnimatePresence>
            </div>
          </Card>

          {/* Tasks */}
          <Card className="flex min-h-0 flex-col gap-5 p-6">
            <div className="flex items-end justify-between gap-4">
              <div>
                <p className="text-[11px] uppercase tracking-[0.16em] text-ink-muted">Tasks</p>
                <h2 className="mt-1 text-lg font-semibold tracking-tight">할 일</h2>
              </div>
              <div className="text-right">
                <p className="font-mono text-sm tabular-nums text-ink">
                  {stats.done}<span className="text-ink-muted"> / {stats.total}</span>
                </p>
                <p className="text-[11px] text-ink-muted">완료</p>
              </div>
            </div>
            <div className="h-1.5 overflow-hidden rounded-full bg-white/[0.06]">
              <motion.div
                className="h-full rounded-full bg-gradient-to-r from-accent-cyan to-accent-indigo"
                initial={{ width: 0 }}
                animate={{ width: `${stats.total ? (stats.done / stats.total) * 100 : 0}%` }}
                transition={{ duration: 0.6 }}
              />
            </div>

            {loading && (
              <div className="space-y-3">
                <Skeleton className="h-16 w-full" />
                <Skeleton className="h-16 w-full" />
              </div>
            )}

            {!loading && stats.total === 0 && (
              <p className="py-10 text-center text-xs text-ink-muted">승인된 할 일이 아직 없습니다.</p>
            )}

            <div className="-mr-2 min-h-0 space-y-5 overflow-y-auto pr-2">
              {BUCKETS.filter((b) => b.key !== "done").map((bucket) => (
                <TaskGroup
                  key={bucket.key}
                  label={bucket.label}
                  tone={bucket.tone}
                  tasks={groups[bucket.key]}
                  today={today}
                  busy={busyTask}
                  onToggle={toggleTask}
                />
              ))}

              {groups.done.length > 0 && (
                <div>
                  <button
                    onClick={() => setShowDone((v) => !v)}
                    className="mb-2 flex w-full items-center justify-between text-[11px] font-medium uppercase tracking-wider text-emerald-300"
                    aria-expanded={showDone}
                  >
                    완료 · {groups.done.length}
                    <span className="text-ink-muted">{showDone ? "접기" : "펼치기"}</span>
                  </button>
                  {showDone && (
                    <TaskList tasks={groups.done} today={today} busy={busyTask} onToggle={toggleTask} />
                  )}
                </div>
              )}
            </div>
          </Card>
        </div>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Pieces                                                              */
/* ------------------------------------------------------------------ */
function MonthGrid({
  cells,
  viewMonth,
  today,
  selected,
  eventsByDay,
  tasksByDay,
  onSelect,
}: {
  cells: Date[];
  viewMonth: Date;
  today: Date;
  selected: Date;
  eventsByDay: Map<string, AgendaEvent[]>;
  tasksByDay: Map<string, number>;
  onSelect: (d: Date) => void;
}) {
  return (
    <div>
      <div className="mb-2 grid grid-cols-7 gap-1.5">
        {WEEKDAYS.map((w, i) => (
          <div key={w} className={cn("text-center text-[11px] font-medium", i >= 5 ? "text-accent-indigo/80" : "text-ink-muted")}>
            {w}
          </div>
        ))}
      </div>
      <div className="grid grid-cols-7 gap-1.5" role="grid" aria-label="월간 달력">
        {cells.map((d) => {
          const key = dayKey(d);
          const inMonth = d.getMonth() === viewMonth.getMonth();
          const isToday = key === dayKey(today);
          const isSelected = key === dayKey(selected);
          const weekend = d.getDay() === 0 || d.getDay() === 6;
          const evs = eventsByDay.get(key) ?? [];
          const due = tasksByDay.get(key) ?? 0;
          return (
            <button
              key={key}
              onClick={() => onSelect(d)}
              aria-pressed={isSelected}
              aria-label={`${d.getMonth() + 1}월 ${d.getDate()}일, 일정 ${evs.length}건${due ? `, 마감 할 일 ${due}건` : ""}`}
              className={cn(
                "relative flex h-[76px] flex-col overflow-hidden rounded-xl border p-2 text-left transition duration-200",
                isSelected
                  ? "border-accent-cyan/50 bg-gradient-to-b from-accent-cyan/15 to-accent-indigo/10 shadow-glow"
                  : "border-line/70 bg-obsidian/40 hover:border-accent-cyan/30 hover:bg-white/[0.03]",
                !inMonth && "opacity-35",
              )}
            >
              <span
                className={cn(
                  "flex h-6 w-6 items-center justify-center rounded-full font-mono text-xs tabular-nums",
                  isToday ? "bg-accent-cyan font-semibold text-obsidian" : isSelected ? "text-ink" : weekend ? "text-accent-indigo/90" : "text-ink/80",
                )}
              >
                {d.getDate()}
              </span>
              <div className="mt-1 space-y-1">
                {evs.slice(0, 2).map((ev) => (
                  <span
                    key={ev.id}
                    className="block truncate rounded-md bg-gradient-to-r from-accent-cyan/20 to-accent-indigo/20 px-1.5 py-0.5 text-[10px] leading-tight text-ink"
                  >
                    {timeOf(ev.start_iso)} {ev.title}
                  </span>
                ))}
                {evs.length > 2 && <span className="block pl-1 text-[10px] text-ink-muted">+{evs.length - 2}개</span>}
              </div>
              {due > 0 && (
                <span className="absolute bottom-2 right-2 flex items-center gap-1 text-[10px] text-accent-indigo">
                  <span className="h-1.5 w-1.5 rounded-full bg-accent-indigo" />
                  {due}
                </span>
              )}
            </button>
          );
        })}
      </div>
      <div className="mt-4 flex items-center gap-5 text-[11px] text-ink-muted">
        <span className="flex items-center gap-1.5">
          <span className="h-2.5 w-4 rounded-sm bg-gradient-to-r from-accent-cyan/50 to-accent-indigo/50" />
          일정
        </span>
        <span className="flex items-center gap-1.5">
          <span className="h-1.5 w-1.5 rounded-full bg-accent-indigo" />
          마감 할 일
        </span>
        <span className="flex items-center gap-1.5">
          <span className="grid h-3.5 w-3.5 place-items-center rounded-full bg-accent-cyan text-[8px] font-semibold text-obsidian">1</span>
          오늘
        </span>
      </div>
    </div>
  );
}

function Tile({ label, value, hint, accent }: { label: string; value: number; hint: string; accent: "cyan" | "indigo" | "red" | "emerald" }) {
  const bar = {
    cyan: "from-accent-cyan to-accent-cyan/30",
    indigo: "from-accent-indigo to-accent-indigo/30",
    red: "from-red-400 to-red-400/30",
    emerald: "from-emerald-400 to-emerald-400/30",
  }[accent];
  const text = { cyan: "text-ink", indigo: "text-ink", red: "text-red-300", emerald: "text-emerald-300" }[accent];
  return (
    <Card className="relative overflow-hidden p-5">
      <span className={cn("absolute inset-x-0 top-0 h-px bg-gradient-to-r", bar)} />
      <p className="text-[11px] font-medium uppercase tracking-wider text-ink-muted">{label}</p>
      <p className={cn("mt-2 font-mono text-3xl tabular-nums tracking-tight", text)}>{value}</p>
      <p className="mt-1 text-[11px] text-ink-muted">{hint}</p>
    </Card>
  );
}

function IconButton({ label, onClick, children }: { label: string; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      onClick={onClick}
      aria-label={label}
      title={label}
      className="grid h-8 w-8 place-items-center rounded-lg border border-line text-ink-muted transition hover:border-accent-cyan/40 hover:text-ink"
    >
      {children}
    </button>
  );
}

function TaskGroup({
  label,
  tone,
  tasks,
  today,
  busy,
  onToggle,
}: {
  label: string;
  tone: string;
  tasks: AgendaTask[];
  today: Date;
  busy: string | null;
  onToggle: (t: AgendaTask) => void;
}) {
  if (tasks.length === 0) return null;
  return (
    <section>
      <div className="mb-2 flex items-center justify-between">
        <p className={cn("text-[11px] font-medium uppercase tracking-wider", tone)}>{label}</p>
        <span className="font-mono text-[11px] text-ink-muted">{tasks.length}</span>
      </div>
      <TaskList tasks={tasks} today={today} busy={busy} onToggle={onToggle} />
    </section>
  );
}

function TaskList({
  tasks,
  today,
  busy,
  onToggle,
}: {
  tasks: AgendaTask[];
  today: Date;
  busy: string | null;
  onToggle: (t: AgendaTask) => void;
}) {
  return (
    <ul className="space-y-2">
      <AnimatePresence initial={false}>
        {tasks.map((t) => {
          const isDone = t.status === "done";
          const overdue = !isDone && t.due_date !== null && bucketOf(t, today) === "overdue";
          const pr = PRIORITY[t.priority] ?? PRIORITY.low;
          return (
            <motion.li
              key={t.id}
              layout
              initial={{ opacity: 0, y: 4 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, x: 12 }}
              className={cn(
                "group flex items-start gap-3 rounded-xl border border-line bg-obsidian/50 p-3.5 transition hover:border-accent-cyan/25",
                isDone && "opacity-60",
              )}
            >
              <button
                onClick={() => onToggle(t)}
                disabled={busy === t.id}
                aria-label={isDone ? "진행 중으로 되돌리기" : "완료로 표시"}
                aria-pressed={isDone}
                className={cn(
                  "mt-0.5 grid h-5 w-5 shrink-0 place-items-center rounded-md border transition",
                  isDone
                    ? "border-emerald-400/60 bg-emerald-400/20 text-emerald-300"
                    : "border-line text-transparent hover:border-accent-cyan/60 hover:text-accent-cyan/50",
                )}
              >
                {busy === t.id ? <span className="h-2 w-2 animate-pulse rounded-full bg-accent-cyan" /> : <Check className="h-3 w-3" />}
              </button>
              <div className="min-w-0 flex-1">
                <p className={cn("text-sm leading-snug text-ink", isDone && "text-ink-muted line-through decoration-ink-muted/50")}>
                  {t.title}
                </p>
                <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-[11px] text-ink-muted">
                  {t.due_date && (
                    <span className={cn("font-mono", overdue && "font-medium text-red-300")}>
                      {overdue ? "기한 지남 · " : ""}
                      {t.due_date.slice(5).replace("-", "/")}
                    </span>
                  )}
                  {t.assignee && <span>담당 {t.assignee}</span>}
                  {!isDone && <Badge className={pr.tone}>{pr.label}</Badge>}
                </div>
                <Link href={`/sessions/${t.session_id}`} className="mt-1.5 block truncate text-[11px] text-ink-muted/80 hover:text-accent-cyan">
                  {t.session_title}
                </Link>
              </div>
            </motion.li>
          );
        })}
      </AnimatePresence>
    </ul>
  );
}
