"use client";

import { motion } from "framer-motion";
import { MessageSquareText, Mic, Square } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { Waveform } from "@/components/Waveform";
import { AutoCallCard, CallConsentDialog } from "@/components/mobile/AutoCallCard";
import { InstallPrompt } from "@/components/mobile/InstallPrompt";
import { LibraryRow } from "@/components/mobile/LibraryRow";
import { MainMenu, type MenuTarget } from "@/components/mobile/MainMenu";
import { TranscriptScreen } from "@/components/mobile/TranscriptScreen";
import {
  autoCallWanted,
  disableAutoCall,
  enableAutoCall,
  engineInstalled,
  ensureMicrophone,
  installEngine,
  isNativeApp,
  listNativeRecordings,
  openAppSettings,
  readNativeAudio,
  readNativeStatus,
  removeNativeRecording,
  resumeAutoCall,
  startNativeRecording,
  stopNativeRecording,
  importNativeFile,
  IMPORT_EXTENSIONS,
  transcribeNativeFile,
  type SpeechEvent,
  type SpeechStatus,
} from "@/lib/call-recorder";
import { librarySignature, fromNative, fromStored, type LibraryItem } from "@/lib/library";
import { formatRecorded, formatTotal, uuid } from "@/lib/phone-format";
import { phoneStore, type PendingRecording } from "@/lib/phone-store";
import { getRecognitionCtor, recognitionErrorMessage, type RecognitionEvent, type SpeechRecognitionLike } from "@/lib/speech";
import { loadTranscripts, removeTranscript, saveTranscript, updateLine, type TranscriptLine, type TranscriptSession } from "@/lib/transcript-store";
import { cn, formatClock } from "@/lib/utils";

const BASE = process.env.NEXT_PUBLIC_BASE_PATH ?? "";

function pickMime(): string | undefined {
  const candidates = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4"];
  return candidates.find((m) => typeof MediaRecorder !== "undefined" && MediaRecorder.isTypeSupported(m));
}

const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));
const defaultTitle = (startedMs: number) => `이동 녹음 ${formatRecorded(new Date(startedMs).toISOString())}`;

/** Length of an audio file in seconds (0 when the browser cannot tell). */
function audioDuration(file: File): Promise<number> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const audio = new Audio();
    const done = (value: number) => {
      URL.revokeObjectURL(url);
      resolve(Number.isFinite(value) ? value : 0);
    };
    audio.preload = "metadata";
    audio.onloadedmetadata = () => done(audio.duration);
    audio.onerror = () => done(0);
    audio.src = url;
  });
}

interface Phrase {
  id: number;
  text: string;
  start: number;
  end: number;
}

const toLines = (phrases: Phrase[]): TranscriptLine[] => phrases.map((p) => ({ text: p.text, at: p.start }));

