"use client";

import { motion } from "framer-motion";
import { Check, Copy, Download, ExternalLink, Share, ShieldCheck, Smartphone } from "lucide-react";
import QRCode from "qrcode";
import { useEffect, useState } from "react";
import { PageHeader } from "@/components/PageHeader";
import { Card } from "@/components/ui/card";
import { toast } from "@/lib/toast";
import { cn } from "@/lib/utils";

const BASE_PATH = process.env.NEXT_PUBLIC_BASE_PATH ?? "";

// Latest Android build under fixed names, so these links never change between releases.
const RELEASES = "https://github.com/jh2deity-collab/BaroNote/releases";
const APK_URL = `${RELEASES}/latest/download/BaroNote.apk`;
const CHECKSUM_URL = `${RELEASES}/latest/download/BaroNote.apk.sha256`;
// The installer app: fetches the latest BaroNote, checks it, and opens the system installer.
const INSTALLER_URL = `${RELEASES}/latest/download/BaroNoteInstaller.apk`;

type Mode = "android" | "ios" | "kakao-android" | "kakao-ios" | "desktop";

/** Picks the install path that fits this device; KakaoTalk's in-app browser cannot install, so it hands off. */
function detect(): Mode {
  const ua = navigator.userAgent;
  const inKakao = /KAKAOTALK/i.test(ua);
  if (/Android/i.test(ua)) return inKakao ? "kakao-android" : "android";
  if (/iPhone|iPad|iPod/i.test(ua)) return inKakao ? "kakao-ios" : "ios";
  return "desktop";
}

/** Install guide: one primary action for the device in hand, verification, and the steps that follow. */
export default function InstallPage() {
  const [appUrl, setAppUrl] = useState("");
  const [qr, setQr] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [mode, setMode] = useState<Mode>("desktop");
  const [chromeIntent, setChromeIntent] = useState("");

  useEffect(() => {
    setMode(detect());
    setChromeIntent(`intent://${window.location.host}${window.location.pathname}#Intent;scheme=https;package=com.android.chrome;end`);
    const url = `${window.location.origin}${BASE_PATH}/install/`;
    setAppUrl(url);
    QRCode.toDataURL(url, { width: 240, margin: 1, color: { dark: "#09090B", light: "#FAFAFA" } })
      .then(setQr)
      .catch(() => setQr(null));
  }, []);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(appUrl);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      toast.error("주소를 복사하지 못했습니다. 직접 선택해서 복사하세요.");
    }
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      <PageHeader eyebrow="Install" title="BaroNote 설치" subtitle="링크를 열고 안내에 따라 한 번에 설치하세요." />

      <div className="flex-1 overflow-y-auto px-8 py-8">
        <div className="mx-auto grid max-w-5xl gap-6 md:grid-cols-[minmax(0,1.15fr)_minmax(0,0.85fr)]">
          {/* Primary: the install for this device */}
          <Card className="relative overflow-hidden border-white/[0.08] p-0">
            <div className="pointer-events-none absolute -right-24 -top-24 h-72 w-72 rounded-full bg-fuchsia-500/20 blur-3xl" />
            <div className="pointer-events-none absolute -bottom-24 -left-16 h-64 w-64 rounded-full bg-cyan-400/15 blur-3xl" />

            <div className="relative p-8">
              <div className="flex items-center gap-4">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={`${BASE_PATH}/brand.svg`} alt="" className="h-16 w-16 rounded-2xl shadow-xl shadow-indigo-500/30" />
                <div>
                  <p className="text-xl font-semibold tracking-tight text-ink">BaroNote</p>
                  <p className="text-xs text-ink-muted">휴대폰 녹음 · 자동 정리 · 데스크톱 받아쓰기</p>
                </div>
              </div>

              {mode === "android" && <AndroidInstall />}
              {mode === "kakao-android" && <KakaoAndroid href={chromeIntent} />}
              {mode === "ios" && <IosInstall />}
              {mode === "kakao-ios" && <KakaoIos />}
              {mode === "desktop" && <DesktopHint />}

              <div className="mt-8 flex items-center gap-2 border-t border-white/[0.06] pt-5 text-[11px] text-ink-muted">
                <ShieldCheck className="h-3.5 w-3.5 text-emerald-300" />
                <span>
                  다운로드 파일의 SHA-256 체크섬은{" "}
                  <a href={CHECKSUM_URL} className="text-accent-cyan underline-offset-2 hover:underline">
                    여기
                  </a>
                  에서 확인할 수 있습니다.
                </span>
              </div>
            </div>
          </Card>

          {/* Secondary: share to another phone */}
          <div className="flex flex-col gap-5">
            <Card className="flex flex-col items-center gap-4 p-6 text-center">
              <div className="grid h-[212px] w-[212px] place-items-center overflow-hidden rounded-2xl bg-[#FAFAFA] shadow-[0_24px_60px_-24px_rgba(129,140,248,0.6)]">
                {qr ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={qr} alt="BaroNote 설치 페이지 QR 코드" className="h-[200px] w-[200px]" />
                ) : (
                  <Smartphone className="h-8 w-8 text-ink-muted" />
                )}
              </div>
              <div>
                <p className="text-sm font-medium text-ink">다른 휴대폰으로 보내기</p>
                <p className="mt-1 text-xs text-ink-muted">카메라로 스캔하면 이 설치 페이지가 열립니다.</p>
              </div>
              <button
                onClick={copy}
                className="flex h-9 w-full max-w-xs items-center justify-center gap-2 rounded-xl border border-line text-xs text-ink-muted transition hover:border-accent-cyan/40 hover:text-ink"
              >
                {copied ? <Check className="h-3.5 w-3.5 text-emerald-300" /> : <Copy className="h-3.5 w-3.5" />}
                {copied ? "복사됨" : "설치 페이지 주소 복사"}
              </button>
            </Card>

            <Card className="p-5">
              <p className="text-xs leading-relaxed text-ink-muted">
                <span className="font-medium text-ink">설치가 막힐 때:</span> 안드로이드는 처음 설치할 때{" "}
                <span className="text-ink">출처를 알 수 없는 앱 허용</span>을 묻습니다. 허용 후 다시 열면 됩니다. 이미 설치된
                BaroNote는 같은 서명이면 덮어쓰기로 업데이트됩니다.
              </p>
            </Card>
          </div>
        </div>
      </div>
    </div>
  );
}

