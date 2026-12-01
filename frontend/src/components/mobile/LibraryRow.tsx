"use client";

import { FileText, Pause, Phone, Play, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import { type LibraryItem } from "@/lib/library";
import { formatRecorded } from "@/lib/phone-format";
import { cn, formatClock } from "@/lib/utils";

const SOURCE_LABEL: Record<LibraryItem["source"], string> = {
  call: "자동 통화",
  manual: "직접 녹음",
  legacy: "이전 녹음",
};

/** One recording: play it, transcribe it on the device, or delete it. */
export function LibraryRow({
  item,
  transcribed,
  busy,
  onPlay,
  onTranscribe,
  onDelete,
}: {
  item: LibraryItem;
  transcribed: boolean;
  /** Transcription progress 0–100, or null when idle. */
  busy: number | null;
  /** Returns an object URL for the audio. */
  onPlay: (item: LibraryItem) => Promise<string>;
  onTranscribe: (item: LibraryItem) => void;
  onDelete: (item: LibraryItem) => void;
}) {
  const [open, setOpen] = useState(false);
  const [src, setSrc] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    let url: string | null = null;
    let cancelled = false;
    void onPlay(item).then((u) => {
      if (cancelled) URL.revokeObjectURL(u);
      else {
        url = u;
        setSrc(u);
      }
    });
    return () => {
      cancelled = true;
      if (url) URL.revokeObjectURL(url);
      setSrc(null);
    };
    // The audio belongs to this recording; list refreshes must not restart playback.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, item.id]);

  const canTranscribe = Boolean(item.nativeName) && !transcribed && busy === null;

  return (
    <li className="overflow-hidden rounded-2xl border border-white/[0.06] bg-obsidian/60">
      <div className="flex items-center gap-3 px-3 py-3">
        <button
          onClick={() => setOpen((v) => !v)}
          aria-label={open ? "일시정지" : "재생"}
          className={cn(
            "grid h-10 w-10 shrink-0 place-items-center rounded-full text-obsidian shadow-lg transition active:scale-95",
            item.source === "call" ? "bg-gradient-to-br from-emerald-300 to-cyan-400" : "bg-gradient-to-br from-sky-400 to-fuchsia-500",
          )}
        >
          {open ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4 translate-x-[1px]" />}
        </button>

        <div className="min-w-0 flex-1">
          <p className="flex items-center gap-1.5 truncate text-sm text-ink">
            {item.source === "call" && <Phone className="h-3 w-3 shrink-0 text-emerald-300" />}
            <span className="truncate">{item.title}</span>
          </p>
          <p className="mt-0.5 truncate text-[11px] text-ink-muted">
            {formatRecorded(new Date(item.startedAt).toISOString())} · {formatClock(item.durationSec)} · {SOURCE_LABEL[item.source]}
            {transcribed && <span className="text-emerald-300"> · 녹취 완료</span>}
          </p>
        </div>

        {item.nativeName && (
          <button
            onClick={() => onTranscribe(item)}
            disabled={!canTranscribe}
            aria-label="녹취하기"
            className="flex h-8 shrink-0 items-center gap-1 rounded-lg border border-white/[0.08] px-2.5 text-[11px] text-ink-muted transition hover:text-ink disabled:opacity-40"
          >
            <FileText className="h-3.5 w-3.5" />
            {busy !== null ? `${busy}%` : transcribed ? "완료" : "녹취"}
          </button>
        )}
        <button
          onClick={() => onDelete(item)}
          aria-label="녹음 삭제"
          className="grid h-8 w-8 shrink-0 place-items-center rounded-lg text-ink-muted transition hover:bg-white/5 hover:text-red-300"
        >
          <Trash2 className="h-4 w-4" />
        </button>
      </div>

      {busy !== null && (
        <div className="mx-3 mb-3 h-1 overflow-hidden rounded-full bg-white/[0.06]">
          <div className="h-full rounded-full bg-gradient-to-r from-amber-300 to-rose-400 transition-[width] duration-300" style={{ width: `${busy}%` }} />
        </div>
      )}

      {open && src && (
        <div className="px-3 pb-3">
          {/* eslint-disable-next-line jsx-a11y/media-has-caption */}
          <audio controls autoPlay src={src} className="h-10 w-full" />
        </div>
      )}
    </li>
  );
}
