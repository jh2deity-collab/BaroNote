package com.snpe.baronote.callrec;

import android.content.Context;
import android.media.AudioFormat;
import android.media.AudioRecord;
import android.media.MediaCodec;
import android.media.MediaExtractor;
import android.media.MediaFormat;
import android.media.MediaRecorder;

import org.json.JSONArray;
import org.json.JSONObject;
import org.vosk.Model;
import org.vosk.Recognizer;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.io.RandomAccessFile;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.ShortBuffer;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;

/**
 * On-device Korean speech recognition with Vosk.
 *
 * One microphone capture feeds both the WAV file and the recognizer, so recording and live transcription never
 * compete for the microphone. Saved files (WAV or m4a) are transcribed by decoding them to 16 kHz mono PCM.
 */
final class VoskEngine {
    static final int RATE = 16000;
    /** Speech starts well above this; removing lower rumble helps the recognizer more than it hurts. */
    static final double HIGH_PASS_HZ = 80.0;
    static final String MODEL_NAME = "vosk-model-small-ko-0.22";
    static final String MODEL_URL = "https://alphacephei.com/vosk/models/" + MODEL_NAME + ".zip";
    private static final int WAV_HEADER = 44;

    interface Listener {
        void partial(String text);

        void result(String text, double atSec);

        void status(String state, String message);
    }

    interface Progress {
        void percent(int value);
    }

    private interface Sink {
        void pcm(byte[] bytes, int count) throws Exception;
    }

    private static Model model;

    /** A live recording in progress. */
    static final class Live {
        final AudioRecord audio;
        final Recognizer recognizer;
        final RandomAccessFile file;
        final Listener listener;
        Thread thread;
        volatile boolean running = true;
        long dataBytes = 0;
        AudioDsp.HighPass highPass;
        AudioDsp.Agc agc;

        Live(AudioRecord audio, Recognizer recognizer, RandomAccessFile file, Listener listener) {
            this.audio = audio;
            this.recognizer = recognizer;
            this.file = file;
            this.listener = listener;
        }
    }

    static File root(Context context) {
        File dir = new File(context.getFilesDir(), "vosk");
        //noinspection ResultOfMethodCallIgnored
        dir.mkdirs();
        return dir;
    }

    static File modelDir(Context context) {
        return new File(root(context), MODEL_NAME);
    }

    static boolean installed(Context context) {
        return new File(modelDir(context), "am").isDirectory();
    }

    private static synchronized Model model(Context context) throws IOException {
        if (model == null) {
            if (!installed(context)) throw new IOException("받아쓰기 엔진이 설치되어 있지 않습니다.");
            model = new Model(modelDir(context).getAbsolutePath());
        }
        return model;
    }

    /** Loads the model ahead of time (in the background), so the first recording does not stall the screen. */
    static void preload(Context context) {
        try {
            model(context);
        } catch (IOException ignored) {
            // not installed yet; recording still works without transcription
        }
    }

