package com.snpe.baronote.callrec;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.Locale;

/**
 * Speech gate in front of Whisper (pure Java, no Android APIs, so it is testable on any JVM).
 *
 * - Voice activity: finds the stretches that contain speech, so silence is not sent to the model. This saves most of
 *   the work on a recording with pauses and removes the phantom text Whisper tends to write for silence.
 * - Hallucination filter: drops the stock phrases Whisper invents on quiet audio, and repeated lines.
 *
 * Energy-based: the noise floor is the quiet part of the audio; speech is anything clearly above it.
 */
final class SpeechGate {
    private SpeechGate() {}

    static final int RATE = 16000;
    /** 30 ms analysis frames. */
    static final int FRAME = RATE * 30 / 1000;
    /** Speech continues this many frames after it drops, so word endings are kept (300 ms). */
    static final int HANGOVER = 10;
    /** Pauses shorter than this many frames (480 ms) are bridged, so one sentence is not cut in two. */
    static final int MAX_GAP = 16;
    /** Speech shorter than this many frames (240 ms) is a click, not a word. */
    static final int MIN_SPEECH = 8;
    /** Quietest level counted as speech (about -48 dBFS): below it the audio is treated as silence. */
    static final double MIN_THRESHOLD = 0.004;

    /**
     * Sample ranges [start, end) of the audio that contain speech, in samples (16 kHz). Input values are in -1..1.
     */
    static List<int[]> speechRanges(float[] x, int n) {
        List<int[]> out = new ArrayList<>();
        int frames = n / FRAME;
        if (frames == 0) return out;

        double[] level = new double[frames];
        for (int f = 0; f < frames; f++) {
            double sum = 0;
            int base = f * FRAME;
            for (int i = 0; i < FRAME; i++) {
                double v = x[base + i];
                sum += v * v;
            }
            level[f] = Math.sqrt(sum / FRAME);
        }

        // Noise floor: the quietest fifth of the frames.
        double[] sorted = Arrays.copyOf(level, frames);
        Arrays.sort(sorted);
        double floor = sorted[Math.max(0, frames / 5)];
        double threshold = Math.max(MIN_THRESHOLD, floor * 3.0);

        boolean[] speech = new boolean[frames];
        for (int f = 0; f < frames; f++) speech[f] = level[f] > threshold;

        // Hangover: keep the frames just after speech.
        boolean[] kept = new boolean[frames];
        int tail = -1;
        for (int f = 0; f < frames; f++) {
            if (speech[f]) tail = f + HANGOVER;
            kept[f] = f <= tail;
        }

        // Runs of speech, bridging short pauses and dropping clicks.
        int start = -1;
        int gapStart = -1;
        for (int f = 0; f <= frames; f++) {
            boolean on = f < frames && kept[f];
            if (on) {
                if (start < 0) start = f;
                gapStart = -1;
            } else if (start >= 0) {
                if (gapStart < 0) gapStart = f;
                if (f == frames || f - gapStart >= MAX_GAP) {
                    int end = gapStart;
                    if (end - start >= MIN_SPEECH) out.add(new int[]{start * FRAME, end * FRAME});
                    start = -1;
                    gapStart = -1;
                }
            }
        }
        return mergeAdjacent(out);
    }

    /** Ranges that touch after the gap rule still get joined. */
    private static List<int[]> mergeAdjacent(List<int[]> ranges) {
        List<int[]> out = new ArrayList<>();
        for (int[] r : ranges) {
            if (!out.isEmpty() && out.get(out.size() - 1)[1] >= r[0]) {
                out.get(out.size() - 1)[1] = Math.max(out.get(out.size() - 1)[1], r[1]);
            } else {
                out.add(new int[]{r[0], r[1]});
            }
        }
        return out;
    }

    static boolean hasSpeech(float[] x, int n) {
        return !speechRanges(x, n).isEmpty();
    }

    /* ---- hallucination filter ------------------------------------------------ */

    /** Phrases Whisper tends to invent over silence or music (compared without spaces and punctuation). */
    private static final String[] STOCK_PHRASES = {
            "감사합니다", "시청해주셔서감사합니다", "구독과좋아요", "좋아요와구독", "다음영상에서만나요",
            "자막제공", "자막by", "mbc뉴스", "이영상은", "다음에만나요", "끝까지시청해주셔서감사합니다"
    };

    /** True when the text is a likely hallucination, or an exact repeat of the previous line. */
    static boolean isHallucination(String text, String previous) {
        String key = normalize(text);
        if (key.length() < 2) return true;
        if (previous != null && key.equals(normalize(previous))) return true;
        if (key.length() <= 24) {
            for (String phrase : STOCK_PHRASES) {
                if (key.equals(phrase) || (key.contains(phrase) && key.length() <= phrase.length() + 4)) return true;
            }
        }
        return false;
    }

    static String normalize(String text) {
        return text.replaceAll("[\\s\\p{Punct}·…“”‘’]+", "").toLowerCase(Locale.ROOT);
    }
}
