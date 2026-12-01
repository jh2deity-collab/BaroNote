"use client";

import { AnimatePresence, motion } from "framer-motion";
import { Loader2, UserPlus, X } from "lucide-react";
import { createPortal } from "react-dom";
import { useEffect, useState } from "react";
import { api } from "@/lib/api";
import { toast } from "@/lib/toast";
import { Button } from "./ui/button";

interface Props {
  open: boolean;
  onClose: () => void;
  onCreated: () => void;
}

const FIELD = "h-10 w-full rounded-lg border border-line bg-obsidian/70 px-3 text-sm text-ink placeholder:text-ink-muted/50 focus:border-accent-cyan/60 focus:outline-none";

/** Add a participant so calls can be linked to them and found by name. */
export function ContactForm({ open, onClose, onCreated }: Props) {
  const [name, setName] = useState("");
  const [organization, setOrganization] = useState("");
  const [role, setRole] = useState("");
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  const reset = () => {
    setName("");
    setOrganization("");
    setRole("");
    setEmail("");
    setError(null);
  };

  const submit = async () => {
    const trimmed = name.trim();
    if (!trimmed) return setError("이름을 입력하세요.");
    if (email && !/^\S+@\S+\.\S+$/.test(email)) return setError("이메일 형식을 확인하세요.");
    setBusy(true);
    setError(null);
    try {
      await api.createContact({
        name: trimmed,
        organization: organization.trim() || null,
        role: role.trim() || null,
        email: email.trim() || null,
      });
      toast.success(`${trimmed}님을 참여자에 추가했습니다.`);
      reset();
      onCreated();
      onClose();
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      setError(message);
    } finally {
      setBusy(false);
    }
  };

  if (typeof document === "undefined") return null;
  return createPortal(
    <AnimatePresence>
      {open && (
        <motion.div
          className="fixed inset-0 z-[70] flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          onClick={() => !busy && onClose()}
        >
          <motion.div
            role="dialog"
            aria-label="참여자 추가"
            className="w-full max-w-md rounded-2xl border border-line bg-surface p-6 shadow-2xl shadow-black/60"
            initial={{ y: 8, scale: 0.97 }}
            animate={{ y: 0, scale: 1 }}
            exit={{ y: 8, scale: 0.97 }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between">
              <div className="flex items-center gap-3">
                <div className="grid h-9 w-9 place-items-center rounded-xl bg-accent-indigo/15 text-accent-indigo">
                  <UserPlus className="h-4 w-4" />
                </div>
                <div>
                  <h2 className="text-sm font-semibold text-ink">참여자 추가</h2>
                  <p className="text-xs text-ink-muted">이름으로 통화를 찾고, 이전 대화 맥락을 연결합니다.</p>
                </div>
              </div>
              <button onClick={onClose} className="text-ink-muted hover:text-ink" aria-label="닫기">
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-6 space-y-4">
              <label className="block space-y-1.5">
                <span className="text-xs text-ink-muted">이름 *</span>
                <input autoFocus value={name} maxLength={100} onChange={(e) => setName(e.target.value)} placeholder="예: 김민수" className={FIELD} />
              </label>
              <div className="grid grid-cols-2 gap-3">
                <label className="block space-y-1.5">
                  <span className="text-xs text-ink-muted">회사 · 소속</span>
                  <input value={organization} maxLength={120} onChange={(e) => setOrganization(e.target.value)} placeholder="예: Acme 물류" className={FIELD} />
                </label>
                <label className="block space-y-1.5">
                  <span className="text-xs text-ink-muted">직책</span>
                  <input value={role} maxLength={120} onChange={(e) => setRole(e.target.value)} placeholder="예: 구매팀 팀장" className={FIELD} />
                </label>
              </div>
              <label className="block space-y-1.5">
                <span className="text-xs text-ink-muted">이메일</span>
                <input type="email" value={email} maxLength={200} onChange={(e) => setEmail(e.target.value)} placeholder="name@company.com" className={FIELD} />
              </label>
              {error && <p className="text-xs text-red-300">{error}</p>}
            </div>

            <div className="mt-6 flex justify-end gap-2">
              <Button variant="ghost" size="sm" onClick={onClose} disabled={busy}>
                취소
              </Button>
              <Button variant="primary" size="sm" onClick={submit} disabled={busy || !name.trim()}>
                {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                추가
              </Button>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>,
    document.body,
  );
}
