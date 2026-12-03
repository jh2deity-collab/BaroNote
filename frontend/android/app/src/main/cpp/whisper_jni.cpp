// JNI bridge between the BaroNote app and whisper.cpp (on-device speech recognition).
#include <jni.h>
#include <android/log.h>

#include <string>

#include "whisper.h"

#define LOG_TAG "BaroNoteWhisper"

namespace {
// What the app tells Whisper about the speech: Korean, and a prompt that favours complete, punctuated sentences.
const char *KOREAN_PROMPT = "한국어 대화입니다. 문장을 완성해서 정확하게 받아 적습니다.";
}

extern "C" JNIEXPORT jlong JNICALL
Java_com_snpe_baronote_callrec_WhisperNative_init(JNIEnv *env, jclass, jstring path) {
    const char *model = env->GetStringUTFChars(path, nullptr);
    whisper_context_params params = whisper_context_default_params();
    params.use_gpu = false;
    whisper_context *ctx = whisper_init_from_file_with_params(model, params);
    env->ReleaseStringUTFChars(path, model);
    if (ctx == nullptr) {
        __android_log_print(ANDROID_LOG_ERROR, LOG_TAG, "could not load the model");
    }
    return reinterpret_cast<jlong>(ctx);
}

extern "C" JNIEXPORT void JNICALL
Java_com_snpe_baronote_callrec_WhisperNative_free(JNIEnv *, jclass, jlong handle) {
    if (handle != 0) whisper_free(reinterpret_cast<whisper_context *>(handle));
}

// Transcribes 16 kHz mono float samples. Returns lines "start_ms<TAB>end_ms<TAB>text", one per segment.
// Returns an empty string when recognition failed.
extern "C" JNIEXPORT jstring JNICALL
Java_com_snpe_baronote_callrec_WhisperNative_transcribe(JNIEnv *env, jclass, jlong handle, jfloatArray samples,
                                                        jint threads, jint audioCtx) {
    whisper_context *ctx = reinterpret_cast<whisper_context *>(handle);
    if (ctx == nullptr || samples == nullptr) return env->NewStringUTF("");

    jsize count = env->GetArrayLength(samples);
    jfloat *pcm = env->GetFloatArrayElements(samples, nullptr);

    whisper_full_params params = whisper_full_default_params(WHISPER_SAMPLING_GREEDY);
    params.n_threads = threads > 0 ? threads : 4;
    params.language = "ko";
    params.detect_language = false;
    params.translate = false;
    params.no_timestamps = false;
    params.single_segment = false;
    params.print_progress = false;
    params.print_realtime = false;
    params.print_timestamps = false;
    params.print_special = false;
    params.initial_prompt = KOREAN_PROMPT;
    // Short audio: shrink the encoder to the audio length instead of padding every window to 30 s.
    params.audio_ctx = audioCtx > 0 ? audioCtx : 0;

    int rc = whisper_full(ctx, params, pcm, count);
    env->ReleaseFloatArrayElements(samples, pcm, JNI_ABORT);
    if (rc != 0) {
        __android_log_print(ANDROID_LOG_ERROR, LOG_TAG, "whisper_full failed: %d", rc);
        return env->NewStringUTF("");
    }

    std::string out;
    const int segments = whisper_full_n_segments(ctx);
    for (int i = 0; i < segments; ++i) {
        // Whisper timestamps are in units of 10 ms.
        const long long t0 = whisper_full_get_segment_t0(ctx, i) * 10;
        const long long t1 = whisper_full_get_segment_t1(ctx, i) * 10;
        const char *text = whisper_full_get_segment_text(ctx, i);
        if (text == nullptr) continue;
        out += std::to_string(t0) + "\t" + std::to_string(t1) + "\t" + text + "\n";
    }
    return env->NewStringUTF(out.c_str());
}