function AndroidInstall() {
  return (
    <div className="mt-7 space-y-6">
      <a
        href={INSTALLER_URL}
        download
        className="group flex h-14 w-full items-center justify-center gap-3 rounded-2xl bg-gradient-to-r from-emerald-300 via-cyan-300 to-sky-400 text-base font-semibold text-obsidian shadow-[0_18px_40px_-16px_rgba(52,211,153,0.9)] transition hover:brightness-105 active:scale-[0.98]"
      >
        <Download className="h-5 w-5 transition group-hover:-translate-y-0.5" />
        설치 프로그램 받기
      </a>
      <p className="text-center text-[11px] text-ink-muted">BaroNote 설치 프로그램 · 최신 버전을 받아 설치합니다</p>
      <Steps
        items={[
          { title: "설치 프로그램 받기", body: "버튼을 누르고 받은 BaroNoteInstaller.apk를 엽니다." },
          { title: "설치 권한 허용", body: "‘출처를 알 수 없는 앱 허용’을 켜고 다시 돌아옵니다." },
          { title: "BaroNote 받아서 설치", body: "설치 프로그램이 최신 BaroNote를 확인한 뒤 설치 창을 엽니다." },
        ]}
      />
      <a href={APK_URL} download className="block text-center text-xs text-ink-muted underline-offset-2 hover:text-ink hover:underline">
        설치 프로그램 없이 BaroNote.apk 직접 받기
      </a>
    </div>
  );
}

