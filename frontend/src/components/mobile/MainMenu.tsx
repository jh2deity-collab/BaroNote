"use client";

import { AnimatePresence, motion } from "framer-motion";
import { AudioLines, Mic, MessageSquareText, Phone, X } from "lucide-react";
import { createPortal } from "react-dom";
import { useEffect } from "react";

const ITEMS = [
  { key: "record", title: "녹음", hint: "새 녹음 시작", Icon: Mic, tone: "from-sky-400 to-indigo-400" },
  { key: "transcript", title: "녹취", hint: "실시간 받아 적기와 지난 기록", Icon: MessageSquareText, tone: "from-amber-300 to-rose-400" },
  { key: "library", title: "내 녹음", hint: "저장된 녹음 보기와 재생", Icon: AudioLines, tone: "from-fuchsia-400 to-indigo-400" },
  { key: "auto-call", title: "통화 자동 녹음", hint: "켜기와 끄기 설정", Icon: Phone, tone: "from-emerald-300 to-cyan-400" },
] as const;

export type MenuTarget = (typeof ITEMS)[number]["key"];

/** Main menu: opened by tapping the BaroNote mark in the header. Slides in from the left. */
export function MainMenu({
  open,
  onClose,
  onNavigate,
}: {
  open: boolean;
  onClose: () => void;
  onNavigate: (target: MenuTarget) => void;
}) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (typeof document === "undefined") return null;

  return createPortal(
    <AnimatePresence>
      {open && (
        <motion.div
          key="menu-backdrop"
          className="fixed inset-0 z-[80] bg-black/55 backdrop-blur-[2px]"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          onClick={onClose}
        >
          <motion.nav
            role="dialog"
            aria-modal="true"
            aria-label="메인 메뉴"
            onClick={(e) => e.stopPropagation()}
            initial={{ x: -320 }}
            animate={{ x: 0 }}
            exit={{ x: -320 }}
            transition={{ type: "spring", damping: 30, stiffness: 300 }}
            className="flex h-full w-[82%] max-w-xs flex-col border-r border-white/[0.07] bg-obsidian/95 px-5 pb-[max(1.5rem,env(safe-area-inset-bottom))] pt-[max(1.25rem,env(safe-area-inset-top))] text-ink shadow-2xl"
          >
            <div className="flex items-center justify-between">
              <div>
                <p className="text-[11px] uppercase tracking-[0.2em] text-accent-cyan/80">Menu</p>
                <p className="mt-1 text-lg font-semibold tracking-tight">메인 메뉴</p>
              </div>
              <button
                onClick={onClose}
                aria-label="메뉴 닫기"
                className="grid h-9 w-9 place-items-center rounded-full border border-line text-ink-muted transition hover:text-ink"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <ul className="mt-8 space-y-2">
              {ITEMS.map(({ key, title, hint, Icon, tone }, i) => (
                <motion.li
                  key={key}
                  initial={{ opacity: 0, x: -10 }}
                  animate={{ opacity: 1, x: 0 }}
                  transition={{ delay: 0.05 + i * 0.05 }}
                >
                  <button
                    onClick={() => onNavigate(key)}
                    className="group flex w-full items-center gap-4 rounded-2xl border border-white/[0.06] bg-surface/70 p-3.5 text-left transition hover:border-white/[0.14] active:scale-[0.99]"
                  >
                    <span className={`grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-gradient-to-br ${tone} text-obsidian`}>
                      <Icon className="h-[18px] w-[18px]" />
                    </span>
                    <span className="min-w-0">
                      <span className="block text-sm font-medium text-ink">{title}</span>
                      <span className="block truncate text-[11px] text-ink-muted">{hint}</span>
                    </span>
                  </button>
                </motion.li>
              ))}
            </ul>

            <div className="mt-auto flex items-center gap-3 border-t border-white/[0.06] pt-5">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={`${process.env.NEXT_PUBLIC_BASE_PATH ?? ""}/brand.svg`} alt="" className="h-8 w-8 rounded-lg" />
              <div className="min-w-0 text-[11px] leading-relaxed text-ink-muted">
                <p className="text-ink">BaroNote 휴대폰 녹음</p>
                <p>MIT License · © 2026 SNPE.Inc</p>
              </div>
            </div>
          </motion.nav>
        </motion.div>
      )}
    </AnimatePresence>,
    document.body,
  );
}
