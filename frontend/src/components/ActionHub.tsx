"use client";

import { AnimatePresence, motion } from "framer-motion";
import {
  Check,
  CalendarPlus,
  Download,
  History,
  ListChecks,
  Loader2,
  Mail,
  MapPin,
  Phone,
  Receipt,
  Sparkles,
  Users,
  X,
} from "lucide-react";
import { useState } from "react";
import { api } from "@/lib/api";
import { toast } from "@/lib/toast";
import type { ActionItem, CalendarEvent, SessionDetail } from "@/lib/types";
import { cn, formatWhen } from "@/lib/utils";
import { Badge, Card, CardTitle } from "./ui/card";
import { Button } from "./ui/button";

const KIND_META: Record<string, { label: string; icon: typeof Mail }> = {
  email: { label: "메일 발송", icon: Mail },
  quotation: { label: "견적서 발송", icon: Receipt },
  call: { label: "후속 통화", icon: Phone },
  meeting: { label: "미팅", icon: Users },
  task: { label: "할 일", icon: ListChecks },
};
const PRIORITY_CLASS: Record<string, string> = {
  high: "border-red-500/40 text-red-300",
  medium: "border-amber-400/30 text-amber-200",
  low: "border-line text-ink-muted",
};

function errorMessage(e: unknown) {
  return e instanceof Error ? e.message : String(e);
}

interface Props {
  session: SessionDetail;
  onRefresh: () => Promise<void>;
  onError: (message: string) => void;
}

