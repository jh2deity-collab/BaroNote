package com.snpe.baronote.callrec;

/** JNI entry points of whisper.cpp (see cpp/whisper_jni.cpp). */
final class WhisperNative {
    static {
        System.loadLibrary("baronote_whisper");
    }

    private WhisperNative() {}

    /** Loads a ggml Whisper model file. Returns a handle, or 0 when the model could not be loaded. */
    static native long init(String modelPath);

    static native void free(long handle);

    /**
     * Transcribes 16 kHz mono samples. audioCtx limits the encoder to the length of the audio (in 20 ms frames, 0 = the
     * default 30 s): short live windows then cost far less than a full 30 s pass. Returns
     * "start_ms<TAB>end_ms<TAB>text" lines, one per segment.
     */
    static native String transcribe(long handle, float[] samples, int threads, int audioCtx);
}