    /** Downloads the Korean model once (about 87 MB) and unpacks it into the app's private storage. */
    static void install(Context context, Progress progress) throws IOException {
        File zip = new File(context.getCacheDir(), MODEL_NAME + ".zip");
        HttpURLConnection conn = (HttpURLConnection) new URL(MODEL_URL).openConnection();
        conn.setConnectTimeout(15000);
        conn.setReadTimeout(30000);
        conn.setInstanceFollowRedirects(true);
        try {
            long total = conn.getContentLengthLong();
            try (InputStream in = conn.getInputStream(); OutputStream out = new java.io.FileOutputStream(zip)) {
                byte[] buffer = new byte[64 * 1024];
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

        synchronized (VoskEngine.class) {
            model = null;
        }
        File base = root(context).getCanonicalFile();
        try (ZipInputStream zin = new ZipInputStream(new FileInputStream(zip))) {
            ZipEntry entry;
            while ((entry = zin.getNextEntry()) != null) {
                File target = new File(base, entry.getName()).getCanonicalFile();
                // Refuse entries that would leave the model folder.
                if (!target.getPath().startsWith(base.getPath() + File.separator)) {
                    throw new IOException("잘못된 모델 파일 경로입니다.");
                }
                if (entry.isDirectory()) {
                    //noinspection ResultOfMethodCallIgnored
                    target.mkdirs();
                    continue;
                }
                //noinspection ResultOfMethodCallIgnored
                target.getParentFile().mkdirs();
                try (OutputStream out = new java.io.FileOutputStream(target)) {
                    copy(zin, out);
                }
            }
        } finally {
            //noinspection ResultOfMethodCallIgnored
            zip.delete();
        }
        if (!installed(context)) throw new IOException("모델 파일을 확인하지 못했습니다.");
    }

    /** Starts recording to a WAV file and, when the model is installed, live transcription from the same input. */
    static Live startLive(Context context, File target, Listener listener) throws Exception {
        int min = AudioRecord.getMinBufferSize(RATE, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT);
        AudioRecord audio = null;
        // VOICE_RECOGNITION is the source meant for speech; MIC is the fallback.
        for (int source : new int[]{MediaRecorder.AudioSource.VOICE_RECOGNITION, MediaRecorder.AudioSource.MIC}) {
            AudioRecord candidate = new AudioRecord(source, RATE, AudioFormat.CHANNEL_IN_MONO,
                    AudioFormat.ENCODING_PCM_16BIT, Math.max(min, 8192));
            if (candidate.getState() == AudioRecord.STATE_INITIALIZED) {
                audio = candidate;
                break;
            }
            candidate.release();
        }
        if (audio == null) throw new IOException("마이크를 열 수 없습니다. 다른 앱이 마이크를 쓰고 있는지 확인하세요.");

        Recognizer recognizer = null;
        if (installed(context)) {
            recognizer = new Recognizer(model(context), RATE);
            recognizer.setWords(true);
        }
        RandomAccessFile file = new RandomAccessFile(target, "rw");
        file.setLength(0);
        file.write(wavHeader(0));

        Live live = new Live(audio, recognizer, file, listener);
        live.highPass = new AudioDsp.HighPass(RATE, HIGH_PASS_HZ);
        live.agc = new AudioDsp.Agc();
        audio.startRecording();
        live.thread = new Thread(() -> loop(live), "baronote-live");
        live.thread.start();
        return live;
    }

    /** Stops the recording and fixes the WAV header so the file plays back. */
    static void stopLive(Live live) throws IOException {
        live.running = false;
        try {
            if (live.thread != null) live.thread.join(5000);
        } catch (InterruptedException ignored) {
            Thread.currentThread().interrupt();
        }
        try {
            live.audio.stop();
        } catch (IllegalStateException ignored) {
            // already stopped
        }
        live.audio.release();
        live.file.seek(0);
        live.file.write(wavHeader(live.dataBytes));
        live.file.close();
    }

    private static void loop(Live live) {
        byte[] buffer = new byte[3200]; // 100 ms at 16 kHz, 16-bit mono
        try {
            while (live.running) {
                int n = live.audio.read(buffer, 0, buffer.length);
                if (n <= 0) continue;
                live.file.write(buffer, 0, n);
                live.dataBytes += n;
                if (live.recognizer != null) {
                    // The file keeps the original audio; only the recognizer gets the conditioned signal.
                    highPassBytes(buffer, n, live.highPass);
                    agcBytes(buffer, n, live.agc);
                    if (live.recognizer.acceptWaveForm(buffer, n)) {
                        emitFinal(live, live.recognizer.getResult());
                    } else {
                        String partial = new JSONObject(live.recognizer.getPartialResult()).optString("partial", "").trim();
                        if (!partial.isEmpty()) live.listener.partial(partial);
                    }
                }
            }
            if (live.recognizer != null) {
                emitFinal(live, live.recognizer.getFinalResult());
                live.recognizer.close();
            }
        } catch (Exception e) {
            live.listener.status("error", "녹음 중 오류: " + e.getMessage());
        }
    }

    private static void emitFinal(Live live, String json) throws Exception {
        JSONObject object = new JSONObject(json);
        String text = object.optString("text", "").trim();
        if (text.isEmpty()) return;
        live.listener.result(text, startOf(object, (live.dataBytes / 2.0) / RATE));
    }

    /** Transcribes a saved recording (WAV or m4a). Returns [{text, at}] with times in seconds. */
    static JSONArray transcribe(Context context, File file, Progress progress) throws Exception {
        Recognizer recognizer = new Recognizer(model(context), RATE);
        recognizer.setWords(true);
        JSONArray lines = new JSONArray();
        try {
            Sink sink = (bytes, count) -> {
                if (recognizer.acceptWaveForm(bytes, count)) addLine(lines, recognizer.getResult());
            };
            if (file.getName().endsWith(".wav")) {
                readWav(file, sink, progress);
            } else {
                decodeCompressed(file, sink, progress);
            }
            addLine(lines, recognizer.getFinalResult());
        } finally {
            recognizer.close();
        }
        return lines;
    }

    private static void addLine(JSONArray lines, String json) throws Exception {
        JSONObject object = new JSONObject(json);
        String text = object.optString("text", "").trim();
        if (text.isEmpty()) return;
        JSONObject line = new JSONObject();
        line.put("text", text);
        line.put("at", startOf(object, 0));
        lines.put(line);
    }

    private static double startOf(JSONObject result, double fallback) {
        JSONArray words = result.optJSONArray("result");
        if (words != null && words.length() > 0) {
            return words.optJSONObject(0).optDouble("start", fallback);
        }
        return fallback;
    }

    private static void readWav(File file, Sink sink, Progress progress) throws Exception {
        try (RandomAccessFile raf = new RandomAccessFile(file, "r")) {
            raf.seek(WAV_HEADER);
            long total = Math.max(1, raf.length() - WAV_HEADER);
            AudioDsp.HighPass hp = new AudioDsp.HighPass(RATE, HIGH_PASS_HZ);
            AudioDsp.Agc agc = new AudioDsp.Agc();
            byte[] buffer = new byte[3200];
            long done = 0;
            int last = -1;
            int n;
            while ((n = raf.read(buffer)) != -1) {
                highPassBytes(buffer, n, hp);
                agcBytes(buffer, n, agc);
                sink.pcm(buffer, n);
                done += n;
                int p = (int) (done * 100 / total);
                if (p != last) {
                    last = p;
                    progress.percent(p);
                }
            }
        }
    }

    /** Decodes an AAC/m4a recording to 16 kHz mono 16-bit PCM and passes it to the sink. */
    private static void decodeCompressed(File file, Sink sink, Progress progress) throws Exception {
        MediaExtractor extractor = new MediaExtractor();
        extractor.setDataSource(file.getAbsolutePath());
        int track = -1;
        MediaFormat format = null;
        for (int i = 0; i < extractor.getTrackCount(); i++) {
            MediaFormat f = extractor.getTrackFormat(i);
            String mime = f.getString(MediaFormat.KEY_MIME);
            if (mime != null && mime.startsWith("audio/")) {
                track = i;
                format = f;
                break;
            }
        }
        if (track < 0 || format == null) throw new IOException("음성 트랙을 찾지 못했습니다.");
        extractor.selectTrack(track);
        long durationUs = format.containsKey(MediaFormat.KEY_DURATION) ? format.getLong(MediaFormat.KEY_DURATION) : 0;
        int sourceRate = format.getInteger(MediaFormat.KEY_SAMPLE_RATE);
        int channels = format.getInteger(MediaFormat.KEY_CHANNEL_COUNT);
        AudioDsp.Resampler resampler = new AudioDsp.Resampler(sourceRate, RATE);
        AudioDsp.HighPass highPass = new AudioDsp.HighPass(RATE, HIGH_PASS_HZ);
        AudioDsp.Agc agc = new AudioDsp.Agc();

        MediaCodec codec = MediaCodec.createDecoderByType(format.getString(MediaFormat.KEY_MIME));
        codec.configure(format, null, null, 0);
        codec.start();

        MediaCodec.BufferInfo info = new MediaCodec.BufferInfo();
        boolean inputDone = false;
        boolean outputDone = false;
        int lastPercent = -1;
        try {
            while (!outputDone) {
                if (!inputDone) {
                    int index = codec.dequeueInputBuffer(10000);
                    if (index >= 0) {
                        ByteBuffer buffer = codec.getInputBuffer(index);
                        int size = extractor.readSampleData(buffer, 0);
                        if (size < 0) {
                            codec.queueInputBuffer(index, 0, 0, 0, MediaCodec.BUFFER_FLAG_END_OF_STREAM);
                            inputDone = true;
                        } else {
                            codec.queueInputBuffer(index, 0, size, extractor.getSampleTime(), 0);
                            extractor.advance();
                            if (durationUs > 0) {
                                int p = (int) (extractor.getSampleTime() * 100 / durationUs);
                                if (p != lastPercent) {
                                    lastPercent = p;
                                    progress.percent(Math.min(100, p));
                                }
                            }
                        }
                    }
                }
                int outIndex = codec.dequeueOutputBuffer(info, 10000);
                if (outIndex >= 0) {
                    if (info.size > 0) {
                        ByteBuffer out = codec.getOutputBuffer(outIndex);
                        out.position(info.offset);
                        out.limit(info.offset + info.size);
                        out.order(ByteOrder.LITTLE_ENDIAN);
                        ShortBuffer samples = out.asShortBuffer();
                        int frames = samples.remaining() / channels;
                        float[] mono = new float[frames];
                        for (int f = 0; f < frames; f++) {
                            float sum = 0f;
                            for (int c = 0; c < channels; c++) sum += samples.get();
                            mono[f] = sum / channels;
                        }
                        emit(resampler.push(mono, mono.length, false), highPass, agc, sink);
                    }
                    codec.releaseOutputBuffer(outIndex, false);
                    if ((info.flags & MediaCodec.BUFFER_FLAG_END_OF_STREAM) != 0) outputDone = true;
                }
            }
            emit(resampler.push(new float[0], 0, true), highPass, agc, sink);
        } finally {
            codec.stop();
            codec.release();
            extractor.release();
        }
        progress.percent(100);
    }

    /** Removes rumble and DC from 16-bit little-endian PCM in place, before it reaches the recognizer. */
    private static void highPassBytes(byte[] b, int n, AudioDsp.HighPass hp) {
        for (int i = 0; i + 1 < n; i += 2) {
            short s = (short) ((b[i] & 0xff) | (b[i + 1] << 8));
            int v = clamp(Math.round(hp.process(s)));
            b[i] = (byte) v;
            b[i + 1] = (byte) (v >> 8);
        }
    }

    /** Levels 16-bit little-endian PCM toward a consistent volume, in place (see AudioDsp.Agc). */
    private static void agcBytes(byte[] b, int n, AudioDsp.Agc agc) {
        for (int i = 0; i + 1 < n; i += 2) {
            short s = (short) ((b[i] & 0xff) | (b[i + 1] << 8));
            int v = clamp(Math.round(agc.process(s)));
            b[i] = (byte) v;
            b[i + 1] = (byte) (v >> 8);
        }
    }

    /** Converts resampled samples (16-bit scale) to PCM bytes, conditions them, and passes them to the sink. */
    private static void emit(float[] samples, AudioDsp.HighPass hp, AudioDsp.Agc agc, Sink sink) throws Exception {
        if (samples.length == 0) return;
        byte[] bytes = new byte[samples.length * 2];
        for (int i = 0; i < samples.length; i++) {
            int v = clamp(Math.round(agc.process(hp.process(samples[i]))));
            bytes[2 * i] = (byte) v;
            bytes[2 * i + 1] = (byte) (v >> 8);
        }
        sink.pcm(bytes, bytes.length);
    }

    private static int clamp(int v) {
        return Math.max(-32768, Math.min(32767, v));
    }

    /** 44-byte PCM WAV header for 16 kHz, mono, 16-bit. */
    static byte[] wavHeader(long dataBytes) {
        ByteBuffer b = ByteBuffer.allocate(WAV_HEADER).order(ByteOrder.LITTLE_ENDIAN);
        b.put("RIFF".getBytes()).putInt((int) (36 + dataBytes)).put("WAVE".getBytes());
        b.put("fmt ".getBytes()).putInt(16).putShort((short) 1).putShort((short) 1)
                .putInt(RATE).putInt(RATE * 2).putShort((short) 2).putShort((short) 16);
        b.put("data".getBytes()).putInt((int) dataBytes);
        return b.array();
    }

    private static void copy(InputStream in, OutputStream out) throws IOException {
        byte[] buffer = new byte[64 * 1024];
        int n;
        while ((n = in.read(buffer)) != -1) out.write(buffer, 0, n);
    }

    static byte[] readAll(InputStream in) throws IOException {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        copy(in, out);
        return out.toByteArray();
    }

    private VoskEngine() {}
}
