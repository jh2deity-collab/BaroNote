"use client";

import { AnimatePresence, motion } from "framer-motion";
import { Loader2, RefreshCw, Smartphone, Trash2, Wifi, X } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import QRCode from "qrcode";
import { api } from "@/lib/api";
import { toast } from "@/lib/toast";
import type { PairedPhone } from "@/lib/types";
import { formatWhen, parseApiDate } from "@/lib/utils";
import { createPortal } from "react-dom";
import { Button } from "./ui/button";

// The phone must use HTTPS to access the microphone, so pairing points at the HTTPS dev port (see BaroNote-Mobile.vbs).
const MOBILE_PORT = process.env.NEXT_PUBLIC_MOBILE_PORT ?? "3443";

interface Pairing {
  code: string;
  expires_at: string;
  addresses: string[];
}

function errorText(e: unknown) {
  return e instanceof Error ? e.message : String(e);
}

export function MobilePairing() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button variant="outline" size="md" onClick={() => setOpen(true)} className="h-9 rounded-lg">
        <Smartphone className="h-4 w-4" /> 휴대폰 연결
      </Button>
      <AnimatePresence>{open && <PairingPanel key="pairing" onClose={() => setOpen(false)} />}</AnimatePresence>
    </>
  );
}

function PairingPanel({ onClose }: { onClose: () => void }) {
  const [pairing, setPairing] = useState<Pairing | null>(null);
  const [address, setAddress] = useState<string | null>(null);
  const [qr, setQr] = useState<string | null>(null);
  const [phones, setPhones] = useState<PairedPhone[] | null>(null);
  const [now, setNow] = useState(Date.now());
  const [busy, setBusy] = useState(false);

  const createCode = async () => {
    setBusy(true);
    try {
      const p = await api.pairingCode();
      setPairing(p);
      setAddress((current) => (current && p.addresses.includes(current) ? current : p.addresses[0] ?? null));
    } catch (e) {
      toast.error(`연결 코드를 만들지 못했습니다: ${errorText(e)}`);
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    void createCode();
    const refresh = () => api.listDevices().then(setPhones).catch(() => setPhones([]));
    refresh();
    const poll = window.setInterval(refresh, 4000);
    const tick = window.setInterval(() => setNow(Date.now()), 1000);
    return () => {
      window.clearInterval(poll);
      window.clearInterval(tick);
    };
  }, []);

  const url = useMemo(() => {
    if (!pairing || !address) return null;
    return `https://${address}:${MOBILE_PORT}/mobile?pair=${pairing.code}`;
  }, [pairing, address]);

  useEffect(() => {
    if (!url) return setQr(null);
    QRCode.toDataURL(url, { width: 232, margin: 1, color: { dark: "#09090B", light: "#FAFAFA" } })
      .then(setQr)
      .catch(() => setQr(null));
  }, [url]);

  const expiresMs = pairing ? parseApiDate(pairing.expires_at).getTime() : 0;
  const expired = pairing ? expiresMs <= now : false;
  const secondsLeft = pairing ? Math.max(0, Math.round((expiresMs - now) / 1000)) : 0;

  const unpair = async (id: string) => {
    try {
      await api.unpairDevice(id);
      setPhones((list) => (list ?? []).filter((p) => p.id !== id));
      toast.success("휴대폰 연결을 해제했습니다.");
    } catch (e) {
      toast.error(errorText(e));
    }
  };

  // Rendered into <body>: the page header uses backdrop-blur, which would otherwise trap a fixed overlay inside it.
  return createPortal(
    <motion.div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      onClick={onClose}
    >
      <motion.div
        role="dialog"
        aria-label="휴대폰 연결"
        className="grid w-full max-w-3xl gap-6 rounded-2xl border border-line bg-surface p-6 shadow-2xl shadow-black/60 md:grid-cols-[auto_1fr]"
        initial={{ y: 10, scale: 0.98 }}
        animate={{ y: 0, scale: 1 }}
        exit={{ y: 10, scale: 0.98 }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex flex-col items-center gap-4">
          <div className="grid h-[248px] w-[248px] place-items-center overflow-hidden rounded-2xl bg-[#FAFAFA]">
            {qr && !expired ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={qr} alt="휴대폰으로 스캔할 연결 QR 코드" className="h-[232px] w-[232px]" />
            ) : (
              <Loader2 className="h-6 w-6 animate-spin text-ink-muted" />
            )}
          </div>
          <p className="text-center text-xs text-ink-muted">
            {expired ? "코드가 만료되었습니다" : `${Math.floor(secondsLeft / 60)}:${String(secondsLeft % 60).padStart(2, "0")} 후 만료`}
          </p>
        </div>

        <div className="flex min-w-0 flex-col gap-5">
          <div className="flex items-start justify-between gap-4">
            <div>
              <h2 className="text-lg font-semibold tracking-tight">휴대폰으로 녹음 연결</h2>
              <p className="mt-1 text-sm leading-relaxed text-ink-muted">
                휴대폰 카메라로 QR을 스캔하거나 아래 코드를 입력하세요. 한 번 연결하면 녹음은 자동으로 이 화면에 올라옵니다.
              </p>
            </div>
            <button onClick={onClose} className="text-ink-muted transition hover:text-ink" aria-label="닫기">
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="flex items-center justify-between gap-4 rounded-xl border border-line bg-obsidian/60 px-5 py-4">
            <div>
              <p className="text-[11px] uppercase tracking-wider text-ink-muted">연결 코드</p>
              <p className="mt-1 font-mono text-3xl tracking-[0.35em] text-ink">{pairing?.code ?? "------"}</p>
            </div>
            <Button variant="ghost" size="sm" onClick={createCode} disabled={busy}>
              {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />}
              새 코드
            </Button>
          </div>

          <div>
            <p className="mb-2 flex items-center gap-1.5 text-[11px] uppercase tracking-wider text-ink-muted">
              <Wifi className="h-3.5 w-3.5" /> 이 컴퓨터의 주소
            </p>
            {pairing && pairing.addresses.length > 0 ? (
              <div className="flex flex-wrap gap-2">
                {pairing.addresses.map((a) => (
                  <button
                    key={a}
                    onClick={() => setAddress(a)}
                    className={
                      "rounded-lg border px-3 py-1.5 font-mono text-xs transition " +
                      (a === address ? "border-accent-cyan/60 text-accent-cyan" : "border-line text-ink-muted hover:text-ink")
                    }
                  >
                    {a}
                  </button>
                ))}
              </div>
            ) : (
              <p className="text-xs leading-relaxed text-amber-200">
                같은 Wi-Fi 주소를 찾지 못했습니다. 휴대폰과 컴퓨터가 같은 네트워크에 있는지 확인하고 BaroNote-Mobile.vbs로 실행하세요.
              </p>
            )}
            {url && <p className="mt-3 break-all font-mono text-[11px] text-ink-muted">{url}</p>}
          </div>

          <div className="border-t border-line pt-4">
            <p className="mb-3 text-[11px] uppercase tracking-wider text-ink-muted">연결된 휴대폰</p>
            {phones === null && <p className="text-xs text-ink-muted">불러오는 중…</p>}
            {phones?.length === 0 && <p className="text-xs text-ink-muted">아직 연결된 휴대폰이 없습니다.</p>}
            <ul className="space-y-2">
              {phones?.map((p) => (
                <li key={p.id} className="flex items-center justify-between gap-3 rounded-xl border border-line bg-obsidian/50 px-4 py-3">
                  <div className="min-w-0">
                    <p className="truncate text-sm text-ink">{p.name}</p>
                    <p className="text-[11px] text-ink-muted">
                      {p.last_seen_at ? `마지막 동기화 ${formatWhen(p.last_seen_at)}` : "연결됨"}
                    </p>
                  </div>
                  <button
                    onClick={() => unpair(p.id)}
                    className="flex shrink-0 items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs text-red-300 transition hover:bg-red-500/10"
                  >
                    <Trash2 className="h-3.5 w-3.5" /> 해제
                  </button>
                </li>
              ))}
            </ul>
          </div>
        </div>
      </motion.div>
    </motion.div>,
    document.body,
  );
}
