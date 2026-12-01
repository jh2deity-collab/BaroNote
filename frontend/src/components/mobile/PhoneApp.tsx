"use client";

import { motion } from "framer-motion";
import { CheckCircle2, CloudOff, HardDrive, Loader2, Mic, RefreshCw, Settings, Square, UploadCloud } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { Waveform } from "@/components/Waveform";
import { AutoCallCard, CallConsentDialog } from "@/components/mobile/AutoCallCard";
import { ConnectSheet } from "@/components/mobile/ConnectSheet";
import { InstallPrompt } from "@/components/mobile/InstallPrompt";
import { LibraryRow } from "@/components/mobile/LibraryRow";
import {
  autoCallWanted,
  disableAutoCall,
  enableAutoCall,
  importCallRecordings,
  isNativeApp,
  resumeAutoCall,
} from "@/lib/call-recorder";
import { flushQueue, loadDevice, startSync, subscribeSync, type PairedDevice, type SyncState } from "@/lib/device";
import { formatRecorded, formatTotal, signature, uuid } from "@/lib/phone-format";
import { phoneStore, type PendingRecording } from "@/lib/phone-store";
import { getRecognitionCtor, recognitionErrorMessage, type RecognitionEvent, type SpeechRecognitionLike } from "@/lib/speech";
import { cn, formatClock } from "@/lib/utils";

const BASE = process.env.NEXT_PUBLIC_BASE_PATH ?? "";

function pickMime(): string | undefined {
  const candidates = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4"];
  return candidates.find((m) => typeof MediaRecorder !== "undefined" && MediaRecorder.isTypeSupported(m));
}

const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));

interface Phrase {
  id: number;
  text: string;
  start: number;
  end: number;
}

