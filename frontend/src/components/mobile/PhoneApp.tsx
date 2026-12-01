"use client";

import { motion } from "framer-motion";
import { CheckCircle2, CloudOff, HardDrive, Link2, Loader2, LogOut, Mic, Pause, Play, RefreshCw, Settings, Square, Trash2, UploadCloud, X } from "lucide-react";
import { createPortal } from "react-dom";
import { useEffect, useRef, useState } from "react";
import { Waveform } from "@/components/Waveform";
import { InstallPrompt } from "@/components/mobile/InstallPrompt";
import { PAGES_BUILD, getServerAddress, setServerAddress } from "@/lib/api";
import { getRecognitionCtor, recognitionErrorMessage, type RecognitionEvent, type SpeechRecognitionLike } from "@/lib/speech";
import { flushQueue, forgetDevice, loadDevice, pair, startSync, subscribeSync, type PairedDevice, type SyncState } from "@/lib/device";
import { phoneStore, type PendingRecording } from "@/lib/phone-store";
import { cn, formatClock } from "@/lib/utils";

// The phone app works on its own: recording and the local library never need a server.
// Connecting to a BaroNote server is optional and lives in the settings sheet.

const DEFAULT_NAME = () => {
  const ua = typeof navigator === "undefined" ? "" : navigator.userAgent;
  if (/iPhone|iPad/.test(ua)) return "iPhone";
  if (/Android/.test(ua)) return "Android 휴대폰";
  return "모바일";
};

function uuid(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) return crypto.randomUUID().replace(/-/g, "");
  return Array.from({ length: 4 }, () => Math.random().toString(16).slice(2, 10)).join("").slice(0, 32).padEnd(32, "0");
}

function pickMime(): string | undefined {
  const candidates = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4"];
  return candidates.find((m) => typeof MediaRecorder !== "undefined" && MediaRecorder.isTypeSupported(m));
}

function errorText(e: unknown) {
  return e instanceof Error ? e.message : String(e);
}

