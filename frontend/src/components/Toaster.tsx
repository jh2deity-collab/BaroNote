"use client";

import { AnimatePresence, motion } from "framer-motion";
import { AlertTriangle, CheckCircle2, Info, X } from "lucide-react";
import { useEffect, useState } from "react";
import { dismissToast, subscribeToasts, type ToastItem } from "@/lib/toast";
import { cn } from "@/lib/utils";

const ICON = {
  success: { Icon: CheckCircle2, tone: "text-emerald-400" },
  error: { Icon: AlertTriangle, tone: "text-red-400" },
  info: { Icon: Info, tone: "text-accent-cyan" },
} as const;

export function Toaster() {
  const [items, setItems] = useState<ToastItem[]>([]);

  useEffect(() => subscribeToasts(setItems), []);

  return (
    <div
      aria-live="polite"
      className="pointer-events-none fixed bottom-5 right-5 z-[60] flex w-[360px] flex-col gap-2"
    >
      <AnimatePresence initial={false}>
        {items.map((t) => {
          const { Icon, tone } = ICON[t.kind];
          return (
            <motion.div
              key={t.id}
              layout
              initial={{ opacity: 0, y: 12, scale: 0.98 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, x: 24, transition: { duration: 0.15 } }}
              className={cn(
                "pointer-events-auto flex items-start gap-3 rounded-xl border border-line bg-surface/95 px-4 py-3 shadow-2xl shadow-black/50 backdrop-blur-md",
              )}
              role="status"
            >
              <Icon className={cn("mt-0.5 h-4 w-4 shrink-0", tone)} />
              <p className="flex-1 text-[13px] leading-relaxed text-ink">{t.message}</p>
              <button
                onClick={() => dismissToast(t.id)}
                className="text-ink-muted transition hover:text-ink"
                aria-label="알림 닫기"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </motion.div>
          );
        })}
      </AnimatePresence>
    </div>
  );
}