/** Right-hand "Zero-Click Agent Hub": suggested actions, one-click Approve & Sync, Past Context Bridge. */
export function ActionHub({ session, onRefresh }: Props) {
  const [pending, setPending] = useState<string | null>(null);
  const [bulkBusy, setBulkBusy] = useState(false);

  const suggestedItems = session.action_items.filter((a) => a.status === "suggested");
  const suggestedEvents = session.calendar_events.filter((e) => e.status === "suggested");
  const synced = [
    ...session.action_items.filter((a) => a.status === "approved" || a.status === "done"),
    ...session.calendar_events.filter((e) => e.status === "approved"),
  ];
  const suggestionCount = suggestedItems.length + suggestedEvents.length;

  const act = async (key: string, fn: () => Promise<unknown>, success: string) => {
    setPending(key);
    try {
      await fn();
      await onRefresh();
      toast.success(success);
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setPending(null);
    }
  };

  const approveAll = async () => {
    setBulkBusy(true);
    const results = await Promise.allSettled([
      ...suggestedEvents.map((e) => api.approveEvent(e.id)),
      ...suggestedItems.map((i) => api.approveItem(i.id)),
    ]);
    const failed = results.filter((r) => r.status === "rejected").length;
    await onRefresh();
    setBulkBusy(false);
    if (failed === 0) toast.success(`${results.length}개 항목을 동기화했습니다.`);
    else toast.error(`${results.length - failed}개 동기화, ${failed}개 실패`);
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex items-start justify-between gap-3 border-b border-line px-6 py-5">
        <div>
          <div className="flex items-center gap-2">
            <Sparkles className="h-3.5 w-3.5 text-accent-cyan" />
            <h2 className="text-sm font-semibold tracking-tight">Zero-Click Agent Hub</h2>
          </div>
          <p className="mt-1 text-xs text-ink-muted">대화에서 감지된 액션을 한 번의 클릭으로 실행합니다.</p>
        </div>
        {suggestionCount > 1 && (
          <Button variant="outline" size="sm" disabled={bulkBusy} onClick={approveAll} className="shrink-0">
            {bulkBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5" />}
            전체 승인
          </Button>
        )}
      </div>

      <div className="flex-1 space-y-7 overflow-y-auto p-6">
        <section>
          <div className="flex items-center justify-between">
            <CardTitle>Smart Action Cards</CardTitle>
            {suggestionCount > 0 && <span className="text-[11px] text-ink-muted">{suggestionCount}건 대기</span>}
          </div>
          <div className="mt-4 space-y-3">
            <AnimatePresence initial={false}>
              {suggestedEvents.map((ev) => (
                <EventCard
                  key={ev.id}
                  event={ev}
                  busy={pending === ev.id || bulkBusy}
                  onApprove={() => act(ev.id, () => api.approveEvent(ev.id), "캘린더에 일정을 추가했습니다.")}
                  onDismiss={() => act(ev.id, () => api.dismissEvent(ev.id), "일정 제안을 닫았습니다.")}
                />
              ))}
              {suggestedItems.map((item) => (
                <ItemCard
                  key={item.id}
                  item={item}
                  busy={pending === item.id || bulkBusy}
                  onApprove={() => act(item.id, () => api.approveItem(item.id), "할 일에 추가했습니다.")}
                  onDismiss={() => act(item.id, () => api.dismissItem(item.id), "제안을 닫았습니다.")}
                />
              ))}
            </AnimatePresence>
            {suggestionCount === 0 && (
              <div className="rounded-xl border border-dashed border-line p-5 text-center">
                <p className="text-xs text-ink-muted">
                  {session.summary ? "모든 액션이 처리되었습니다." : "분석을 실행하면 액션 카드가 생성됩니다."}
                </p>
              </div>
            )}
          </div>
        </section>

        {synced.length > 0 && (
          <section>
            <CardTitle>동기화됨</CardTitle>
            <ul className="mt-3 space-y-2">
              {synced.map((x) => (
                <li key={x.id} className="flex items-center gap-2 text-xs text-ink-muted">
                  <span className="grid h-4 w-4 place-items-center rounded-full bg-emerald-400/15">
                    <Check className="h-2.5 w-2.5 text-emerald-400" />
                  </span>
                  <span className="truncate">{x.title}</span>
                </li>
              ))}
            </ul>
            <a href={api.icsUrl()} className="mt-4 inline-flex items-center gap-1.5 text-xs text-accent-cyan transition hover:underline">
              <Download className="h-3.5 w-3.5" /> 캘린더 .ics 내보내기
            </a>
          </section>
        )}

        <section>
          <CardTitle>Past Context Bridge</CardTitle>
          {session.previous_context ? (
            <Card className="mt-4 p-4">
              <div className="flex items-center gap-2 text-xs text-ink-muted">
                <History className="h-3.5 w-3.5 text-accent-indigo" />
                <span>
                  <span className="text-ink">{session.previous_context.contact}</span>과(와) 마지막 통화
                </span>
              </div>
              <p className="mt-2.5 text-sm font-medium text-ink">{session.previous_context.title}</p>
              <p className="text-[11px] text-ink-muted">{formatWhen(session.previous_context.created_at)}</p>
              {session.previous_context.summary_line && (
                <p className="mt-3 text-xs leading-relaxed text-ink/85">{session.previous_context.summary_line}</p>
              )}
              {session.previous_context.open_items.length > 0 && (
                <div className="mt-3 border-t border-line pt-3">
                  <p className="mb-1.5 text-[10px] font-medium uppercase tracking-wider text-ink-muted">미완료 항목</p>
                  <ul className="space-y-1">
                    {session.previous_context.open_items.map((item) => (
                      <li key={item} className="line-clamp-1 text-xs text-ink-muted">
                        · {item}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </Card>
          ) : (
            <p className="mt-4 text-xs text-ink-muted">같은 참여자와의 이전 대화가 없습니다.</p>
          )}
        </section>
      </div>
    </div>
  );
}

function ApproveButtons({ busy, onApprove, onDismiss }: { busy: boolean; onApprove: () => void; onDismiss: () => void }) {
  return (
    <div className="mt-3.5 flex items-center gap-2">
      <Button variant="primary" size="sm" className="flex-1" disabled={busy} onClick={onApprove}>
        {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5" />}
        Approve &amp; Sync
      </Button>
      <Button variant="ghost" size="sm" disabled={busy} onClick={onDismiss} aria-label="제안 닫기" title="제안 닫기">
        <X className="h-3.5 w-3.5" />
      </Button>
    </div>
  );
}

function EventCard({
  event,
  busy,
  onApprove,
  onDismiss,
}: {
  event: CalendarEvent;
  busy: boolean;
  onApprove: () => void;
  onDismiss: () => void;
}) {
  return (
    <motion.div layout initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, scale: 0.97 }}>
      <Card className="border-accent-cyan/25 p-4 shadow-glow">
        <div className="flex items-center gap-2 text-[10.5px] font-medium uppercase tracking-wider text-accent-cyan">
          <CalendarPlus className="h-3.5 w-3.5" /> 일정 제안
        </div>
        <p className="mt-2 text-sm font-medium leading-snug text-ink">
          {event.title}
          <span className="text-ink-muted"> · {formatWhen(event.start_iso)}</span>
        </p>
        {event.location && (
          <p className="mt-1.5 flex items-center gap-1 text-xs text-ink-muted">
            <MapPin className="h-3 w-3" /> {event.location}
          </p>
        )}
        <ApproveButtons busy={busy} onApprove={onApprove} onDismiss={onDismiss} />
      </Card>
    </motion.div>
  );
}

function ItemCard({
  item,
  busy,
  onApprove,
  onDismiss,
}: {
  item: ActionItem;
  busy: boolean;
  onApprove: () => void;
  onDismiss: () => void;
}) {
  const meta = KIND_META[item.kind] ?? KIND_META.task;
  const Icon = meta.icon;
  return (
    <motion.div layout initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, scale: 0.97 }}>
      <Card className="p-4">
        <div className="flex items-center justify-between gap-2">
          <span className="flex items-center gap-1.5 text-[10.5px] font-medium uppercase tracking-wider text-ink-muted">
            <Icon className="h-3.5 w-3.5" /> {meta.label}
          </span>
          <Badge className={cn(PRIORITY_CLASS[item.priority])}>
            {item.priority === "high" ? "긴급" : item.priority === "low" ? "낮음" : "보통"}
          </Badge>
        </div>
        <p className="mt-2 text-sm leading-relaxed text-ink">{item.title}</p>
        <p className="mt-1.5 flex flex-wrap gap-x-3 text-[11px] text-ink-muted">
          {item.assignee && <span>담당 {item.assignee}</span>}
          {item.due_date && <span>마감 {item.due_date}</span>}
        </p>
        <ApproveButtons busy={busy} onApprove={onApprove} onDismiss={onDismiss} />
      </Card>
    </motion.div>
  );
}