const formatRecorded = (iso: string) =>
  new Date(iso).toLocaleString("ko-KR", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" });

// Only the fields the list shows; used to avoid re-rendering (and restarting playback) on every poll.
const signature = (items: PendingRecording[]) =>
  items.map((i) => `${i.client_ref}:${i.uploaded_at ?? ""}:${i.last_error ?? ""}`).join("|");

/* ------------------------------------------------------------------ */
/* Connect sheet (optional server connection)                          */
/* ------------------------------------------------------------------ */
function ConnectSheet({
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
            <p className="text-xs text-ink-muted">선택 사항입니다</p>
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
            <p className="text-xs leading-relaxed text-ink-muted">
              녹음은 연결된 데스크톱으로 자동 업로드되어 요약과 할 일로 정리됩니다.
            </p>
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
            <p className="text-xs leading-relaxed text-ink-muted">
              연결하면 녹음이 데스크톱에 자동으로 올라가 요약과 할 일로 정리됩니다. 연결하지 않아도 녹음은 이 휴대폰에 저장됩니다.
            </p>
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

/* ------------------------------------------------------------------ */
/* Library row (local recordings: play and delete)                     */
/* ------------------------------------------------------------------ */
function LibraryRow({ item, connected, onDelete }: { item: PendingRecording; connected: boolean; onDelete: (item: PendingRecording) => void }) {
  const [open, setOpen] = useState(false);
  const [url, setUrl] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    const objectUrl = URL.createObjectURL(item.blob);
    setUrl(objectUrl);
    return () => URL.revokeObjectURL(objectUrl);
    // The blob is stable per recording; the list re-renders without changing it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, item.client_ref]);

  const sent = Boolean(item.uploaded_at);
  const state = sent
    ? { label: "데스크톱에 올림", tone: "text-emerald-300" }
    : item.last_error && connected
      ? { label: "재시도 대기", tone: "text-amber-200" }
      : connected
        ? { label: "올리는 중 대기", tone: "text-ink-muted" }
        : { label: "이 휴대폰에만 있음", tone: "text-ink-muted" };

  return (
    <li className="rounded-xl bg-obsidian/60">
      <div className="flex items-center gap-3 px-3 py-2.5">
        <button
          onClick={() => setOpen((v) => !v)}
          aria-label={open ? "일시정지" : "재생"}
          className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-gradient-to-br from-sky-400 to-fuchsia-500 text-obsidian"
        >
          {open ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4 translate-x-[1px]" />}
        </button>
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm text-ink">{item.title}</p>
          <p className="mt-0.5 truncate text-[11px] text-ink-muted">
            {formatRecorded(item.recorded_at)} · {formatClock(item.duration_sec)} · <span className={state.tone}>{state.label}</span>
          </p>
        </div>
        <button
          onClick={() => onDelete(item)}
          aria-label="녹음 삭제"
          className="grid h-8 w-8 shrink-0 place-items-center rounded-lg text-ink-muted transition hover:bg-white/5 hover:text-red-300"
        >
          <Trash2 className="h-4 w-4" />
        </button>
      </div>
      {open && url && (
        <div className="px-3 pb-3">
          {/* eslint-disable-next-line jsx-a11y/media-has-caption */}
          <audio controls autoPlay src={url} className="h-10 w-full" />
        </div>
      )}
    </li>
  );
}

/* ------------------------------------------------------------------ */
/* Recording (home screen)                                             */
/* ------------------------------------------------------------------ */
interface Phrase {
  id: number;
  text: string;
  start: number;
  end: number;
}

function RecordScreen({ device, onOpenConnect }: { device: PairedDevice | null; onOpenConnect: () => void }) {
  const connected = device !== null;
  const [recording, setRecording] = useState(false);
  const [title, setTitle] = useState("");
  const [elapsed, setElapsed] = useState(0);
  const [interim, setInterim] = useState("");
  const [phrases, setPhrases] = useState<Phrase[]>([]);
  const [analyser, setAnalyser] = useState<AnalyserNode | null>(null);
  const [library, setLibrary] = useState<PendingRecording[]>([]);
  const [sync, setSync] = useState<SyncState>({ online: true, syncing: false, pending: 0, lastError: null });
  const [error, setError] = useState<string | null>(null);
  const [liveText, setLiveText] = useState<boolean | null>(null);

  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const micRef = useRef<MediaStream | null>(null);
  const ctxRef = useRef<AudioContext | null>(null);
  const recogRef = useRef<SpeechRecognitionLike | null>(null);
  const runningRef = useRef(false);
  const startedAtRef = useRef(0);
  const phrasesRef = useRef<Phrase[]>([]);
  const phraseSeq = useRef(0);
  const lockRef = useRef<{ release(): Promise<void> } | null>(null);
  const titleRef = useRef("");

  useEffect(() => {
    setLiveText(getRecognitionCtor() !== null);
    const stopSync = startSync();
    const unsub = subscribeSync(setSync);
    const refresh = () =>
      phoneStore.all().then((next) => setLibrary((prev) => (signature(prev) === signature(next) ? prev : next)));
    void refresh();
    const timer = window.setInterval(() => void refresh(), 2000);
    return () => {
      stopSync();
      unsub();
      window.clearInterval(timer);
      runningRef.current = false;
      recogRef.current?.abort();
      micRef.current?.getTracks().forEach((t) => t.stop());
      ctxRef.current?.close().catch(() => undefined);
      void lockRef.current?.release().catch(() => undefined);
    };
  }, []);

  useEffect(() => {
    if (!recording) return;
    const id = window.setInterval(() => setElapsed((Date.now() - startedAtRef.current) / 1000), 250);
    return () => window.clearInterval(id);
  }, [recording]);

  // Keep the screen awake while recording; re-acquire after the page is hidden and shown again.
  const keepAwake = async () => {
    const wl = (navigator as Navigator & { wakeLock?: { request(t: "screen"): Promise<{ release(): Promise<void> }> } }).wakeLock;
    if (!wl) return;
    try {
      lockRef.current = await wl.request("screen");
    } catch {
      /* not granted (battery saver, etc.) — recording still works */
    }
  };
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === "visible" && runningRef.current) void keepAwake();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, []);

  const startRecognition = () => {
    const Ctor = getRecognitionCtor();
    if (!Ctor) return;
    const rec = new Ctor();
    rec.lang = "ko-KR";
    rec.continuous = true;
    rec.interimResults = true;
    rec.onresult = (e: RecognitionEvent) => {
      let pending = "";
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const r = e.results[i];
        const text = (r[0]?.transcript ?? "").trim();
        if (!text) continue;
        if (r.isFinal) {
          const end = (Date.now() - startedAtRef.current) / 1000;
          const start = phrasesRef.current.at(-1)?.end ?? 0;
          const phrase = { id: ++phraseSeq.current, text, start, end };
          phrasesRef.current = [...phrasesRef.current, phrase];
          setPhrases(phrasesRef.current);
        } else {
          pending += text;
        }
      }
      setInterim(pending);
    };
    rec.onerror = (e) => {
      const message = recognitionErrorMessage(e.error);
      if (message) setError(message);
    };
    rec.onend = () => {
      if (runningRef.current) {
        try {
          rec.start();
        } catch {
          /* ignore: next user start will recreate it */
        }
      }
    };
    recogRef.current = rec;
    try {
      rec.start();
    } catch {
      /* already started */
    }
  };

  const start = async () => {
    setError(null);
    if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
      return setError("이 기기에서는 마이크를 사용할 수 없습니다. HTTPS 주소 또는 앱으로 여세요.");
    }
    try {
      const mic = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
      micRef.current = mic;
      const ctx = new AudioContext();
      ctxRef.current = ctx;
      const node = ctx.createAnalyser();
      node.fftSize = 512;
      ctx.createMediaStreamSource(mic).connect(node);
      setAnalyser(node);

      const mime = pickMime();
      const rec = new MediaRecorder(mic, mime ? { mimeType: mime } : undefined);
      chunksRef.current = [];
      rec.ondataavailable = (e) => {
        if (e.data.size > 0) chunksRef.current.push(e.data);
      };
      rec.onstop = () => void saveRecording(rec.mimeType || "audio/webm");
      recorderRef.current = rec;
      rec.start(1000);

      titleRef.current = title.trim();
      phrasesRef.current = [];
      phraseSeq.current = 0;
      setPhrases([]);
      setInterim("");
      setElapsed(0);
      startedAtRef.current = Date.now();
      runningRef.current = true;
      setRecording(true);
      if (liveText) startRecognition();
      void keepAwake();
    } catch (e) {
      runningRef.current = false;
      micRef.current?.getTracks().forEach((t) => t.stop());
      setError(
        e instanceof DOMException && (e.name === "NotAllowedError" || e.name === "SecurityError")
          ? "마이크 권한이 차단되었습니다. 브라우저 설정에서 마이크를 허용하세요."
          : `녹음을 시작할 수 없습니다: ${errorText(e)}`,
      );
    }
  };

  const saveRecording = async (type: string) => {
    const blob = new Blob(chunksRef.current, { type });
    chunksRef.current = [];
    const ext = type.includes("mp4") ? ".mp4" : ".webm";
    const started = new Date(startedAtRef.current);
    const item: PendingRecording = {
      client_ref: uuid(),
      title: titleRef.current || `이동 녹음 ${formatRecorded(started.toISOString())}`,
      recorded_at: started.toISOString(),
      duration_sec: Math.round(((Date.now() - startedAtRef.current) / 1000) * 10) / 10,
      filename: `recording${ext}`,
      blob,
      transcript: phrasesRef.current.map((p) => ({ speaker_name: "나", start_sec: p.start, end_sec: p.end, text: p.text })),
      attempts: 0,
      last_error: null,
      uploaded_at: null,
    };
    try {
      await phoneStore.put(item);
      setLibrary(await phoneStore.all());
      void flushQueue(); // no-op until the phone is connected to a server
    } catch (e) {
      setError(`이 기기에 저장하지 못했습니다: ${errorText(e)}`);
    }
  };

  const stop = () => {
    runningRef.current = false;
    setRecording(false);
    setInterim("");
    recogRef.current?.stop();
    recorderRef.current?.stop();
    micRef.current?.getTracks().forEach((t) => t.stop());
    micRef.current = null;
    ctxRef.current?.close().catch(() => undefined);
    ctxRef.current = null;
    setAnalyser(null);
    void lockRef.current?.release().catch(() => undefined);
    lockRef.current = null;
  };

  const removeRecording = async (item: PendingRecording) => {
    const message = item.uploaded_at
      ? "이 휴대폰에서 녹음을 지울까요? 데스크톱에 올라간 기록은 그대로 남습니다."
      : "아직 서버에 올리지 않은 녹음입니다. 지우면 되돌릴 수 없습니다. 삭제할까요?";
    if (!confirm(message)) return;
    await phoneStore.remove(item.client_ref);
    setLibrary(await phoneStore.all());
  };

  const status = !connected
    ? { label: "이 휴대폰에 저장", tone: "text-sky-300", Icon: HardDrive }
    : !sync.online
      ? { label: "오프라인", tone: "text-amber-300", Icon: CloudOff }
      : sync.syncing
        ? { label: "업로드 중", tone: "text-accent-cyan", Icon: UploadCloud }
        : sync.pending > 0
          ? { label: `대기 ${sync.pending}건`, tone: "text-amber-200", Icon: RefreshCw }
          : { label: "동기화됨", tone: "text-emerald-300", Icon: CheckCircle2 };

  return (
    <Shell>
      <header className="flex items-center justify-between">
        <div className="min-w-0">
          <p className="text-[11px] uppercase tracking-[0.2em] text-accent-cyan/80">BaroNote</p>
          <p className="truncate text-sm font-medium text-ink">{connected ? device.name : "이 휴대폰"}</p>
        </div>
        <div className={cn("flex items-center gap-1.5 rounded-full border border-line bg-surface/80 px-3 py-1.5 text-xs", status.tone)}>
          <status.Icon className={cn("h-3.5 w-3.5", sync.syncing && "animate-spin")} />
          {status.label}
        </div>
      </header>

      <div className="flex flex-1 flex-col items-center gap-6 pt-6">
        <div className="text-center">
          <p className="font-mono text-5xl font-light tabular-nums tracking-tight">{formatClock(elapsed)}</p>
          <p className="mt-2 text-xs text-ink-muted">{recording ? "녹음 중 · 화면을 켜 두세요" : "버튼을 눌러 녹음을 시작하세요"}</p>
        </div>

        <Waveform analyser={analyser} className="h-20 w-full" />

        {!recording && (
          <input
            value={title}
            onChange={(e) => setTitle(e.target.value.slice(0, 200))}
            placeholder="제목 (선택)"
            className="h-11 w-full rounded-xl border border-line bg-surface px-4 text-center text-sm text-ink placeholder:text-ink-muted/50 focus:border-accent-cyan/60 focus:outline-none"
          />
        )}

        <div className="relative">
          {recording && (
            <motion.span
              className="absolute inset-0 rounded-full bg-red-500/30"
              animate={{ scale: [1, 1.35], opacity: [0.6, 0] }}
              transition={{ duration: 1.6, repeat: Infinity, ease: "easeOut" }}
            />
          )}
          <motion.button
            whileTap={{ scale: 0.94 }}
            onClick={recording ? stop : start}
            aria-label={recording ? "녹음 종료" : "녹음 시작"}
            className={cn(
              "relative grid h-28 w-28 place-items-center rounded-full shadow-2xl transition-colors",
              recording
                ? "bg-gradient-to-br from-rose-500 to-red-600 shadow-[0_20px_50px_-12px_rgba(244,63,94,0.7)]"
                : "bg-gradient-to-br from-sky-400 via-indigo-400 to-fuchsia-500 shadow-[0_20px_50px_-12px_rgba(129,140,248,0.8)]",
            )}
          >
            {recording ? <Square className="h-9 w-9 fill-white text-white" /> : <Mic className="h-10 w-10 text-obsidian" />}
          </motion.button>
        </div>

        {error && <p className="w-full rounded-xl border border-red-500/30 bg-red-500/10 p-3 text-center text-xs text-red-200">{error}</p>}
        {!error && connected && sync.lastError && !recording && (
          <p className="w-full rounded-xl border border-amber-400/30 bg-amber-400/10 p-3 text-center text-xs text-amber-100">{sync.lastError}</p>
        )}

        {(recording || phrases.length > 0 || interim) && (
          <section className="w-full rounded-2xl border border-white/[0.06] bg-surface/60 p-4 backdrop-blur-sm">
            <p className="mb-3 text-[11px] uppercase tracking-wider text-ink-muted">
              {liveText === false ? "이 기기는 실시간 받아 적기를 지원하지 않습니다" : "실시간 받아 적기"}
            </p>
            <ul className="max-h-56 space-y-2 overflow-y-auto text-sm leading-relaxed">
              {phrases.map((p) => (
                <li key={p.id} className="text-ink">
                  {p.text}
                </li>
              ))}
              {interim && <li className="italic text-ink-muted">{interim}</li>}
            </ul>
          </section>
        )}

        <section className="w-full rounded-2xl border border-white/[0.06] bg-surface/60 p-4 backdrop-blur-sm">
          <div className="mb-3 flex items-center justify-between">
            <p className="text-[11px] uppercase tracking-wider text-ink-muted">내 녹음 {library.length > 0 && `· ${library.length}`}</p>
            {connected && library.some((q) => !q.uploaded_at) && (
              <button
                onClick={() => void flushQueue()}
                className="text-xs text-accent-cyan disabled:opacity-40"
                disabled={sync.syncing || !sync.online}
              >
                지금 올리기
              </button>
            )}
          </div>
          {library.length === 0 ? (
            <p className="py-6 text-center text-xs text-ink-muted">녹음하면 여기에 쌓입니다.</p>
          ) : (
            <ul className="space-y-2">
              {library.map((q) => (
                <LibraryRow key={q.client_ref} item={q} connected={connected} onDelete={removeRecording} />
              ))}
            </ul>
          )}
        </section>
      </div>

      <footer className="flex items-center justify-between pt-6 text-[11px] text-ink-muted">
        <span>{connected ? "자동 업로드 · 데스크톱에 자동 표시" : "연결하지 않아도 녹음은 저장됩니다"}</span>
        <button onClick={onOpenConnect} className="flex items-center gap-1 hover:text-ink">
          <Settings className="h-3.5 w-3.5" /> 서버 연결
        </button>
      </footer>
    </Shell>
  );
}

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <div className="mx-auto flex min-h-[100dvh] w-full max-w-md flex-col gap-6 bg-obsidian bg-[radial-gradient(110%_55%_at_50%_-10%,rgba(139,92,246,0.30),transparent_60%),radial-gradient(80%_50%_at_100%_100%,rgba(56,189,248,0.18),transparent_60%)] px-5 pb-[max(1.5rem,env(safe-area-inset-bottom))] pt-[max(1.25rem,env(safe-area-inset-top))] text-ink">
      {children}
    </div>
  );
}

