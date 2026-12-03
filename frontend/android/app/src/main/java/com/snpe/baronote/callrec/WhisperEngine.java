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
    static final String MODEL_NAME = "ggml-small.bin";
    static final String MODEL_URL = "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/" + MODEL_NAME;
    /** The complete model is about 488 MB; anything much smaller is an interrupted download. */
    static final long MIN_MODEL_BYTES = 400L * 1024 * 1024;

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
                handle = WhisperNative.init(modelFile(context).getAbsolutePath());
                if (handle == 0) throw new IOException("받아쓰기 엔진을 불러오지 못했습니다.");
            }
            return handle;
        }
    }

    /** Downloads the model (about 488 MB, once) into the app's private storage. */
    static void install(Context context, Progress progress) throws IOException {
        File target = modelFile(context);
        File part = new File(target.getParentFile(), MODEL_NAME + ".part");
        HttpURLConnection conn = (HttpURLConnection) new URL(MODEL_URL).openConnection();
        conn.setConnectTimeout(15000);
        conn.setReadTimeout(60000);
        conn.setInstanceFollowRedirects(true);
        try {
            long total = conn.getContentLengthLong();
            try (InputStream in = conn.getInputStream(); OutputStream out = new FileOutputStream(part)) {
                byte[] buffer = new byte[256 * 1024];
                long done = 0;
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
            String result = WhisperNative.transcribe(h, samples, threads());
            if (result == null) return new ArrayList<>();
            return parse(result, offsetSec);
        }
    }

    private static List<Segment> parse(String result, double offsetSec) {
        List<Segment> out = new ArrayList<>();
        for (String line : result.split("\n")) {
            String[] parts = line.split("\t", 3);
            if (parts.length < 3) continue;
            String text = parts[2].trim();
            if (text.isEmpty()) continue;
            try {
                double start = Double.parseDouble(parts[0]) / 1000.0;
                out.add(new Segment(text, offsetSec + start));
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
