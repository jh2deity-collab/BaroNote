package com.snpe.baronote.callrec;

import android.Manifest;
import android.content.Intent;
import android.media.MediaRecorder;
import android.net.Uri;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.speech.RecognitionListener;
import android.speech.RecognizerIntent;
import android.speech.SpeechRecognizer;
import android.os.Build;
import android.provider.Settings;
import android.util.Base64;

import androidx.core.content.ContextCompat;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.util.ArrayList;
import java.util.Locale;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/** Bridge for the web layer: start/stop auto call recording and hand finished recordings to the web app. */
@CapacitorPlugin(
        name = "CallRecorder",
        permissions = {
                @Permission(strings = {Manifest.permission.RECORD_AUDIO}, alias = "microphone"),
                @Permission(strings = {Manifest.permission.READ_PHONE_STATE}, alias = "phone"),
                @Permission(strings = {Manifest.permission.POST_NOTIFICATIONS}, alias = "notifications")
        }
)
public class CallRecorderPlugin extends Plugin {
    // call-<startMs>-<durationMs>.m4a: an automatic call recording. rec-<...>.m4a: a manual recording.
    private static final Pattern FILE_NAME = Pattern.compile("(call|rec)-(\\d+)-(\\d+)\\.m4a");

    // The manual recording in progress (one at a time). Native, so it does not depend on the WebView.
    private static MediaRecorder manualRecorder;
    private static File manualFile;
    private static long manualStartedAt;

    /** Start a manual recording with the native recorder. Resolves with { started_ms }. */
    @PluginMethod
    public void recordStart(PluginCall call) {
        if (!state("microphone").equals("granted")) {
            call.reject("마이크 권한이 꺼져 있습니다.");
            return;
        }
        if (manualRecorder != null) {
            call.reject("이미 녹음 중입니다.");
            return;
        }
        long startedAt = System.currentTimeMillis();
        File file = new File(CallRecordingService.callsDir(getContext()), "pending-rec-" + startedAt + ".tmp");
        MediaRecorder recorder = new MediaRecorder();
        try {
            recorder.setAudioSource(MediaRecorder.AudioSource.MIC);
            recorder.setOutputFormat(MediaRecorder.OutputFormat.MPEG_4);
            recorder.setAudioEncoder(MediaRecorder.AudioEncoder.AAC);
            recorder.setAudioSamplingRate(44100);
            recorder.setAudioEncodingBitRate(64000);
            recorder.setOutputFile(file.getAbsolutePath());
            recorder.prepare();
            recorder.start();
        } catch (Exception e) {
            recorder.release();
            //noinspection ResultOfMethodCallIgnored
            file.delete();
            call.reject("녹음을 시작하지 못했습니다: " + e.getMessage());
            return;
        }
        manualRecorder = recorder;
        manualFile = file;
        manualStartedAt = startedAt;
        JSObject result = new JSObject();
        result.put("started_ms", startedAt);
        call.resolve(result);
    }

    /** Stop the manual recording and save it to the library folder. Resolves with { name }. */
    @PluginMethod
    public void recordStop(PluginCall call) {
        if (manualRecorder == null) {
            call.reject("진행 중인 녹음이 없습니다.");
            return;
        }
        long durationMs = System.currentTimeMillis() - manualStartedAt;
        boolean stopped = true;
        try {
            manualRecorder.stop();
        } catch (RuntimeException tooShort) {
            stopped = false;
        }
        manualRecorder.release();
        manualRecorder = null;
        File file = manualFile;
        manualFile = null;
        if (!stopped || file == null || file.length() == 0) {
            if (file != null) {
                //noinspection ResultOfMethodCallIgnored
                file.delete();
            }
            call.reject("녹음이 너무 짧아 저장하지 못했습니다.");
            return;
        }
        String name = "rec-" + manualStartedAt + "-" + durationMs + ".m4a";
        File done = new File(CallRecordingService.callsDir(getContext()), name);
        if (!file.renameTo(done)) {
            //noinspection ResultOfMethodCallIgnored
            file.delete();
            call.reject("녹음 파일을 저장하지 못했습니다.");
            return;
        }
        JSObject result = new JSObject();
        result.put("name", name);
        call.resolve(result);
    }

