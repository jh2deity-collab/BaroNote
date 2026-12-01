package com.snpe.baronote.callrec;

import java.util.Arrays;

/**
 * Audio conditioning for speech recognition. Pure Java (no Android APIs), so it can be tested on any JVM.
 *
 * - HighPass: removes rumble and DC offset (handling noise, table and wind) before the recognizer.
 * - Resampler: converts any sample rate to the recognizer's rate with a band-limited windowed-sinc filter.
 *   Plain linear interpolation (what the first version used) folds high frequencies back into the speech band
 *   (aliasing), which blurs consonants and costs recognition accuracy.
 */
public final class AudioDsp {
    private AudioDsp() {}

    /** First-order high-pass filter. Stateful: use one instance per stream. */
    public static final class HighPass {
        private final float a;
        private float prevIn;
        private float prevOut;

        public HighPass(int sampleRate, double cutoffHz) {
            double rc = 1.0 / (2.0 * Math.PI * cutoffHz);
            double dt = 1.0 / sampleRate;
            this.a = (float) (rc / (rc + dt));
        }

        public float process(float x) {
            float y = a * (prevOut + x - prevIn);
            prevIn = x;
            prevOut = y;
            return y;
        }
    }

    /** Streaming band-limited resampler. Feed chunks with push(); call push(empty, 0, true) at the end. */
    public static final class Resampler {
        private static final int HALF = 16; // taps on each side of the centre (32 in total)

        private final double step;   // source samples per output sample
        private final double fc;     // cutoff in cycles per source sample
        private float[] buf = new float[0];
        private long bufStart = 0;   // absolute source index of buf[0]
        private double pos = 0.0;    // absolute source position of the next output sample

        public Resampler(int sourceRate, int targetRate) {
            this.step = (double) sourceRate / targetRate;
            // Keep 90% of the target Nyquist, so nothing above it can fold back into the band.
            this.fc = 0.5 * Math.min(1.0, (double) targetRate / sourceRate) * 0.9;
        }

        /** Returns the output samples that are ready. */
        public float[] push(float[] in, int n, boolean end) {
            float[] merged = new float[buf.length + n];
            System.arraycopy(buf, 0, merged, 0, buf.length);
            System.arraycopy(in, 0, merged, buf.length, n);
            buf = merged;
            long bufEnd = bufStart + buf.length;

            float[] out = new float[(int) (n / step) + 4];
            int count = 0;
            while (true) {
                long centre = (long) Math.floor(pos);
                // The kernel looks HALF samples ahead; wait for them unless this is the end of the stream.
                if (!end && centre + HALF >= bufEnd) break;
                if (centre >= bufEnd) break;
                if (count == out.length) out = Arrays.copyOf(out, out.length * 2);
                out[count++] = interpolate(pos);
                pos += step;
            }

            long keep = (long) Math.floor(pos) - HALF;
            if (keep > bufStart) {
                int drop = (int) (keep - bufStart);
                float[] rest = new float[buf.length - drop];
                System.arraycopy(buf, drop, rest, 0, rest.length);
                buf = rest;
                bufStart = keep;
            }
            return Arrays.copyOf(out, count);
        }

        private float interpolate(double centre) {
            long c = (long) Math.floor(centre);
            double sum = 0.0;
            double norm = 0.0;
            for (long k = c - HALF + 1; k <= c + HALF; k++) {
                double w = kernel(centre - k);
                sum += w * sample(k);
                norm += w;
            }
            return norm == 0.0 ? 0f : (float) (sum / norm); // normalised: unity gain at DC
        }

        /** Windowed-sinc low-pass kernel, x in source samples. */
        private double kernel(double x) {
            if (Math.abs(x) >= HALF) return 0.0;
            double t = 2.0 * fc * x;
            double sinc = Math.abs(t) < 1e-9 ? 1.0 : Math.sin(Math.PI * t) / (Math.PI * t);
            double window = 0.5 + 0.5 * Math.cos(Math.PI * x / HALF); // Hann
            return 2.0 * fc * sinc * window;
        }

        private float sample(long absolute) {
            long i = absolute - bufStart;
            if (i < 0 || i >= buf.length) return 0f;
            return buf[(int) i];
        }
    }
}
