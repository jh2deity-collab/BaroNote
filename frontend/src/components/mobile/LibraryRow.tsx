"use client";

import { Pause, Phone, Play, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import { formatRecorded } from "@/lib/phone-format";
import type { PendingRecording } from "@/lib/phone-store";
import { cn, formatClock } from "@/lib/utils";

/** One saved recording: play it here, or delete it from this phone. */
export function LibraryRow({
  item,
  connected,
  onDelete,
}: {
  item: PendingRecording;
  connected: boolean;
  onDelete: (item: PendingRecording) => void;
}) {
  const [open, setOpen] = useState(false);
  const [url, setUrl] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    const objectUrl = URL.createObjectURL(item.blob);
    setUrl(objectUrl);
    return () => URL.revokeObjectURL(objectUrl);
    // The blob belongs to this recording; list refreshes must not restart playback.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, item.client_ref]);

  const isCall = item.client_ref.startsWith("call-");
  const sent = Boolean(item.uploaded_at);
  const state = sent
    ? { label: "데스크톱에 올림", tone: "text-emerald-300" }
    : item.last_error && connected
      ? { label: "재시도 대기", tone: "text-amber-200" }
      : connected
        ? { label: "업로드 대기", tone: "text-ink-muted" }
        : { label: "이 휴대폰에 저장", tone: "text-ink-muted" };

  return (
    <li className="overflow-hidden rounded-2xl border border-white/[0.06] bg-obsidian/60">
      <div className="flex items-center gap-3 px-3 py-3">
        <button
          onClick={() => setOpen((v) => !v)}
          aria-label={open ? "일시정지" : "재생"}
          className={cn(
            "grid h-10 w-10 shrink-0 place-items-center rounded-full text-obsidian shadow-lg transition active:scale-95",
            isCall ? "bg-gradient-to-br from-emerald-300 to-cyan-400" : "bg-gradient-to-br from-sky-400 to-fuchsia-500",
          )}
        >
          {open ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4 translate-x-[1px]" />}
        </button>
        <div className="min-w-0 flex-1">
          <p className="flex items-center gap-1.5 truncate text-sm text-ink">
            {isCall && <Phone className="h-3 w-3 shrink-0 text-emerald-300" />}
            <span className="truncate">{item.title}</span>
          </p>
          <p className="mt-0.5 truncate text-[11px] text-ink-muted">
            {formatRecorded(item.recorded_at)} · {formatClock(item.duration_sec)} · <span className={state.tone}>{state.label}</span>
          </p>
        </div>
        <button
          onClick={() => onDelete(item)}
          aria-label="녹음 삭제"
          className="grid h-8 w-8 shrink-0 place-items-center rounded-lg text-ink-muted transition hover:bg-white/5 hover:text-red-300"
        >
          <Trash2 className="h-4 w-4" />
        </button>
      </div>
      {open && url && (
        <div className="px-3 pb-3">
          {/* eslint-disable-next-line jsx-a11y/media-has-caption */}
          <audio controls autoPlay src={url} className="h-10 w-full" />
        </div>
      )}
    </li>
  );
}
