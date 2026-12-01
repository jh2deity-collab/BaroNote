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
}: {
  native: boolean;
  enabled: boolean;
  busy: boolean;
  onToggle: (next: boolean) => void;
}) {
  const subtitle = !native
    ? "Android 앱에서 사용할 수 있습니다"
    : enabled
      ? "전화를 받으면 자동으로 녹음합니다"
      : "꺼짐 · 켜면 통화를 자동으로 녹음합니다";

  return (
    <section className="flex w-full items-center gap-4 rounded-3xl border border-white/[0.07] bg-surface/70 p-4 backdrop-blur-sm">
      <div
        className={cn(
          "grid h-11 w-11 shrink-0 place-items-center rounded-2xl transition-colors",
          enabled ? "bg-gradient-to-br from-emerald-300 to-cyan-400 text-obsidian" : "bg-white/[0.06] text-ink-muted",
        )}
      >
        <Phone className="h-5 w-5" />
      </div>
      <div className="min-w-0 flex-1">
        <p className="text-sm font-medium text-ink">통화 자동 녹음</p>
        <p className="mt-0.5 truncate text-[11px] text-ink-muted">{subtitle}</p>
      </div>
      {native ? (
        <button
          role="switch"
          aria-checked={enabled}
          aria-label="통화 자동 녹음"
          disabled={busy}
          onClick={() => onToggle(!enabled)}
          className={cn(
            "relative h-7 w-12 shrink-0 rounded-full transition-colors disabled:opacity-50",
            enabled ? "bg-emerald-400" : "bg-white/15",
          )}
        >
          <span
            className={cn(
              "absolute top-0.5 h-6 w-6 rounded-full bg-white shadow transition-transform",
              enabled ? "translate-x-[22px]" : "translate-x-0.5",
            )}
          />
        </button>
      ) : (
        <Smartphone className="h-5 w-5 shrink-0 text-ink-muted/60" />
      )}
    </section>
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
