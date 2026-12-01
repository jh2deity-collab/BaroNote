"use client";

import { AnimatePresence, motion } from "framer-motion";
import { Download, Share, X } from "lucide-react";
import { useEffect, useState } from "react";

// Chromium (Android, desktop) fires this when the app can be installed; it is not available on iOS.
interface BeforeInstallPromptEvent extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

const DISMISS_KEY = "baronote.install.dismissed";

function isStandalone(): boolean {
  return window.matchMedia("(display-mode: standalone)").matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;
}

function isIos(): boolean {
  return /iPhone|iPad|iPod/.test(navigator.userAgent);
}

/** Install banner: a one-tap install on Android/Chrome, and step-by-step instructions on iPhone. */
export function InstallPrompt() {
  const [event, setEvent] = useState<BeforeInstallPromptEvent | null>(null);
  const [mode, setMode] = useState<"none" | "android" | "ios">("none");

  useEffect(() => {
    if (isStandalone() || localStorage.getItem(DISMISS_KEY)) return;
    if (isIos()) {
      setMode("ios");
      return;
    }
    const onPrompt = (e: Event) => {
      e.preventDefault();
      setEvent(e as BeforeInstallPromptEvent);
      setMode("android");
    };
    const onInstalled = () => setMode("none");
    window.addEventListener("beforeinstallprompt", onPrompt);
    window.addEventListener("appinstalled", onInstalled);
    return () => {
      window.removeEventListener("beforeinstallprompt", onPrompt);
      window.removeEventListener("appinstalled", onInstalled);
    };
  }, []);

  const dismiss = () => {
    localStorage.setItem(DISMISS_KEY, "1");
    setMode("none");
  };

  const install = async () => {
    if (!event) return;
    await event.prompt();
    const choice = await event.userChoice;
    if (choice.outcome === "accepted") setMode("none");
    setEvent(null);
  };

  return (
    <AnimatePresence>
      {mode !== "none" && (
        <motion.div
          role="region"
          aria-label="앱 설치"
          initial={{ opacity: 0, y: 24 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: 24 }}
          className="fixed inset-x-4 bottom-[max(1rem,env(safe-area-inset-bottom))] z-50 mx-auto max-w-md"
        >
          <div className="flex items-start gap-3.5 rounded-2xl border border-white/10 bg-surface/90 p-4 shadow-2xl shadow-black/60 backdrop-blur-xl">
            <div className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-gradient-to-br from-sky-400 via-indigo-400 to-fuchsia-500 text-white">
              {mode === "android" ? <Download className="h-5 w-5" /> : <Share className="h-5 w-5" />}
            </div>
            <div className="min-w-0 flex-1">
              <p className="text-sm font-semibold text-ink">BaroNote를 홈 화면에 설치</p>
              {mode === "android" ? (
                <p className="mt-1 text-xs leading-relaxed text-ink-muted">앱처럼 바로 실행되고, 전체 화면으로 녹음할 수 있습니다.</p>
              ) : (
                <p className="mt-1 text-xs leading-relaxed text-ink-muted">
                  Safari 하단의 <span className="text-ink">공유</span> 버튼을 누른 뒤 <span className="text-ink">홈 화면에 추가</span>를 선택하세요.
                </p>
              )}
              {mode === "android" && (
                <button
                  onClick={install}
                  className="mt-3 h-9 rounded-lg bg-gradient-to-r from-sky-400 via-indigo-400 to-fuchsia-500 px-4 text-xs font-semibold text-white shadow-[0_8px_20px_-10px_rgba(129,140,248,0.9)] transition active:scale-[0.98]"
                >
                  설치하기
                </button>
              )}
            </div>
            <button onClick={dismiss} className="text-ink-muted transition hover:text-ink" aria-label="설치 안내 닫기">
              <X className="h-4 w-4" />
            </button>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