/* ------------------------------------------------------------------ */

export function PhoneApp() {
  const [device, setDevice] = useState<PairedDevice | null>(null);
  const [ready, setReady] = useState(false);
  const [connectOpen, setConnectOpen] = useState(false);

  useEffect(() => {
    const saved = loadDevice();
    setDevice(saved);
    setReady(true);
    // A pairing link (?pair=123456) opens the connect sheet directly; otherwise the phone starts on recording.
    if (!saved && new URLSearchParams(window.location.search).has("pair")) setConnectOpen(true);
    if ("serviceWorker" in navigator) {
      navigator.serviceWorker.register(`${process.env.NEXT_PUBLIC_BASE_PATH ?? ""}/sw.js`).catch(() => undefined);
    }
  }, []);

  const closeConnect = () => setConnectOpen(false);
  const changeDevice = (next: PairedDevice | null) => setDevice(next);

  if (!ready) {
    return (
      <Shell>
        <div className="flex flex-1 items-center justify-center">
          <Loader2 className="h-6 w-6 animate-spin text-ink-muted" />
        </div>
      </Shell>
    );
  }

  return (
    <>
      <RecordScreen device={device} onOpenConnect={() => setConnectOpen(true)} />
      <ConnectSheet open={connectOpen} device={device} onClose={closeConnect} onChange={changeDevice} />
      <InstallPrompt />
    </>
  );
}