function KakaoAndroid({ href }: { href: string }) {
  return (
    <div className="mt-7 space-y-5">
      <div className="rounded-2xl border border-amber-400/25 bg-amber-400/10 p-4">
        <p className="text-sm font-medium text-amber-100">카카오톡 안에서는 설치할 수 없습니다</p>
        <p className="mt-1 text-xs leading-relaxed text-amber-100/80">기본 브라우저에서 열면 바로 설치 파일을 받을 수 있습니다.</p>
      </div>
      <a
        href={href}
        className="flex h-14 w-full items-center justify-center gap-3 rounded-2xl bg-gradient-to-r from-emerald-300 via-cyan-300 to-sky-400 text-base font-semibold text-obsidian shadow-[0_18px_40px_-16px_rgba(52,211,153,0.9)] transition active:scale-[0.98]"
      >
        <ExternalLink className="h-5 w-5" />
        기본 브라우저로 열기
      </a>
      <p className="text-center text-[11px] text-ink-muted">
        열리지 않으면 오른쪽 위 ⋮ 메뉴에서 <span className="text-ink">다른 브라우저로 열기</span>를 누르세요.
      </p>
    </div>
  );
}

function IosInstall() {
  return (
    <div className="mt-7 space-y-6">
      <div className="rounded-2xl border border-sky-400/20 bg-sky-400/10 p-4">
        <p className="text-sm font-medium text-sky-100">아이폰은 홈 화면에 추가해 앱처럼 씁니다</p>
        <p className="mt-1 text-xs leading-relaxed text-sky-100/80">Safari에서 열어야 추가할 수 있습니다.</p>
      </div>
      <Steps
        items={[
          { title: "Safari로 열기", body: "이 페이지가 Safari에서 열려 있는지 확인하세요." },
          { title: "공유", body: "하단의 공유 버튼을 누릅니다." },
          { title: "홈 화면에 추가", body: "‘홈 화면에 추가’를 선택하면 아이콘이 생깁니다." },
        ]}
        icon={Share}
      />
    </div>
  );
}

function KakaoIos() {
  return (
    <div className="mt-7 space-y-4">
      <div className="rounded-2xl border border-amber-400/25 bg-amber-400/10 p-4">
        <p className="text-sm font-medium text-amber-100">Safari에서 열어 주세요</p>
        <p className="mt-1 text-xs leading-relaxed text-amber-100/80">
          오른쪽 아래 ⋯ 메뉴에서 <span className="text-amber-50">Safari로 열기</span>를 누르면 홈 화면에 추가할 수 있습니다.
        </p>
      </div>
    </div>
  );
}

function DesktopHint() {
  return (
    <div className="mt-7 space-y-4">
      <p className="text-sm leading-relaxed text-ink-muted">
        휴대폰에서 이 주소를 열거나, 오른쪽 QR 코드를 스캔하세요. 안드로이드는 APK 파일로, 아이폰은 홈 화면 추가로 설치합니다.
      </p>
      <a
        href={APK_URL}
        download
        className={cn(
          "flex h-12 w-full items-center justify-center gap-2 rounded-2xl border border-line text-sm text-ink transition hover:border-accent-cyan/40",
        )}
      >
        <Download className="h-4 w-4" /> 안드로이드 APK 직접 받기
      </a>
    </div>
  );
}

function Steps({ items, icon: Icon }: { items: { title: string; body: string }[]; icon?: typeof Share }) {
  return (
    <ol className="space-y-4">
      {items.map((item, i) => (
        <motion.li
          key={item.title}
          initial={{ opacity: 0, x: -8 }}
          animate={{ opacity: 1, x: 0 }}
          transition={{ delay: 0.08 * (i + 1) }}
          className="flex gap-4"
        >
          <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-gradient-to-br from-sky-400 to-fuchsia-500 text-xs font-semibold text-white shadow-lg shadow-fuchsia-500/20">
            {Icon && i === 1 ? <Icon className="h-3.5 w-3.5" /> : i + 1}
          </span>
          <div>
            <p className="text-sm font-medium text-ink">{item.title}</p>
            <p className="mt-0.5 text-xs leading-relaxed text-ink-muted">{item.body}</p>
          </div>
        </motion.li>
      ))}
    </ol>
  );
}
