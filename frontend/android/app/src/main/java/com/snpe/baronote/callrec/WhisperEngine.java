package com.snpe.baronote.callrec;

import android.content.Context;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.ArrayList;
import java.util.List;

/**
 * On-device Korean speech recognition with Whisper (whisper.cpp, "small" multilingual model).
 * The model is downloaded once; afterwards recording and transcription work offline.
 */
final class WhisperEngine {
    static final int RATE = 16000;
    /** Quantized (5-bit) small multilingual model: about 40% of the full model's size and roughly twice as fast on phones. */
    static final String MODEL_NAME = "ggml-small-q5_1.bin";
    static final String MODEL_URL = "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/" + MODEL_NAME;
    /** The quantized model is about 190 MB; anything much smaller is an interrupted download. */
    static final long MIN_MODEL_BYTES = 150L * 1024 * 1024;

    interface Progress {
        void percent(int value);
    }

    /** One recognised segment, with its time in seconds from the start of the audio. */
    static final class Segment {
        final String text;
        final double startSec;

        Segment(String text, double startSec) {
            this.text = text;
            this.startSec = startSec;
        }
    }

    private static final Object LOCK = new Object();
    private static long handle = 0;
    private static volatile long loadMs = 0;
    /** Speed of the last transcription in times real time (2.0 = twice as fast as the audio). 0 = none yet. */
    private static volatile double lastSpeed = 0;

    /** Last measured speed (times real time), for the engine status panel. */
    static double lastSpeed() {
        return lastSpeed;
    }

    static long loadMs() {
        return loadMs;
    }

    private WhisperEngine() {}

    static File modelFile(Context context) {
        File dir = new File(context.getFilesDir(), "whisper");
        //noinspection ResultOfMethodCallIgnored
        dir.mkdirs();
        return new File(dir, MODEL_NAME);
    }

    static boolean installed(Context context) {
        File file = modelFile(context);
        return file.isFile() && file.length() >= MIN_MODEL_BYTES;
    }

    /** Loads the model into memory once (it takes a few seconds). Call from a background thread. */
    static void preload(Context context) {
        try {
            loadedHandle(context);
        } catch (IOException ignored) {
            // not installed yet; recording still works without transcription
        }
    }

    private static long loadedHandle(Context context) throws IOException {
        synchronized (LOCK) {
            if (handle == 0) {
                if (!installed(context)) throw new IOException("받아쓰기 엔진이 설치되어 있지 않습니다.");
                long started = System.currentTimeMillis();
                handle = WhisperNative.init(modelFile(context).getAbsolutePath());
                loadMs = System.currentTimeMillis() - started;
                if (handle == 0) throw new IOException("받아쓰기 엔진을 불러오지 못했습니다.");
            }
            return handle;
        }
    }

    /** Downloads the model (about 190 MB, once) into the app's private storage. */
    /**
     * Downloads the model, resuming a partial download when the server supports ranges (an interrupted download
     * continues where it stopped instead of starting over).
     */
    static void install(Context context, Progress progress) throws IOException {
        File target = modelFile(context);
        File part = new File(target.getParentFile(), MODEL_NAME + ".part");
        long existing = part.isFile() ? part.length() : 0;
        HttpURLConnection conn = (HttpURLConnection) new URL(MODEL_URL).openConnection();
        conn.setConnectTimeout(15000);
        conn.setReadTimeout(60000);
        conn.setInstanceFollowRedirects(true);
        if (existing > 0) conn.setRequestProperty("Range", "bytes=" + existing + "-");
        try {
            int code = conn.getResponseCode();
            boolean resume = existing > 0 && code == HttpURLConnection.HTTP_PARTIAL;
            if (!resume && code != HttpURLConnection.HTTP_OK) {
                throw new IOException("모델 서버 응답 오류 (" + code + ")");
            }
            if (!resume) existing = 0;
            long total = conn.getContentLengthLong() > 0 ? existing + conn.getContentLengthLong() : 0;
            long done = existing;
            try (InputStream in = conn.getInputStream(); OutputStream out = new FileOutputStream(part, resume)) {
                byte[] buffer = new byte[256 * 1024];
                int last = -1;
                int n;
                while ((n = in.read(buffer)) != -1) {
                    out.write(buffer, 0, n);
                    done += n;
                    if (total > 0) {
                        int p = (int) (done * 100 / total);
                        if (p != last) {
                            last = p;
                            progress.percent(p);
                        }
                    }
                }
            }
        } finally {
            conn.disconnect();
        }
        if (part.length() < MIN_MODEL_BYTES) {
            //noinspection ResultOfMethodCallIgnored
            part.delete();
            throw new IOException("모델 파일이 완전하지 않습니다. 다시 시도해 주세요.");
        }
        synchronized (LOCK) {
            if (handle != 0) {
                WhisperNative.free(handle);
                handle = 0;
            }
            //noinspection ResultOfMethodCallIgnored
            target.delete();
            if (!part.renameTo(target)) throw new IOException("모델 파일을 저장하지 못했습니다.");
        }
    }

    /** Transcribes 16 kHz mono samples (values in -1..1). Serialised: the model is used by one caller at a time. */
    static List<Segment> transcribe(Context context, float[] samples, double offsetSec) throws IOException {
        synchronized (LOCK) {
            long h = loadedHandle(context);
            long started = System.nanoTime();
            // Encoder frames are 20 ms: audio shorter than 30 s gets an encoder just long enough for it (plus margin).
            double seconds = samples.length / (double) RATE;
            int audioCtx = seconds < 30.0 ? Math.min(1500, (int) Math.ceil(seconds * 50) + 32) : 0;
            String result = WhisperNative.transcribe(h, samples, threads(), audioCtx);
            double elapsedSec = (System.nanoTime() - started) / 1e9;
            double audioSec = samples.length / (double) RATE;
            if (elapsedSec > 0) lastSpeed = audioSec / elapsedSec;
            if (result == null) return new ArrayList<>();
            return parse(result, offsetSec);
        }
    }

    private static List<Segment> parse(String result, double offsetSec) {
        List<Segment> out = new ArrayList<>();
        String previous = null;
        for (String line : result.split("\n")) {
            String[] parts = line.split("\t", 3);
            if (parts.length < 3) continue;
            String text = parts[2].trim();
            if (text.isEmpty()) continue;
            // Drop phrases Whisper invents over quiet audio, and repeats of the line before.
            if (SpeechGate.isHallucination(text, previous)) continue;
            try {
                double start2 = Double.parseDouble(parts[0]) / 1000.0;
                out.add(new Segment(text, offsetSec + start2));
                previous = text;
            } catch (NumberFormatException ignored) {
                // malformed line: skip
            }
        }
        return out;
    }

    static int threads() {
        return Math.max(2, Math.min(4, Runtime.getRuntime().availableProcessors()));
    }
}
