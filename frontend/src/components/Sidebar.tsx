"use client";

import { motion } from "framer-motion";
import { CalendarDays, Inbox, Mic, Plus, Search, UserRound, X } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useId, useState } from "react";
import { api } from "@/lib/api";
import type { Contact, Health } from "@/lib/types";
import { cn } from "@/lib/utils";
import { ContactForm } from "./ContactForm";
import { ConfirmDialog } from "./ConfirmDialog";
import { toast } from "@/lib/toast";

// Each workspace has its own colour so the sidebar reads at a glance.
const NAV = [
  { href: "/live", label: "라이브 캡처", en: "Live Capture", icon: Mic, color: "#FB7185" },
  { href: "/inbox", label: "받은 녹음", en: "Inbox", icon: Inbox, color: "#38BDF8" },
  { href: "/calendar", label: "캘린더 · 할 일", en: "Calendar & Tasks", icon: CalendarDays, color: "#34D399" },
  { href: "/search", label: "맥락 검색", en: "Context Search", icon: Search, color: "#A78BFA" },
];

// Gradient pairs for participant avatars, picked by name so each person keeps the same colour.
const AVATARS = [
  "from-rose-400 to-orange-300",
  "from-sky-400 to-indigo-400",
  "from-emerald-400 to-teal-300",
  "from-violet-400 to-fuchsia-400",
  "from-amber-300 to-rose-400",
];
const avatarFor = (name: string) => AVATARS[[...name].reduce((n, ch) => n + ch.charCodeAt(0), 0) % AVATARS.length];