/* ------------------------------------------------------------------ */
/* Home: recording, automatic call recording, transcripts, library    */
/* ------------------------------------------------------------------ */
function Home() {
  const native = isNativeApp();

  const [recording, setRecording] = useState(false);
  const [title, setTitle] = useState("");
  const [elapsed, setElapsed] = useState(0);
  const [interim, setInterim] = useState("");
  const [phrases, setPhrases] = useState<Phrase[]>([]);
  const [analyser, setAnalyser] = useState<AnalyserNode | null>(null);
  const [library, setLibrary] = useState<LibraryItem[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [micBlocked, setMicBlocked] = useState(false);
  const [asr, setAsr] = useState<SpeechStatus>({ state: "stopped", message: "" });
  const [diag, setDiag] = useState<{ text: string; tone: "info" | "error" } | null>(null);

  const [engine, setEngine] = useState<{ installed: boolean; progress: number | null; error: string | null; speed?: number }>({
    installed: false,
    progress: null,
    error: null,
  });
  const [busy, setBusy] = useState<{ id: string; percent: number } | null>(null);
  const [importing, setImporting] = useState<number | null>(null);
  const [seek, setSeek] = useState<{ startedAt: number; at: number; nonce: number } | null>(null);
  const importInput = useRef<HTMLInputElement>(null);

  const [autoOn, setAutoOn] = useState(false);
  const [autoBusy, setAutoBusy] = useState(false);
  const [autoError, setAutoError] = useState<string | null>(null);
  const [consentOpen, setConsentOpen] = useState(false);

  const [menuOpen, setMenuOpen] = useState(false);
  const [transcriptOpen, setTranscriptOpen] = useState(false);
  const [sessions, setSessions] = useState<TranscriptSession[]>([]);

  // Browser recording (only where the browser can record; the Android app uses the native recorder).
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

  const refreshLibrary = useCallback(async () => {
    const stored = (await phoneStore.all()).map(fromStored);
    const onDevice = isNativeApp() ? (await listNativeRecordings()).map(fromNative) : [];
    const merged = [...onDevice, ...stored].sort((a, b) => b.startedAt - a.startedAt);
    setLibrary((prev) => (librarySignature(prev) === librarySignature(merged) ? prev : merged));
  }, []);

  // Shows the native side's last step, so a call that was not recorded says why.
  const refreshDiag = useCallback(async () => {
    const s = await readNativeStatus();
    if (!s) return setDiag(null);
    setEngine((e) => ({ ...e, installed: s.modelInstalled, speed: s.engineSpeed ?? e.speed }));
    if (s.lastError) setDiag({ text: `${s.lastEvent || "최근 상태"} — ${s.lastError}`, tone: "error" });
    else if (s.lastEvent) setDiag({ text: s.lastEvent, tone: "info" });
    else setDiag(null);
  }, []);

  useEffect(() => {
    setAutoOn(autoCallWanted());
    setSessions(loadTranscripts());
    void resumeAutoCall().catch(() => undefined);
    void engineInstalled().then((installed) => setEngine((e) => ({ ...e, installed })));
    // Ask for the microphone as soon as the app opens, so the first tap on record just works.
    void ensureMicrophone()
      .then((r) => setMicBlocked(r === "denied"))
      .catch(() => undefined);
    const pull = () => {
      void refreshLibrary().catch(() => undefined);
      void refreshDiag();
    };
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
  }, [refreshLibrary, refreshDiag]);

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

  /* ---- live transcription ------------------------------------------ */
  const pushFinal = (text: string, atSec?: number) => {
    const end = (Date.now() - startedAtRef.current) / 1000;
    const start = atSec ?? phrasesRef.current.at(-1)?.end ?? 0;
    const phrase = { id: ++phraseSeq.current, text, start, end: Math.max(start, end) };
    phrasesRef.current = [...phrasesRef.current, phrase];
    setPhrases(phrasesRef.current);
    setInterim("");
  };

  // Browser only: the Web Speech API, where the browser provides it.
  const startWebRecognition = () => {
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
        if (r.isFinal) pushFinal(text);
        else pending += text;
      }
      setInterim(pending);
    };
    rec.onerror = (e) => {
      const message = recognitionErrorMessage(e.error);
      if (message) setNotice(message);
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

  const beginSession = () => {
    titleRef.current = title.trim();
    phrasesRef.current = [];
    phraseSeq.current = 0;
    setPhrases([]);
    setInterim("");
    setElapsed(0);
    setNotice(null);
    setError(null);
    runningRef.current = true;
    setRecording(true);
  };

  /* ---- recording ---------------------------------------------------- */
  // Android app: one microphone input is saved to the device and transcribed live on the device.
  const startNative = async () => {
    if ((await ensureMicrophone()) === "denied") {
      setMicBlocked(true);
      return setError("마이크 권한이 꺼져 있습니다. 허용하면 바로 녹음을 시작할 수 있습니다.");
    }
    try {
      const { startedAt, transcribing } = await startNativeRecording(title.trim(), {
        onResult: (e: SpeechEvent) => {
          if (e.final) pushFinal(e.text, e.at);
          else setInterim(e.text);
        },
        onStatus: (s: SpeechStatus) => setAsr(s),
      });
      startedAtRef.current = startedAt;
      beginSession();
      setAsr(
        transcribing
          ? { state: "listening", message: "듣기 준비 중" }
          : { state: "error", message: "받아쓰기 엔진이 설치되지 않아 실시간 녹취를 하지 않습니다. 녹취 화면에서 설치하세요. 녹음은 계속됩니다." },
      );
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

      startedAtRef.current = Date.now();
      beginSession();
      startWebRecognition();
      void keepAwake();
    } catch (e) {
      runningRef.current = false;
      micRef.current?.getTracks().forEach((t) => t.stop());
      const denied = e instanceof DOMException && (e.name === "NotAllowedError" || e.name === "SecurityError");
      if (denied) {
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
      title: titleRef.current || defaultTitle(startedAtRef.current),
      recorded_at: started.toISOString(),
      duration_sec: Math.round(((Date.now() - startedAtRef.current) / 1000) * 10) / 10,
      filename: `recording${ext}`,
      blob,
    };
    try {
      await phoneStore.put(item);
      saveTranscript({ startedAt: startedAtRef.current, title: item.title, lines: toLines(phrasesRef.current) });
      setSessions(loadTranscripts());
      await refreshLibrary();
    } catch (e) {
      setError(`이 기기에 저장하지 못했습니다: ${errorText(e)}`);
    }
  };

  const stop = () => {
    runningRef.current = false;
    setRecording(false);
    setInterim("");
    setElapsed(0);
    setAsr({ state: "stopped", message: "" });
    if (native) {
      const startedAt = startedAtRef.current;
      const lines = toLines(phrasesRef.current);
      const savedTitle = titleRef.current || defaultTitle(startedAt);
      stopNativeRecording()
        .then(() => {
          saveTranscript({ startedAt, title: savedTitle, lines });
          setSessions(loadTranscripts());
          return refreshLibrary();
        })
        .then(() => refreshDiag())
        .catch((e) => setError(`녹음을 저장하지 못했습니다: ${errorText(e)}`));
      return;
    }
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

  /* ---- library ------------------------------------------------------- */
  const playUrl = async (item: LibraryItem): Promise<string> => {
    const blob = item.nativeName ? await readNativeAudio(item.nativeName) : item.stored?.blob;
    if (!blob) throw new Error("녹음을 찾을 수 없습니다.");
    return URL.createObjectURL(blob);
  };

  const removeItem = async (item: LibraryItem) => {
    if (!confirm("이 녹음을 지울까요? 지우면 되돌릴 수 없습니다.")) return;
    if (item.nativeName) await removeNativeRecording(item.nativeName, item.startedAt);
    else if (item.stored) await phoneStore.remove(item.stored.client_ref);
    removeTranscript(item.startedAt);
    setSessions(loadTranscripts());
    await refreshLibrary();
  };

  const transcribeItem = async (item: LibraryItem) => {
    if (!item.nativeName) return;
    if (!engine.installed) {
      setTranscriptOpen(true);
      return;
    }
    setBusy({ id: item.id, percent: 0 });
    setError(null);
    try {
      const lines = await transcribeNativeFile(item.nativeName, (percent) => setBusy({ id: item.id, percent }));
      saveTranscript({ startedAt: item.startedAt, title: item.title, lines: lines.map((l) => ({ text: l.text, at: l.at })) });
      setSessions(loadTranscripts());
      setNotice(lines.length ? "녹취가 완료되었습니다. 녹취 화면에서 확인하세요." : "인식된 음성이 없습니다.");
    } catch (e) {
      setError(`녹취하지 못했습니다: ${errorText(e)}`);
    } finally {
      setBusy(null);
    }
  };

  // Imports a recording made with the phone's own call recorder (the way around the call microphone limit).
  const importFile = async (file: File) => {
    setError(null);
    setNotice(null);
    setImporting(0);
    try {
      const duration = await audioDuration(file);
      const started = file.lastModified || Date.now();
      const title = `가져온 녹음 ${formatRecorded(new Date(started).toISOString())}`;
      await importNativeFile(file, duration, title, (p) => setImporting(p));
      await refreshLibrary();
      setNotice("녹음 파일을 가져왔습니다. 녹취 버튼으로 받아쓸 수 있습니다.");
    } catch (e) {
      setError(`가져오지 못했습니다: ${errorText(e)}`);
    } finally {
      setImporting(null);
      if (importInput.current) importInput.current.value = "";
    }
  };

  const installRecognizer = async () => {
    setEngine((e) => ({ ...e, progress: 0, error: null }));
    try {
      await installEngine((percent) => setEngine((e) => ({ ...e, progress: percent })));
      setEngine({ installed: true, progress: null, error: null });
    } catch (e) {
      setEngine((prev) => ({ ...prev, progress: null, error: `설치하지 못했습니다: ${errorText(e)}` }));
    }
  };

  /* ---- auto call recording ------------------------------------------ */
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
      void refreshDiag();
    } catch (e) {
      setAutoError(`자동 녹음을 켜지 못했습니다: ${errorText(e)}`);
    } finally {
      setAutoBusy(false);
    }
  };

  /* ---- menu ---------------------------------------------------------- */
  const openTranscript = () => {
    setSessions(loadTranscripts());
    setTranscriptOpen(true);
  };

  const navigate = (target: MenuTarget) => {
    setMenuOpen(false);
    if (target === "transcript") {
      window.setTimeout(openTranscript, 220);
      return;
    }
    // Let the menu finish closing before scrolling.
    window.setTimeout(() => {
      if (target === "record") {
        window.scrollTo({ top: 0, behavior: "smooth" });
        return;
      }
      document.getElementById(target)?.scrollIntoView({ behavior: "smooth", block: "start" });
    }, 220);
  };

  const transcribed = new Set(sessions.map((s) => String(s.startedAt)));
  const totalSec = library.reduce((sum, q) => sum + q.durationSec, 0);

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
        <div className="min-w-0 flex-1">
          <p className="text-[15px] font-semibold tracking-tight">BaroNote</p>
          <p className="text-[11px] text-ink-muted">휴대폰 녹음</p>
        </div>
        <button
          onClick={openTranscript}
          aria-label="녹취 열기"
          className="flex h-9 items-center gap-1.5 rounded-full border border-line bg-surface/80 px-3 text-xs text-ink-muted transition hover:text-ink active:scale-95"
        >
          <MessageSquareText className="h-3.5 w-3.5" /> 녹취
        </button>
      </header>

      {/* Timer and record button share the width and rhythm of the auto call card below. */}
      <div className="flex w-full flex-col items-center gap-1 pt-2 text-center">
        <p className="font-mono text-6xl font-light tabular-nums tracking-tight">{formatClock(elapsed)}</p>
        <p className="text-xs text-ink-muted">{recording ? "녹음 중 · 화면을 켜 두세요" : "버튼을 눌러 녹음을 시작하세요"}</p>
      </div>

      <Waveform analyser={analyser} className="h-16 w-full" />

      <div className="flex w-full flex-col gap-3">
        {!recording && (
          <input
            value={title}
            onChange={(e) => setTitle(e.target.value.slice(0, 200))}
            placeholder="제목 (선택)"
            className="h-11 w-full rounded-2xl border border-line bg-surface/80 px-4 text-center text-sm text-ink placeholder:text-ink-muted/50 focus:border-accent-cyan/60 focus:outline-none"
          />
        )}
        <motion.button
          whileTap={{ scale: 0.98 }}
          onClick={recording ? stop : start}
          aria-label={recording ? "녹음 종료" : "녹음 시작"}
          className={cn(
            "relative flex h-[76px] w-full items-center gap-4 overflow-hidden rounded-3xl p-4 text-left transition-colors duration-300",
            recording
              ? "bg-gradient-to-r from-rose-500 to-red-600 shadow-[0_20px_50px_-16px_rgba(244,63,94,0.7)]"
              : "bg-gradient-to-r from-sky-400 via-indigo-400 to-fuchsia-500 shadow-[0_20px_50px_-16px_rgba(129,140,248,0.8)]",
          )}
        >
          {recording && (
            <motion.span
              className="absolute inset-0 rounded-3xl bg-white/10"
              animate={{ opacity: [0.2, 0] }}
              transition={{ duration: 1.6, repeat: Infinity, ease: "easeOut" }}
            />
          )}
          <span className="relative grid h-11 w-11 shrink-0 place-items-center rounded-2xl bg-white/20">
            {recording ? <Square className="h-4 w-4 fill-white text-white" /> : <Mic className="h-5 w-5 text-white" />}
          </span>
          <span className="relative min-w-0">
            <span className="block text-sm font-semibold text-white">{recording ? "녹음 종료" : "녹음 시작"}</span>
            <span className="block truncate text-[11px] text-white/75">
              {recording ? "탭하면 저장되고 받아 적기가 끝납니다" : "탭하면 바로 녹음하고 실시간으로 받아 적습니다"}
            </span>
          </span>
        </motion.button>

        {recording && (
          <button
            onClick={openTranscript}
            className="flex h-10 items-center justify-center gap-2 rounded-2xl border border-white/[0.08] bg-surface/70 text-xs text-ink transition active:scale-[0.99]"
          >
            <MessageSquareText className="h-3.5 w-3.5 text-rose-300" /> 실시간 녹취 보기
            {phrases.length > 0 && <span className="text-ink-muted">· {phrases.length}줄</span>}
          </button>
        )}
      </div>

      <div id="auto-call" className="w-full scroll-mt-6">
        <AutoCallCard native={native} enabled={autoOn} busy={autoBusy} onToggle={toggleAuto} note={diag} />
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
      {notice && !error && <p className="rounded-xl border border-amber-400/30 bg-amber-400/10 p-3 text-center text-xs text-amber-100">{notice}</p>}

      <section id="library" className="w-full scroll-mt-6">
        <div className="mb-3 flex items-end justify-between px-1">
          <div>
            <p className="text-[11px] uppercase tracking-[0.18em] text-ink-muted">내 녹음</p>
            {library.length > 0 && (
              <p className="mt-0.5 text-xs text-ink-muted">
                {library.length}개 · 총 {formatTotal(totalSec)}
              </p>
            )}
          </div>
          {native && (
            <>
              <input
                ref={importInput}
                type="file"
                accept="audio/*"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) void importFile(file);
                }}
              />
              <button
                onClick={() => importInput.current?.click()}
                disabled={importing !== null}
                className="flex h-8 items-center gap-1.5 rounded-full border border-line bg-surface/80 px-3 text-[11px] text-ink-muted transition hover:text-ink disabled:opacity-50"
              >
                {importing !== null ? `가져오는 중 ${importing}%` : "녹음 파일 가져오기"}
              </button>
            </>
          )}
        </div>
        {library.length === 0 ? (
          <div className="rounded-3xl border border-dashed border-white/10 py-10 text-center">
            <p className="text-sm text-ink-muted">아직 녹음이 없습니다</p>
            <p className="mt-1 text-xs text-ink-muted/70">녹음하거나 통화 자동 녹음을 켜면 여기에 쌓입니다.</p>
            <p className="mx-6 mt-3 text-[11px] leading-relaxed text-ink-muted/70">
              통화 중 앱 녹음이 막히는 기기라면, 휴대폰 기본 통화 녹음으로 녹음한 파일을 위의 ‘녹음 파일 가져오기’로 가져오세요.
            </p>
          </div>
        ) : (
          <ul className="space-y-2">
            {library.map((item) => (
              <LibraryRow
                key={item.id}
                item={item}
                transcribed={transcribed.has(String(item.startedAt))}
                busy={busy?.id === item.id ? busy.percent : null}
                onPlay={playUrl}
                onTranscribe={transcribeItem}
                onDelete={removeItem}
                seek={seek && seek.startedAt === item.startedAt ? { at: seek.at, nonce: seek.nonce } : null}
              />
            ))}
          </ul>
        )}
      </section>

      <CallConsentDialog open={consentOpen} onCancel={() => setConsentOpen(false)} onConfirm={confirmAuto} />
      <MainMenu open={menuOpen} onClose={() => setMenuOpen(false)} onNavigate={navigate} />
      <TranscriptScreen
        open={transcriptOpen}
        onClose={() => setTranscriptOpen(false)}
        live={{ active: recording, lines: toLines(phrases), interim, status: asr }}
        sessions={sessions}
        engine={{
          installed: engine.installed,
          progress: engine.progress,
          error: engine.error,
          speed: engine.speed ?? 0,
          onInstall: () => void installRecognizer(),
        }}
        onPlayAt={(startedAt, at) => {
          setTranscriptOpen(false);
          setSeek({ startedAt, at, nonce: Date.now() });
          window.setTimeout(() => document.getElementById("library")?.scrollIntoView({ behavior: "smooth", block: "start" }), 300);
        }}
        onEditLine={(startedAt, index, text) => {
          updateLine(startedAt, index, text);
          setSessions(loadTranscripts());
        }}
      />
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
