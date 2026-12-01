"use client";

import { motion } from "framer-motion";
import { Check, Copy, Download, Share, Smartphone } from "lucide-react";
import QRCode from "qrcode";
import { useEffect, useState } from "react";
import { PageHeader } from "@/components/PageHeader";
import { Card, CardTitle } from "@/components/ui/card";
import { toast } from "@/lib/toast";

const BASE_PATH = process.env.NEXT_PUBLIC_BASE_PATH ?? "";

/** Install guide: a QR code to the phone app plus the steps for Android and iPhone. */
export default function InstallPage() {
  const [appUrl, setAppUrl] = useState("");
  const [qr, setQr] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    const url = `${window.location.origin}${BASE_PATH}/mobile/`;
    setAppUrl(url);
    QRCode.toDataURL(url, { width: 240, margin: 1, color: { dark: "#09090B", light: "#FAFAFA" } })
      .then(setQr)
      .catch(() => setQr(null));
  }, []);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(appUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      toast.error("주소를 복사하지 못했습니다. 직접 선택해서 복사하세요.");
    }
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      <PageHeader eyebrow="Install" title="휴대폰에 BaroNote 설치" subtitle="QR 코드를 스캔하거나 주소를 열어 홈 화면에 추가하세요." />

      <div className="flex-1 overflow-y-auto px-8 py-8">
        <div className="mx-auto grid max-w-4xl gap-6 md:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
          <Card className="flex flex-col items-center gap-5 p-8 text-center">
            <div className="grid h-[256px] w-[256px] place-items-center overflow-hidden rounded-2xl bg-[#FAFAFA] shadow-[0_24px_60px_-24px_rgba(129,140,248,0.6)]">
              {qr ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={qr} alt="BaroNote 휴대폰 앱 QR 코드" className="h-[240px] w-[240px]" />
              ) : (
                <Smartphone className="h-8 w-8 text-ink-muted" />
              )}
            </div>
            <div>
              <p className="text-sm font-medium text-ink">휴대폰 카메라로 스캔</p>
              <p className="mt-1 text-xs text-ink-muted">스캔하면 휴대폰 앱 화면이 열립니다.</p>
            </div>
            <div className="flex w-full max-w-sm items-center gap-2 rounded-xl border border-line bg-obsidian/70 p-2 pl-4">
              <span className="min-w-0 flex-1 truncate text-left font-mono text-[11px] text-ink-muted">{appUrl || "…"}</span>
              <button
                onClick={copy}
                className="flex h-8 shrink-0 items-center gap-1.5 rounded-lg border border-line px-3 text-xs text-ink-muted transition hover:border-accent-cyan/40 hover:text-ink"
              >
                {copied ? <Check className="h-3.5 w-3.5 text-emerald-300" /> : <Copy className="h-3.5 w-3.5" />}
                {copied ? "복사됨" : "복사"}
              </button>
            </div>
          </Card>

          <div className="flex flex-col gap-5">
            <Card className="p-6">
              <div className="flex items-center gap-3">
                <div className="grid h-9 w-9 place-items-center rounded-xl bg-emerald-400/15 text-emerald-300 ring-1 ring-emerald-400/25">
                  <Download className="h-4 w-4" />
                </div>
                <CardTitle>Android (Chrome)</CardTitle>
              </div>
              <ol className="mt-4 space-y-3 text-sm leading-relaxed text-ink">
                <Step n={1}>위 주소를 Chrome으로 엽니다.</Step>
                <Step n={2}>화면 하단의 <span className="text-accent-cyan">앱 설치</span> 안내에서 <span className="text-accent-cyan">설치하기</span>를 누릅니다.</Step>
                <Step n={3}>홈 화면에 생긴 BaroNote 아이콘으로 실행합니다.</Step>
              </ol>
            </Card>

            <Card className="p-6">
              <div className="flex items-center gap-3">
                <div className="grid h-9 w-9 place-items-center rounded-xl bg-sky-400/15 text-sky-300 ring-1 ring-sky-400/25">
                  <Share className="h-4 w-4" />
                </div>
                <CardTitle>iPhone (Safari)</CardTitle>
              </div>
              <ol className="mt-4 space-y-3 text-sm leading-relaxed text-ink">
                <Step n={1}>위 주소를 Safari로 엽니다.</Step>
                <Step n={2}>하단의 <span className="text-accent-cyan">공유</span> 버튼을 누릅니다.</Step>
                <Step n={3}><span className="text-accent-cyan">홈 화면에 추가</span>를 선택합니다.</Step>
              </ol>
            </Card>

            <Card className="border-accent-indigo/25 bg-accent-indigo/[0.06] p-5">
              <p className="text-xs leading-relaxed text-ink-muted">
                <span className="font-medium text-ink">처음 연결할 때:</span> 휴대폰 앱의 <span className="text-ink">서버 주소</span>에 녹음을 받을
                BaroNote 서버의 HTTPS 주소를 입력하고, 데스크톱에 표시된 6자리 연결 코드를 입력하세요.
              </p>
            </Card>
          </div>
        </div>
      </div>
    </div>
  );
}

function Step({ n, children }: { n: number; children: React.ReactNode }) {
  return (
    <motion.li initial={{ opacity: 0, x: -6 }} animate={{ opacity: 1, x: 0 }} transition={{ delay: n * 0.06 }} className="flex gap-3">
      <span className="grid h-5 w-5 shrink-0 place-items-center rounded-full bg-gradient-to-br from-sky-400 to-fuchsia-500 text-[10px] font-semibold text-white">{n}</span>
      <span>{children}</span>
    </motion.li>
  );
}