    @PluginMethod
    public void requestPermissions(PluginCall call) {
        if (hasRequired()) {
            resolvePermissions(call);
            return;
        }
        // Notifications are optional (the recording still works without them), so only the first two are required.
        if (Build.VERSION.SDK_INT >= 33) {
            requestPermissionForAliases(new String[]{"microphone", "phone", "notifications"}, call, "permissionsCallback");
        } else {
            requestPermissionForAliases(new String[]{"microphone", "phone"}, call, "permissionsCallback");
        }
    }

    @PermissionCallback
    private void permissionsCallback(PluginCall call) {
        resolvePermissions(call);
    }

    private void resolvePermissions(PluginCall call) {
        JSObject result = new JSObject();
        result.put("microphone", state("microphone"));
        result.put("phone", state("phone"));
        result.put("notifications", state("notifications"));
        call.resolve(result);
    }

    /** Ask only for the microphone (the phone app's own recording). Resolves with { granted }. */
    @PluginMethod
    public void requestMicrophone(PluginCall call) {
        if (getPermissionState("microphone") == PermissionState.GRANTED) {
            JSObject result = new JSObject();
            result.put("granted", true);
            call.resolve(result);
            return;
        }
        requestPermissionForAlias("microphone", call, "microphoneCallback");
    }

    @PermissionCallback
    private void microphoneCallback(PluginCall call) {
        JSObject result = new JSObject();
        result.put("granted", getPermissionState("microphone") == PermissionState.GRANTED);
        call.resolve(result);
    }

