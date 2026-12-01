"use client";

import { motion } from "framer-motion";
import { Link2, Loader2, Monitor, X } from "lucide-react";
import { createPortal } from "react-dom";
import { useEffect, useState } from "react";
import { pairDesktop, type DesktopLink } from "@/lib/desktop";
import { cn } from "@/lib/utils";

const DEFAULT_NAME = () => {
  const ua = typeof navigator === "undefined" ? "" : navigator.userAgent;
  if (/Android/.test(ua)) return "Android 휴대폰";
  if (/iPhone|iPad/.test(ua)) return "iPhone";
  return "모바일";
};

/** Connects the phone to the BaroNote desktop on the same Wi-Fi with the 6-digit code shown there. */
export function DesktopSheet({
  open,
  onClose,
  onConnected,
}: {
  open: boolean;
  onClose: () => void;
  onConnected: (link: DesktopLink) => void;
}) {
  const [address, setAddress] = useState("");
  const [code, setCode] = useState("");
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setError(null);
    setName(DEFAULT_NAME());
    setCode("");
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open || typeof document === "undefined") return null;

  const submit = async () => {
    setError(null);
    if (!/^\d{6}$/.test(code)) return setError("데스크톱에 표시된 6자리 코드를 입력하세요.");
    setBusy(true);
    try {
      const link = await pairDesktop(address, code, name);
      onConnected(link);
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return createPortal(
    <motion.div
      className="fixed inset-0 z-[70] flex items-end justify-center bg-black/60 backdrop-blur-sm"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      onClick={onClose}
    >
      <motion.div
        role="dialog"
        aria-modal="true"
        aria-label="데스크톱 연결"
        onClick={(e) => e.stopPropagation()}
        initial={{ y: 48, opacity: 0 }}
        animate={{ y: 0, opacity: 1 }}
        transition={{ type: "spring", damping: 28, stiffness: 320 }}
        className="relative max-h-[90dvh] w-full max-w-md overflow-y-auto rounded-t-3xl border-t border-line bg-obsidian p-6 pb-[max(1.5rem,env(safe-area-inset-bottom))] text-ink shadow-2xl"
      >
        <button
          onClick={onClose}
          aria-label="닫기"
          className="absolute right-4 top-4 grid h-9 w-9 place-items-center rounded-full text-ink-muted hover:bg-white/5 hover:text-ink"
        >
          <X className="h-4 w-4" />
        </button>

        <div className="flex items-center gap-3">
          <div className="grid h-10 w-10 place-items-center rounded-2xl bg-gradient-to-br from-amber-300 to-rose-400">
            <Monitor className="h-5 w-5 text-obsidian" />
          </div>
          <div>
            <h2 className="text-lg font-semibold tracking-tight">데스크톱에서 받아쓰기</h2>
            <p className="text-xs text-ink-muted">더 정확한 받아쓰기를 위해 데스크톱 BaroNote에 연결합니다</p>
          </div>
        </div>

        <div className="mt-6 space-y-4">
          <label className="block">
            <span className="text-xs text-ink-muted">데스크톱 주소 (같은 Wi-Fi)</span>
            <input
              inputMode="url"
              autoComplete="off"
              value={address}
              onChange={(e) => setAddress(e.target.value)}
              placeholder="192.168.0.10:8000"
              className="mt-2 h-12 w-full rounded-xl border border-line bg-surface px-4 font-mono text-sm text-ink placeholder:text-ink-muted/50 focus:border-accent-cyan/60 focus:outline-none"
            />
          </label>
          <label className="block">
            <span className="text-xs text-ink-muted">연결 코드 (데스크톱 화면의 6자리)</span>
            <input
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={6}
              value={code}
              onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))}
              placeholder="000000"
              className="mt-2 h-14 w-full rounded-2xl border border-line bg-surface text-center font-mono text-2xl tracking-[0.5em] text-ink placeholder:text-ink-muted/30 focus:border-accent-cyan/60 focus:outline-none focus:ring-4 focus:ring-accent-cyan/15"
            />
          </label>
          <label className="block">
            <span className="text-xs text-ink-muted">기기 이름</span>
            <input
              value={name}
              maxLength={100}
              onChange={(e) => setName(e.target.value)}
              className="mt-2 h-12 w-full rounded-xl border border-line bg-surface px-4 text-sm text-ink focus:border-accent-cyan/60 focus:outline-none"
            />
          </label>

          <p className="rounded-xl border border-amber-400/25 bg-amber-400/10 p-3 text-[11px] leading-relaxed text-amber-100">
            같은 Wi-Fi에서만 사용하세요. 이 연결은 암호화되지 않으므로, 공용 Wi-Fi에서는 연결하지 마세요.
          </p>

          {error && <p className="rounded-xl border border-red-500/30 bg-red-500/10 p-3 text-xs text-red-200">{error}</p>}

          <button
            onClick={submit}
            disabled={busy || code.length !== 6 || !address.trim()}
            className={cn(
              "flex h-14 w-full items-center justify-center gap-2 rounded-2xl bg-gradient-to-r from-amber-300 to-rose-400 text-base font-semibold text-obsidian transition active:scale-[0.98] disabled:opacity-40",
            )}
          >
            {busy ? <Loader2 className="h-5 w-5 animate-spin" /> : <Link2 className="h-5 w-5" />}
            연결하기
          </button>
        </div>
      </motion.div>
    </motion.div>,
    document.body,
  );
}