/* ------------------------------------------------------------------ */
/* Home: recording, auto call recording and the local library          */
/* ------------------------------------------------------------------ */
function Home({ device, onOpenConnect }: { device: PairedDevice | null; onOpenConnect: () => void }) {
  const connected = device !== null;
  const native = isNativeApp();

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

  const [autoOn, setAutoOn] = useState(false);
  const [autoBusy, setAutoBusy] = useState(false);
  const [autoError, setAutoError] = useState<string | null>(null);
  const [consentOpen, setConsentOpen] = useState(false);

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

  const refreshLibrary = useCallback(
    () => phoneStore.all().then((next) => setLibrary((prev) => (signature(prev) === signature(next) ? prev : next))),
    [],
  );

  useEffect(() => {
    setLiveText(getRecognitionCtor() !== null);
    setAutoOn(autoCallWanted());
    void resumeAutoCall().catch(() => undefined);
    const stopSync = startSync();
    const unsub = subscribeSync(setSync);
    const pull = () => void importCallRecordings().catch(() => 0).then(() => refreshLibrary());
    pull();
    const timer = window.setInterval(pull, 15000);
    const onVisible = () => {
      if (document.visibilityState === "visible") pull();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      stopSync();
      unsub();
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
      runningRef.current = false;
      recogRef.current?.abort();
      micRef.current?.getTracks().forEach((t) => t.stop());
      ctxRef.current?.close().catch(() => undefined);
      void lockRef.current?.release().catch(() => undefined);
    };
  }, [refreshLibrary]);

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
      await refreshLibrary();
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
    await refreshLibrary();
  };

  const toggleAuto = async (next: boolean) => {
    setAutoError(null);
    if (!next) {
      setAutoBusy(true);
      await disableAutoCall().catch(() => undefined);
      setAutoOn(false);
      setAutoBusy(false);
      return;
    }
    setConsentOpen(true);
  };

  const confirmAuto = async () => {
    setConsentOpen(false);
    setAutoBusy(true);
    try {
      const ok = await enableAutoCall();
      setAutoOn(ok);
      if (!ok) setAutoError("마이크와 전화 상태 권한을 허용해야 자동 녹음을 켤 수 있습니다.");
    } catch (e) {
      setAutoError(`자동 녹음을 켜지 못했습니다: ${errorText(e)}`);
    } finally {
      setAutoBusy(false);
    }
  };

  const status = !connected
    ? { label: "이 휴대폰", tone: "text-sky-300", Icon: HardDrive }
    : !sync.online
      ? { label: "오프라인", tone: "text-amber-300", Icon: CloudOff }
      : sync.syncing
        ? { label: "업로드 중", tone: "text-accent-cyan", Icon: UploadCloud }
        : sync.pending > 0
          ? { label: `대기 ${sync.pending}건`, tone: "text-amber-200", Icon: RefreshCw }
          : { label: "동기화됨", tone: "text-emerald-300", Icon: CheckCircle2 };

  const totalSec = library.reduce((sum, q) => sum + q.duration_sec, 0);
  const waiting = connected && library.some((q) => !q.uploaded_at);

  return (
    <div className="mx-auto flex min-h-[100dvh] w-full max-w-md flex-col gap-5 bg-obsidian bg-[radial-gradient(110%_55%_at_50%_-10%,rgba(139,92,246,0.30),transparent_60%),radial-gradient(80%_50%_at_100%_100%,rgba(56,189,248,0.18),transparent_60%)] px-5 pb-8 pt-[max(1.25rem,env(safe-area-inset-top))] text-ink">
      <header className="flex items-center justify-between">
        <div className="flex items-center gap-3">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={`${BASE}/brand.svg`} alt="" className="h-9 w-9 rounded-xl shadow-lg shadow-indigo-500/30" />
          <div className="min-w-0">
            <p className="text-[15px] font-semibold tracking-tight">BaroNote</p>
            <p className="truncate text-[11px] text-ink-muted">{connected ? device.name : "휴대폰 녹음"}</p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <div className={cn("flex items-center gap-1.5 rounded-full border border-line bg-surface/80 px-3 py-1.5 text-xs", status.tone)}>
            <status.Icon className={cn("h-3.5 w-3.5", sync.syncing && "animate-spin")} />
            {status.label}
          </div>
          <button
            onClick={onOpenConnect}
            aria-label="서버 연결"
            className="grid h-9 w-9 place-items-center rounded-full border border-line bg-surface/80 text-ink-muted transition hover:text-ink active:scale-95"
          >
            <Settings className="h-4 w-4" />
          </button>
        </div>
      </header>

      <div className="flex flex-col items-center gap-1 pt-4 text-center">
        <p className="font-mono text-6xl font-light tabular-nums tracking-tight">{formatClock(elapsed)}</p>
        <p className="text-xs text-ink-muted">{recording ? "녹음 중 · 화면을 켜 두세요" : "버튼을 눌러 녹음을 시작하세요"}</p>
      </div>

      <Waveform analyser={analyser} className="h-16 w-full" />

      <div className="relative flex flex-col items-center gap-6">
        {!recording && (
          <input
            value={title}
            onChange={(e) => setTitle(e.target.value.slice(0, 200))}
            placeholder="제목 (선택)"
            className="h-11 w-full rounded-2xl border border-line bg-surface/80 px-4 text-center text-sm text-ink placeholder:text-ink-muted/50 focus:border-accent-cyan/60 focus:outline-none"
          />
        )}
        <div className="relative pt-2">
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
              "relative grid h-24 w-24 place-items-center rounded-full transition-colors",
              recording
                ? "bg-gradient-to-br from-rose-500 to-red-600 shadow-[0_20px_50px_-12px_rgba(244,63,94,0.7)]"
                : "bg-gradient-to-br from-sky-400 via-indigo-400 to-fuchsia-500 shadow-[0_20px_50px_-12px_rgba(129,140,248,0.8)]",
            )}
          >
            {recording ? <Square className="h-8 w-8 fill-white text-white" /> : <Mic className="h-9 w-9 text-obsidian" />}
          </motion.button>
        </div>
      </div>

      <AutoCallCard native={native} enabled={autoOn} busy={autoBusy} onToggle={toggleAuto} />
      {autoError && <p className="rounded-xl border border-red-500/30 bg-red-500/10 p-3 text-center text-xs text-red-200">{autoError}</p>}

      {error && <p className="rounded-xl border border-red-500/30 bg-red-500/10 p-3 text-center text-xs text-red-200">{error}</p>}
      {!error && connected && sync.lastError && !recording && (
        <p className="rounded-xl border border-amber-400/30 bg-amber-400/10 p-3 text-center text-xs text-amber-100">{sync.lastError}</p>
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

      <section className="w-full">
        <div className="mb-3 flex items-end justify-between px-1">
          <div>
            <p className="text-[11px] uppercase tracking-[0.18em] text-ink-muted">내 녹음</p>
            {library.length > 0 && (
              <p className="mt-0.5 text-xs text-ink-muted">
                {library.length}개 · 총 {formatTotal(totalSec)}
              </p>
            )}
          </div>
          {waiting && (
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
          <div className="rounded-3xl border border-dashed border-white/10 py-10 text-center">
            <p className="text-sm text-ink-muted">아직 녹음이 없습니다</p>
            <p className="mt-1 text-xs text-ink-muted/70">녹음하거나 통화 자동 녹음을 켜면 여기에 쌓입니다.</p>
          </div>
        ) : (
          <ul className="space-y-2">
            {library.map((q) => (
              <LibraryRow key={q.client_ref} item={q} connected={connected} onDelete={removeRecording} />
            ))}
          </ul>
        )}
      </section>

      <CallConsentDialog open={consentOpen} onCancel={() => setConsentOpen(false)} onConfirm={confirmAuto} />
    </div>
  );
}

/* ------------------------------------------------------------------ */

export function PhoneApp() {
  const [device, setDevice] = useState<PairedDevice | null>(null);
  const [ready, setReady] = useState(false);
  const [connectOpen, setConnectOpen] = useState(false);

  useEffect(() => {
    setDevice(loadDevice());
    setReady(true);
    // A pairing link (?pair=123456) opens the connect sheet directly.
    if (!loadDevice() && new URLSearchParams(window.location.search).has("pair")) setConnectOpen(true);
    if ("serviceWorker" in navigator) {
      navigator.serviceWorker.register(`${BASE}/sw.js`).catch(() => undefined);
    }
  }, []);

  const closeConnect = useCallback(() => setConnectOpen(false), []);

  if (!ready) {
    return (
      <div className="flex min-h-[100dvh] items-center justify-center bg-obsidian">
        <Loader2 className="h-6 w-6 animate-spin text-ink-muted" />
      </div>
    );
  }

  return (
    <>
      <Home device={device} onOpenConnect={() => setConnectOpen(true)} />
      <ConnectSheet open={connectOpen} device={device} onClose={closeConnect} onChange={setDevice} />
      <InstallPrompt />
    </>
  );
}
