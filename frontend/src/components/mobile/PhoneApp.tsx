"use client";

import { motion } from "framer-motion";
import { Mic, Square } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { Waveform } from "@/components/Waveform";
import { AutoCallCard, CallConsentDialog } from "@/components/mobile/AutoCallCard";
import { InstallPrompt } from "@/components/mobile/InstallPrompt";
import { LibraryRow } from "@/components/mobile/LibraryRow";
import { MainMenu, type MenuTarget } from "@/components/mobile/MainMenu";
import {
  autoCallWanted,
  disableAutoCall,
  ensureMicrophone,
  enableAutoCall,
  importCallRecordings,
  isNativeApp,
  openAppSettings,
  resumeAutoCall,
  startNativeRecording,
  stopNativeRecording,
} from "@/lib/call-recorder";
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
/* Home: recording, automatic call recording and the local library    */
/* ------------------------------------------------------------------ */
function Home() {
  const native = isNativeApp();

  const [recording, setRecording] = useState(false);
  const [title, setTitle] = useState("");
  const [elapsed, setElapsed] = useState(0);
  const [interim, setInterim] = useState("");
  const [phrases, setPhrases] = useState<Phrase[]>([]);
  const [analyser, setAnalyser] = useState<AnalyserNode | null>(null);
  const [library, setLibrary] = useState<PendingRecording[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [micBlocked, setMicBlocked] = useState(false);
  const [liveText, setLiveText] = useState<boolean | null>(null);

  const [autoOn, setAutoOn] = useState(false);
  const [autoBusy, setAutoBusy] = useState(false);
  const [autoError, setAutoError] = useState<string | null>(null);
  const [consentOpen, setConsentOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);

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
    // Ask for the microphone as soon as the app opens, so the first tap on record just works.
    void ensureMicrophone()
      .then((r) => setMicBlocked(r === "denied"))
      .catch(() => undefined);
    const pull = () => void importCallRecordings().catch(() => 0).then(() => refreshLibrary());
    pull();
    const timer = window.setInterval(pull, 15000);
    const onVisible = () => {
      if (document.visibilityState === "visible") pull();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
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

  // Android app: record with the native recorder (no dependency on the WebView's MediaRecorder).
  const startNative = async () => {
    if ((await ensureMicrophone()) === "denied") {
      setMicBlocked(true);
      return setError("마이크 권한이 꺼져 있습니다. 허용하면 바로 녹음을 시작할 수 있습니다.");
    }
    try {
      const startedMs = await startNativeRecording(title.trim());
      startedAtRef.current = startedMs;
      runningRef.current = true;
      setElapsed(0);
      setRecording(true);
    } catch (e) {
      setError(`녹음을 시작할 수 없습니다: ${errorText(e)}`);
    }
  };

  const start = async () => {
    setError(null);
    setMicBlocked(false);
    if (native) return startNative();
    if (typeof MediaRecorder === "undefined") {
      return setError("이 화면은 녹음을 지원하지 않습니다. BaroNote 앱에서 이용해 주세요.");
    }
    if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
      return setError("이 기기에서는 마이크를 사용할 수 없습니다. HTTPS 주소 또는 앱으로 여세요.");
    }
    // Created inside the tap, so the browser allows the audio graph to run.
    const ctx = new AudioContext();
    ctxRef.current = ctx;
    void ctx.resume().catch(() => undefined);
    try {
      // In the Android app this shows the system permission prompt; recording continues right after "허용".
      if ((await ensureMicrophone()) === "denied") {
        setMicBlocked(true);
        void ctx.close().catch(() => undefined);
        ctxRef.current = null;
        return setError("마이크 권한이 꺼져 있습니다. 허용하면 바로 녹음을 시작할 수 있습니다.");
      }
      const mic = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
      micRef.current = mic;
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
      const denied = e instanceof DOMException && (e.name === "NotAllowedError" || e.name === "SecurityError");
      if (denied && native) {
        // The app itself has the permission, but the screen could not open the microphone.
        setError("앱은 마이크를 사용할 수 있지만 화면에서 마이크를 열지 못했습니다. 앱을 완전히 닫았다가 다시 열어 주세요.");
      } else if (denied) {
        setMicBlocked(true);
        setError("마이크 권한이 꺼져 있습니다. 허용하면 바로 녹음을 시작할 수 있습니다.");
      } else {
        setError(`녹음을 시작할 수 없습니다: ${errorText(e)}`);
      }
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
    };
    try {
      await phoneStore.put(item);
      await refreshLibrary();
    } catch (e) {
      setError(`이 기기에 저장하지 못했습니다: ${errorText(e)}`);
    }
  };

  const stop = () => {
    runningRef.current = false;
    setRecording(false);
    if (native) {
      stopNativeRecording()
        .then(refreshLibrary)
        .catch((e) => setError(`녹음을 저장하지 못했습니다: ${errorText(e)}`));
      return;
    }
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
    if (!confirm("이 녹음을 지울까요? 지우면 되돌릴 수 없습니다.")) return;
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

  const totalSec = library.reduce((sum, q) => sum + q.duration_sec, 0);

  const navigate = (target: MenuTarget) => {
    setMenuOpen(false);
    // Let the menu finish closing before scrolling.
    window.setTimeout(() => {
      if (target === "record") {
        window.scrollTo({ top: 0, behavior: "smooth" });
        return;
      }
      document.getElementById(target)?.scrollIntoView({ behavior: "smooth", block: "start" });
    }, 220);
  };

  return (
    <div className="mx-auto flex min-h-[100dvh] w-full max-w-md flex-col gap-5 bg-obsidian bg-[radial-gradient(110%_55%_at_50%_-10%,rgba(139,92,246,0.30),transparent_60%),radial-gradient(80%_50%_at_100%_100%,rgba(56,189,248,0.18),transparent_60%)] px-5 pb-8 pt-[max(1.25rem,env(safe-area-inset-top))] text-ink">
      <header className="flex items-center gap-3">
        <button
          onClick={() => setMenuOpen(true)}
          aria-label="메인 메뉴 열기"
          className="group relative shrink-0 rounded-xl transition active:scale-95"
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={`${BASE}/brand.svg`} alt="" className="h-9 w-9 rounded-xl shadow-lg shadow-indigo-500/30" />
          <span className="absolute -bottom-0.5 -right-0.5 grid h-3.5 w-3.5 place-items-center rounded-full bg-obsidian ring-1 ring-white/15">
            <span className="flex flex-col gap-[2px]">
              <span className="block h-[1.5px] w-2 rounded bg-ink-muted" />
              <span className="block h-[1.5px] w-2 rounded bg-ink-muted" />
            </span>
          </span>
        </button>
        <div className="min-w-0">
          <p className="text-[15px] font-semibold tracking-tight">BaroNote</p>
          <p className="text-[11px] text-ink-muted">휴대폰 녹음</p>
        </div>
      </header>
      <MainMenu open={menuOpen} onClose={() => setMenuOpen(false)} onNavigate={navigate} />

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

      <div id="auto-call" className="w-full scroll-mt-6">
        <AutoCallCard native={native} enabled={autoOn} busy={autoBusy} onToggle={toggleAuto} />
      </div>
      {autoError && <p className="rounded-xl border border-red-500/30 bg-red-500/10 p-3 text-center text-xs text-red-200">{autoError}</p>}

      {error && (
        <div className="space-y-2 rounded-2xl border border-red-500/30 bg-red-500/10 p-3 text-center">
          <p className="text-xs text-red-200">{error}</p>
          {micBlocked && native && (
            <button
              onClick={() => void openAppSettings()}
              className="h-9 rounded-full border border-red-300/30 px-4 text-xs font-medium text-red-100 transition active:scale-95"
            >
              설정에서 마이크 허용하기
            </button>
          )}
        </div>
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

      <section id="library" className="w-full scroll-mt-6">
        <div className="mb-3 px-1">
          <p className="text-[11px] uppercase tracking-[0.18em] text-ink-muted">내 녹음</p>
          {library.length > 0 && (
            <p className="mt-0.5 text-xs text-ink-muted">
              {library.length}개 · 총 {formatTotal(totalSec)}
            </p>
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
              <LibraryRow key={q.client_ref} item={q} onDelete={removeRecording} />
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
  useEffect(() => {
    if ("serviceWorker" in navigator) {
      navigator.serviceWorker.register(`${BASE}/sw.js`).catch(() => undefined);
    }
  }, []);

  return (
    <>
      <Home />
      <InstallPrompt />
    </>
  );
}
