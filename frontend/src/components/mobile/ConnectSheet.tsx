"use client";

import { motion } from "framer-motion";
import { CheckCircle2, Link2, Loader2, LogOut, UploadCloud, X } from "lucide-react";
import { createPortal } from "react-dom";
import { useEffect, useState } from "react";
import { PAGES_BUILD, getServerAddress, setServerAddress } from "@/lib/api";
import { flushQueue, forgetDevice, pair, type PairedDevice } from "@/lib/device";

const DEFAULT_NAME = () => {
  const ua = typeof navigator === "undefined" ? "" : navigator.userAgent;
  if (/iPhone|iPad/.test(ua)) return "iPhone";
  if (/Android/.test(ua)) return "Android 휴대폰";
  return "모바일";
};

const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Server connection sheet. Opened from the header; the phone works without it. */
export function ConnectSheet({
  open,
  device,
  onClose,
  onChange,
}: {
  open: boolean;
  device: PairedDevice | null;
  onClose: () => void;
  onChange: (d: PairedDevice | null) => void;
}) {
  const [code, setCode] = useState("");
  const [name, setName] = useState("");
  const [server, setServer] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setError(null);
    setName(DEFAULT_NAME());
    setServer(getServerAddress());
    const preset = new URLSearchParams(window.location.search).get("pair");
    setCode(preset && /^\d{6}$/.test(preset) ? preset : "");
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
    if (PAGES_BUILD) {
      if (!/^https:\/\/\S+$/.test(server.trim())) return setError("서버 주소는 https:// 로 시작해야 합니다.");
      setServerAddress(server);
    }
    if (!/^\d{6}$/.test(code)) return setError("6자리 숫자 코드를 입력하세요.");
    setBusy(true);
    try {
      const paired = await pair(code, name);
      onChange(paired);
      void flushQueue();
      onClose();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  const disconnect = () => {
    if (!confirm("서버 연결을 해제할까요? 녹음은 이 휴대폰에 그대로 남습니다.")) return;
    forgetDevice();
    onChange(null);
  };

  return createPortal(
    <motion.div
      className="fixed inset-0 z-[60] flex items-end justify-center bg-black/60 backdrop-blur-sm"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      onClick={onClose}
    >
      <motion.div
        role="dialog"
        aria-modal="true"
        aria-label="서버 연결"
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
          <div className="grid h-10 w-10 place-items-center rounded-2xl bg-gradient-to-br from-sky-400 via-indigo-400 to-fuchsia-500">
            <Link2 className="h-5 w-5 text-obsidian" />
          </div>
          <div>
            <h2 className="text-lg font-semibold tracking-tight">{device ? "서버 연결됨" : "데스크톱 서버 연결"}</h2>
            <p className="text-xs text-ink-muted">녹음 자동 업로드와 분석에 쓰입니다</p>
          </div>
        </div>

        {device ? (
          <div className="mt-6 space-y-4">
            <div className="flex items-center gap-3 rounded-2xl border border-emerald-400/25 bg-emerald-400/10 p-4">
              <CheckCircle2 className="h-5 w-5 shrink-0 text-emerald-300" />
              <div className="min-w-0">
                <p className="truncate text-sm font-medium text-ink">{device.name}</p>
                {PAGES_BUILD && <p className="truncate font-mono text-[11px] text-ink-muted">{getServerAddress()}</p>}
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <button
                onClick={() => void flushQueue()}
                className="flex h-12 items-center justify-center gap-2 rounded-2xl border border-line bg-surface text-sm text-ink transition active:scale-[0.98]"
              >
                <UploadCloud className="h-4 w-4 text-accent-cyan" /> 지금 올리기
              </button>
              <button
                onClick={disconnect}
                className="flex h-12 items-center justify-center gap-2 rounded-2xl border border-red-400/25 bg-red-500/10 text-sm text-red-200 transition active:scale-[0.98]"
              >
                <LogOut className="h-4 w-4" /> 연결 해제
              </button>
            </div>
          </div>
        ) : (
          <div className="mt-6 space-y-4">
            {PAGES_BUILD && (
              <label className="block">
                <span className="text-xs text-ink-muted">서버 주소 (HTTPS)</span>
                <input
                  inputMode="url"
                  autoComplete="url"
                  value={server}
                  onChange={(e) => setServer(e.target.value)}
                  placeholder="https://내-서버-주소"
                  className="mt-2 h-12 w-full rounded-xl border border-line bg-surface px-4 text-sm text-ink placeholder:text-ink-muted/50 focus:border-accent-cyan/60 focus:outline-none"
                />
              </label>
            )}
            <label className="block">
              <span className="text-xs text-ink-muted">연결 코드 (데스크톱에 표시된 6자리)</span>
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
            {error && <p className="rounded-xl border border-red-500/30 bg-red-500/10 p-3 text-xs text-red-200">{error}</p>}
            <button
              onClick={submit}
              disabled={busy || code.length !== 6}
              className="flex h-14 w-full items-center justify-center gap-2 rounded-2xl bg-gradient-to-r from-sky-400 via-indigo-400 to-fuchsia-500 text-base font-semibold text-white shadow-[0_14px_34px_-14px_rgba(129,140,248,0.9)] transition active:scale-[0.98] disabled:opacity-40"
            >
              {busy && <Loader2 className="h-5 w-5 animate-spin" />}
              연결하기
            </button>
          </div>
        )}
      </motion.div>
    </motion.div>,
    document.body,
  );
}