    /** Opens this app's settings page, for when the microphone was denied for good. */
    @PluginMethod
    public void openSettings(PluginCall call) {
        Intent intent = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                Uri.fromParts("package", getContext().getPackageName(), null));
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        getContext().startActivity(intent);
        call.resolve();
    }

    // ---- Live transcription (Android SpeechRecognizer, Korean). Results arrive as "speechResult" events.
    private SpeechRecognizer recognizer;
    private Intent recognizerIntent;
    private boolean listening = false;
    private final Handler handler = new Handler(Looper.getMainLooper());

    private final RecognitionListener recognitionListener = new RecognitionListener() {
        @Override
        public void onPartialResults(Bundle partial) {
            emitSpeech(firstResult(partial), false);
        }

        @Override
        public void onResults(Bundle results) {
            emitSpeech(firstResult(results), true);
            restartSoon(0);
        }

        @Override
        public void onError(int error) {
            if (error == SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS) {
                listening = false;
                return;
            }
            // Silence and timeouts are normal in a long recording: keep listening.
            restartSoon(error == SpeechRecognizer.ERROR_RECOGNIZER_BUSY ? 1500 : 300);
        }

        @Override public void onReadyForSpeech(Bundle params) {}
        @Override public void onBeginningOfSpeech() {}
        @Override public void onRmsChanged(float rmsdB) {}
        @Override public void onBufferReceived(byte[] buffer) {}
        @Override public void onEndOfSpeech() {}
        @Override public void onEvent(int eventType, Bundle params) {}
    };

    @PluginMethod
    public void speechStart(PluginCall call) {
        if (!state("microphone").equals("granted")) {
            call.reject("마이크 권한이 꺼져 있습니다.");
            return;
        }
        if (!SpeechRecognizer.isRecognitionAvailable(getContext())) {
            call.reject("이 기기에서는 실시간 받아 적기를 지원하지 않습니다.");
            return;
        }
        listening = true;
        getActivity().runOnUiThread(() -> {
            if (recognizer == null) {
                recognizer = SpeechRecognizer.createSpeechRecognizer(getContext());
                recognizer.setRecognitionListener(recognitionListener);
                recognizerIntent = new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH)
                        .putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
                        .putExtra(RecognizerIntent.EXTRA_LANGUAGE, "ko-KR")
                        .putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true)
                        .putExtra(RecognizerIntent.EXTRA_CALLING_PACKAGE, getContext().getPackageName());
            }
            listenAgain();
        });
        call.resolve();
    }

    @PluginMethod
    public void speechStop(PluginCall call) {
        listening = false;
        getActivity().runOnUiThread(() -> {
            handler.removeCallbacksAndMessages(null);
            if (recognizer != null) {
                recognizer.stopListening();
                recognizer.destroy();
                recognizer = null;
            }
        });
        call.resolve();
    }

    private void listenAgain() {
        if (listening && recognizer != null) recognizer.startListening(recognizerIntent);
    }

    private void restartSoon(long delayMs) {
        handler.postDelayed(() -> {
            if (listening) listenAgain();
        }, delayMs);
    }

    private static String firstResult(Bundle bundle) {
        if (bundle == null) return null;
        ArrayList<String> list = bundle.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION);
        return list == null || list.isEmpty() ? null : list.get(0);
    }

    private void emitSpeech(String text, boolean isFinal) {
        if (text == null || text.trim().isEmpty()) return;
        JSObject data = new JSObject();
        data.put("text", text.trim());
        data.put("final", isFinal);
        notifyListeners("speechResult", data);
    }

    @PluginMethod
    public void start(PluginCall call) {
        if (!hasRequired()) {
            call.reject("마이크와 전화 상태 권한이 필요합니다.");
            return;
        }
        Intent intent = new Intent(getContext(), CallRecordingService.class).setAction(CallRecordingService.ACTION_START);
        ContextCompat.startForegroundService(getContext(), intent);
        call.resolve();
    }

    @PluginMethod
    public void stop(PluginCall call) {
        Intent intent = new Intent(getContext(), CallRecordingService.class).setAction(CallRecordingService.ACTION_STOP);
        try {
            getContext().startService(intent);
        } catch (IllegalStateException notRunning) {
            // Not running in the background; nothing to stop.
        }
        call.resolve();
    }

    @PluginMethod
    public void status(PluginCall call) {
        JSObject result = new JSObject();
        result.put("running", CallRecordingService.isRunning());
        result.put("permitted", hasRequired());
        call.resolve(result);
    }

    @PluginMethod
    public void list(PluginCall call) {
        JSArray files = new JSArray();
        File[] found = CallRecordingService.callsDir(getContext()).listFiles();
        if (found != null) {
            for (File file : found) {
                Matcher m = FILE_NAME.matcher(file.getName());
                if (!m.matches()) continue;
                JSObject item = new JSObject();
                item.put("name", file.getName());
                item.put("started_ms", Long.parseLong(m.group(2)));
                item.put("duration_ms", Long.parseLong(m.group(3)));
                files.put(item);
            }
        }
        JSObject result = new JSObject();
        result.put("files", files);
        call.resolve(result);
    }

    @PluginMethod
    public void read(PluginCall call) {
        File file = resolveFile(call.getString("name"));
        if (file == null) {
            call.reject("녹음 파일을 찾을 수 없습니다.");
            return;
        }
        try (InputStream in = new FileInputStream(file)) {
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] buffer = new byte[64 * 1024];
            int n;
            while ((n = in.read(buffer)) != -1) out.write(buffer, 0, n);
            JSObject result = new JSObject();
            result.put("base64", Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP));
            call.resolve(result);
        } catch (IOException e) {
            call.reject("녹음 파일을 읽지 못했습니다.");
        }
    }

    @PluginMethod
    public void remove(PluginCall call) {
        File file = resolveFile(call.getString("name"));
        if (file != null) {
            //noinspection ResultOfMethodCallIgnored
            file.delete();
        }
        call.resolve();
    }

    private File resolveFile(String name) {
        if (name == null || !FILE_NAME.matcher(name).matches()) return null;
        File file = new File(CallRecordingService.callsDir(getContext()), name);
        return file.isFile() ? file : null;
    }

    private boolean hasRequired() {
        return state("microphone").equals("granted") && state("phone").equals("granted");
    }

    private String state(String alias) {
        PermissionState s = getPermissionState(alias);
        return s == null ? "denied" : s.name().toLowerCase(Locale.ROOT);
    }
}