/** BaroNote app mark: the same full-colour microphone-and-waveform design as the app icon. */
export function BrandMark({ className }: { className?: string }) {
  const id = useId();
  return (
    <svg viewBox="0 0 1024 1024" className={cn("h-9 w-9 drop-shadow-[0_4px_10px_rgba(99,102,241,0.45)]", className)} aria-hidden>
      <defs>
        <linearGradient id={`${id}-bg`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#22D3EE" />
          <stop offset="0.5" stopColor="#6366F1" />
          <stop offset="1" stopColor="#9333EA" />
        </linearGradient>
        <radialGradient id={`${id}-hl`} cx="0.28" cy="0.14" r="0.8">
          <stop offset="0" stopColor="#FFFFFF" stopOpacity="0.46" />
          <stop offset="1" stopColor="#FFFFFF" stopOpacity="0" />
        </radialGradient>
        <linearGradient id={`${id}-cap`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#FFFFFF" />
          <stop offset="1" stopColor="#DCE3FF" />
        </linearGradient>
      </defs>
      <rect width="1024" height="1024" rx="232" fill={`url(#${id}-bg)`} />
      <rect width="1024" height="1024" rx="232" fill={`url(#${id}-hl)`} />
      <rect x="6" y="6" width="1012" height="1012" rx="226" fill="none" stroke="#FFFFFF" strokeOpacity="0.2" strokeWidth="12" />
      <rect x="432" y="236" width="160" height="290" rx="80" fill={`url(#${id}-cap)`} />
      <path d="M352 452 Q352 650 512 650 Q672 650 672 452" fill="none" stroke="#FFFFFF" strokeWidth="34" strokeLinecap="round" />
      <line x1="512" y1="650" x2="512" y2="752" stroke="#FFFFFF" strokeWidth="34" strokeLinecap="round" />
      <line x1="418" y1="752" x2="606" y2="752" stroke="#FFFFFF" strokeWidth="34" strokeLinecap="round" />
      {[[200, 440, 120], [250, 400, 200], [300, 460, 80], [698, 460, 80], [748, 400, 200], [798, 440, 120]].map(([x, y, h]) => (
        <rect key={`${x}`} x={x} y={y} width="26" height={h} rx="13" fill="#FFFFFF" fillOpacity="0.78" />
      ))}
      <path d="M800 170 Q806 210 846 216 Q806 222 800 262 Q794 222 754 216 Q794 210 800 170Z" fill="#FFFFFF" />
    </svg>
  );
}

export function Sidebar({ onOpenSearch }: { onOpenSearch: () => void }) {
  const pathname = usePathname();
  const [contacts, setContacts] = useState<Contact[]>([]);
  const [health, setHealth] = useState<Health | null>(null);

  const [addOpen, setAddOpen] = useState(false);
  const [toRemove, setToRemove] = useState<Contact | null>(null);
  const [removing, setRemoving] = useState(false);
  const removeContact = async () => {
    if (!toRemove) return;
    setRemoving(true);
    try {
      await api.deleteContact(toRemove.id);
      setContacts((list) => list.filter((c) => c.id !== toRemove.id));
      toast.success(`${toRemove.name}님을 참여자에서 삭제했습니다.`);
      setToRemove(null);
    } catch (e) {
      toast.error(`삭제하지 못했습니다: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setRemoving(false);
    }
  };
  const loadContacts = () => api.listContacts().then(setContacts).catch(() => setContacts([]));

  useEffect(() => {
    loadContacts();
    api.health().then(setHealth).catch(() => setHealth(null));
  }, []);

  return (
    <aside className="relative flex w-64 shrink-0 flex-col border-r border-line bg-surface/50 backdrop-blur-xl">
      <div className="pointer-events-none absolute inset-x-0 top-0 h-40 bg-gradient-to-b from-accent-cyan/[0.06] to-transparent" />

      <Link href="/live" className="relative flex items-center gap-3 px-5 pb-5 pt-6">
        <BrandMark />
        <div className="leading-none">
          <p className="text-[15px] font-semibold tracking-tight">
            Baro<span className="bg-gradient-to-r from-accent-cyan to-accent-indigo bg-clip-text text-transparent">Note</span>
          </p>
          <p className="mt-1.5 text-[10.5px] tracking-wide text-ink-muted">통화 · 회의 인텔리전스</p>
        </div>
      </Link>

      <div className="relative px-4">
        <Link href="/live" className="group block">
          <motion.div
            whileHover={{ y: -1 }}
            whileTap={{ scale: 0.98 }}
            className="relative flex h-11 items-center justify-center gap-2.5 overflow-hidden rounded-xl bg-gradient-to-r from-accent-cyan via-accent-cyan to-accent-indigo text-[13px] font-semibold text-obsidian shadow-[0_8px_24px_-8px_rgba(56,189,248,0.6)]"
          >
            <span className="absolute inset-0 bg-gradient-to-t from-transparent to-white/25 opacity-0 transition group-hover:opacity-100" />
            <span className="relative flex h-2 w-2">
              <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-obsidian/50" />
              <span className="relative inline-flex h-2 w-2 rounded-full bg-obsidian" />
            </span>
            <span className="relative">라이브 세션 시작</span>
          </motion.div>
        </Link>
      </div>

      <nav className="relative mt-6 flex flex-col gap-0.5 px-3">
        <p className="mb-2 px-2 text-[10px] font-medium uppercase tracking-[0.18em] text-ink-muted/70">Workspace</p>
        {NAV.map(({ href, label, en, icon: Icon, color }) => {
          const active = pathname === href || pathname.startsWith(`${href}/`);
          return (
            <Link
              key={href}
              href={href}
              className={cn(
                "group relative flex items-center gap-3 rounded-lg px-3 py-2 text-[13px] transition-colors",
                active ? "text-ink" : "text-ink-muted hover:text-ink",
              )}
            >
              {active && (
                <motion.span
                  layoutId="nav-active"
                  className="absolute inset-0 rounded-lg border bg-white/[0.06]"
                  style={{ borderColor: `${color}55` }}
                  transition={{ type: "spring", stiffness: 420, damping: 34 }}
                />
              )}
              {active && (
                <motion.span
                  layoutId="nav-bar"
                  className="absolute -left-3 top-1/2 h-4 w-[3px] -translate-y-1/2 rounded-full"
                  style={{ backgroundColor: color }}
                  transition={{ type: "spring", stiffness: 420, damping: 34 }}
                />
              )}
              <Icon className="relative h-4 w-4 transition-colors" style={{ color: active ? color : undefined }} />
              <span className="relative flex-1">{label}</span>
              <span className="relative hidden text-[10px] text-ink-muted/60 group-hover:inline">{en}</span>
            </Link>
          );
        })}
        <button
          onClick={onOpenSearch}
          className="group mt-1 flex items-center justify-between gap-3 rounded-lg px-3 py-2 text-left text-[13px] text-ink-muted transition hover:text-ink"
        >
          <span className="flex items-center gap-3">
            <Search className="h-4 w-4 transition group-hover:text-accent-indigo" />
            자연어 검색
          </span>
          <kbd className="rounded-md border border-line bg-obsidian/60 px-1.5 py-px font-mono text-[10px] text-ink-muted">⌘K</kbd>
        </button>
      </nav>

      <div className="relative mt-7 flex min-h-0 flex-1 flex-col px-4">
        <div className="mb-2 flex items-center justify-between px-2">
          <p className="text-[10px] font-medium uppercase tracking-[0.18em] text-ink-muted/70">참여자</p>
          <button
            onClick={() => setAddOpen(true)}
            className="grid h-5 w-5 place-items-center rounded-md text-ink-muted transition hover:bg-white/[0.06] hover:text-accent-cyan"
            aria-label="참여자 추가"
            title="참여자 추가"
          >
            <Plus className="h-3.5 w-3.5" />
          </button>
        </div>
        <ul className="flex-1 space-y-0.5 overflow-y-auto pr-1">
          {contacts.map((c) => (
            <li key={c.id} className="group/contact relative">
            <Link
              href={`/search?q=${encodeURIComponent(c.name)}`}
              title={`${c.name}의 대화 찾기`}
              className="flex items-center gap-2.5 rounded-lg px-2 py-1.5 transition hover:bg-white/[0.03]"
            >
              <div className={cn("grid h-8 w-8 shrink-0 place-items-center rounded-full bg-gradient-to-br text-[11px] font-semibold text-white shadow-sm", avatarFor(c.name))}>
                {c.name.slice(0, 1) || <UserRound className="h-3.5 w-3.5" />}
              </div>
              <div className="min-w-0">
                <p className="truncate text-[13px] text-ink">{c.name}</p>
                <p className="truncate text-[11px] text-ink-muted">{c.organization ?? c.role ?? ""}</p>
              </div>
            </Link>
            <button
              onClick={() => setToRemove(c)}
              aria-label={`${c.name} 삭제`}
              title="참여자 삭제"
              className="absolute right-1.5 top-1/2 grid h-6 w-6 -translate-y-1/2 place-items-center rounded-md text-ink-muted opacity-0 transition hover:bg-red-500/10 hover:text-red-300 group-hover/contact:opacity-100 focus-visible:opacity-100"
            >
              <X className="h-3 w-3" />
            </button>
            </li>
          ))}
          {contacts.length === 0 && <li className="px-2 text-xs text-ink-muted">등록된 참여자가 없습니다</li>}
        </ul>
      </div>

      <div className="relative p-3">
        {(() => {
          const info = !health
            ? { title: "백엔드 오프라인", desc: "BaroNote.vbs로 앱을 다시 실행하세요", dot: "bg-red-500" }
            : health.mode === "cloud"
              ? { title: "클라우드 모드", desc: "Deepgram · OpenAI 연결됨", dot: "bg-emerald-400" }
              : health.mode === "hybrid"
                ? { title: "하이브리드 모드", desc: "브라우저 인식 · OpenAI 분석", dot: "bg-accent-cyan" }
                : { title: "오프라인 모드", desc: "키 없이 사용 중 · 로컬 분석", dot: "bg-accent-indigo" };
          return (
            <div className="rounded-xl border border-line bg-obsidian/60 p-3.5">
              <div className="flex items-center gap-2.5">
                <span className="relative flex h-2 w-2">
                  <span className={cn("absolute inline-flex h-full w-full animate-ping rounded-full opacity-40", info.dot)} />
                  <span className={cn("relative inline-flex h-2 w-2 rounded-full", info.dot)} />
                </span>
                <p className="text-xs font-medium text-ink">{info.title}</p>
              </div>
              <p className="mt-1.5 text-[11px] leading-relaxed text-ink-muted">{info.desc}</p>
            </div>
          );
        })()}
      </div>
      <p className="px-5 pb-4 text-center text-[10px] tracking-wide text-ink-muted/50">© 2026 SNPE.Inc</p>
      <ContactForm open={addOpen} onClose={() => setAddOpen(false)} onCreated={loadContacts} />
      <ConfirmDialog
        open={toRemove !== null}
        title="참여자를 삭제할까요?"
        description={toRemove ? `${toRemove.name}님의 연락처 정보가 삭제됩니다. 이미 저장된 녹음의 참여자 이름은 그대로 남습니다.` : undefined}
        confirmLabel="삭제"
        danger
        busy={removing}
        onConfirm={removeContact}
        onClose={() => !removing && setToRemove(null)}
      />
    </aside>
  );
}
