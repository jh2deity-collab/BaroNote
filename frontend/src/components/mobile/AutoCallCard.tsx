"use client";

import { motion } from "framer-motion";
import { Phone, Smartphone } from "lucide-react";
import { createPortal } from "react-dom";
import { useEffect, useState } from "react";
import { cn } from "@/lib/utils";

/** Card that turns automatic call recording on or off. Only works in the Android app. */
export function AutoCallCard({
  native,
  enabled,
  busy,
  onToggle,
  note,
}: {
  native: boolean;
  enabled: boolean;
  busy: boolean;
  onToggle: (next: boolean) => void;
  /** Last step reported by the native side: shown under the title so a failure is explained, not silent. */
  note?: { text: string; tone: "info" | "error" } | null;
}) {
  const subtitle = !native
    ? "Android 앱에서 사용할 수 있습니다"
    : enabled
      ? "전화를 받으면 자동으로 녹음합니다"
      : "전화를 받아도 녹음하지 않습니다";

  return (
    <section className="flex w-full items-center gap-4 overflow-hidden rounded-3xl border border-white/[0.07] bg-surface/70 p-4 backdrop-blur-sm">
      <div
        className={cn(
          "grid h-11 w-11 shrink-0 place-items-center rounded-2xl transition-colors duration-300",
          enabled ? "bg-gradient-to-br from-emerald-300 to-cyan-400 text-obsidian shadow-[0_10px_30px_-10px_rgba(52,211,153,0.8)]" : "bg-white/[0.06] text-ink-muted",
        )}
      >
        <Phone className="h-5 w-5" />
      </div>

      <div className="min-w-0 flex-1">
        <p className="text-sm font-medium text-ink">통화 자동 녹음</p>
        <p className="mt-0.5 truncate text-[11px] text-ink-muted">{subtitle}</p>
        {native && note && (
          <p className={cn("mt-1 line-clamp-2 text-[11px] leading-snug", note.tone === "error" ? "text-amber-200" : "text-emerald-300/80")}>
            {note.tone === "error" ? "⚠ " : "● "}
            {note.text}
          </p>
        )}
      </div>

      {native ? (
        <div
          role="radiogroup"
          aria-label="통화 자동 녹음 설정"
          className="relative grid w-[144px] shrink-0 grid-cols-2 rounded-full border border-white/[0.08] bg-obsidian/80 p-1"
        >
          <SegmentOption label="꺼짐" active={!enabled} disabled={busy} onSelect={() => onToggle(false)} />
          <SegmentOption label="켜짐" active={enabled} disabled={busy} live onSelect={() => onToggle(true)} />
        </div>
      ) : (
        <Smartphone className="h-5 w-5 shrink-0 text-ink-muted/60" />
      )}
    </section>
  );
}

function SegmentOption({
  label,
  active,
  live = false,
  disabled,
  onSelect,
}: {
  label: string;
  active: boolean;
  live?: boolean;
  disabled: boolean;
  onSelect: () => void;
}) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={active}
      disabled={disabled}
      onClick={onSelect}
      className={cn(
        "relative h-9 rounded-full text-xs font-medium transition-colors duration-300 disabled:cursor-default",
        active ? (live ? "text-obsidian" : "text-ink") : "text-ink-muted hover:text-ink",
      )}
    >
      {active && (
        <motion.span
          layoutId="auto-call-thumb"
          aria-hidden
          className={cn(
            "absolute inset-0 rounded-full",
            live ? "bg-gradient-to-r from-emerald-300 to-cyan-400 shadow-[0_6px_18px_-6px_rgba(52,211,153,0.9)]" : "bg-white/[0.10]",
          )}
          transition={{ type: "spring", stiffness: 480, damping: 38 }}
        />
      )}
      <span className="relative flex items-center justify-center gap-1.5">
        {active && live && <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-obsidian" />}
        {label}
      </span>
    </button>
  );
}

/** Must be accepted before auto recording starts: recording calls can require the other party's consent. */
export function CallConsentDialog({
  open,
  onCancel,
  onConfirm,
}: {
  open: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const [agreed, setAgreed] = useState(false);

  useEffect(() => {
    if (open) setAgreed(false);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onCancel();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onCancel]);

  if (!open || typeof document === "undefined") return null;

  return createPortal(
    <motion.div
      className="fixed inset-0 z-[70] flex items-end justify-center bg-black/60 p-4 backdrop-blur-sm sm:items-center"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      onClick={onCancel}
    >
      <motion.div
        role="dialog"
        aria-modal="true"
        aria-label="통화 자동 녹음 동의"
        onClick={(e) => e.stopPropagation()}
        initial={{ y: 32, opacity: 0 }}
        animate={{ y: 0, opacity: 1 }}
        transition={{ type: "spring", damping: 26, stiffness: 320 }}
        className="w-full max-w-md rounded-3xl border border-line bg-obsidian p-6 pb-[max(1.5rem,env(safe-area-inset-bottom))] text-ink shadow-2xl"
      >
        <div className="grid h-11 w-11 place-items-center rounded-2xl bg-gradient-to-br from-emerald-300 to-cyan-400">
          <Phone className="h-5 w-5 text-obsidian" />
        </div>
        <h2 className="mt-4 text-lg font-semibold tracking-tight">통화 자동 녹음을 켤까요?</h2>
        <p className="mt-2 text-sm leading-relaxed text-ink-muted">
          전화를 받으면 이 휴대폰이 통화를 녹음하고, 녹음 중에는 알림이 계속 표시됩니다. 통신비밀보호법 등 국내 법령에 따라
          통화 상대방에게 녹음 사실을 알리고 동의를 받아야 할 수 있습니다.
        </p>
        <label className="mt-5 flex cursor-pointer items-start gap-3 rounded-2xl border border-line bg-surface p-4">
          <input
            type="checkbox"
            checked={agreed}
            onChange={(e) => setAgreed(e.target.checked)}
            className="mt-0.5 h-4 w-4 accent-emerald-400"
          />
          <span className="text-sm text-ink">통화 상대방에게 녹음 사실을 알리고 동의를 받겠습니다.</span>
        </label>
        <div className="mt-5 grid grid-cols-2 gap-3">
          <button
            onClick={onCancel}
            className="h-12 rounded-2xl border border-line bg-surface text-sm text-ink transition active:scale-[0.98]"
          >
            취소
          </button>
          <button
            onClick={onConfirm}
            disabled={!agreed}
            className="h-12 rounded-2xl bg-gradient-to-r from-emerald-300 to-cyan-400 text-sm font-semibold text-obsidian transition active:scale-[0.98] disabled:opacity-40"
          >
            켜기
          </button>
        </div>
      </motion.div>
    </motion.div>,
    document.body,
  );
}
