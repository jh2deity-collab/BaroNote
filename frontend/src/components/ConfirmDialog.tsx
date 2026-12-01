"use client";

import { AnimatePresence, motion } from "framer-motion";
import { AlertTriangle } from "lucide-react";
import { createPortal } from "react-dom";
import { useEffect } from "react";
import { Button } from "./ui/button";

interface Props {
  open: boolean;
  title: string;
  description?: string;
  confirmLabel?: string;
  danger?: boolean;
  busy?: boolean;
  onConfirm: () => void;
  onClose: () => void;
}

/** Modal confirmation for destructive actions. Rendered in <body> so page headers cannot trap it. */
export function ConfirmDialog({ open, title, description, confirmLabel = "확인", danger, busy, onConfirm, onClose }: Props) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (typeof document === "undefined") return null;
  return createPortal(
    <AnimatePresence>
      {open && (
        <motion.div
          className="fixed inset-0 z-[70] flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          onClick={onClose}
        >
          <motion.div
            role="alertdialog"
            aria-modal
            aria-label={title}
            className="w-full max-w-sm rounded-2xl border border-line bg-surface p-6 shadow-2xl shadow-black/60"
            initial={{ y: 8, scale: 0.97 }}
            animate={{ y: 0, scale: 1 }}
            exit={{ y: 8, scale: 0.97 }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start gap-3.5">
              <div
                className={
                  "grid h-9 w-9 shrink-0 place-items-center rounded-xl " +
                  (danger ? "bg-red-500/15 text-red-300" : "bg-accent-cyan/15 text-accent-cyan")
                }
              >
                <AlertTriangle className="h-4 w-4" />
              </div>
              <div>
                <h2 className="text-sm font-semibold text-ink">{title}</h2>
                {description && <p className="mt-1.5 text-xs leading-relaxed text-ink-muted">{description}</p>}
              </div>
            </div>
            <div className="mt-6 flex justify-end gap-2">
              <Button variant="ghost" size="sm" onClick={onClose} disabled={busy}>
                취소
              </Button>
              <Button
                size="sm"
                disabled={busy}
                onClick={onConfirm}
                className={danger ? "border border-red-500/40 bg-red-500/15 text-red-200 hover:bg-red-500/25" : undefined}
                variant={danger ? "danger" : "primary"}
              >
                {confirmLabel}
              </Button>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>,
    document.body,
  );
}
