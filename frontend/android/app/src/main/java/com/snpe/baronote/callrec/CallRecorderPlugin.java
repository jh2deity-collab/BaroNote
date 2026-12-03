package com.snpe.baronote.callrec;

import android.Manifest;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.provider.Settings;
import android.telephony.TelephonyManager;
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

import org.json.JSONArray;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.FileOutputStream;
import java.io.OutputStream;
import java.util.HashMap;
import java.util.Locale;
import java.util.Map;
import java.util.UUID;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Bridge for the web layer: automatic call recording, manual recording with on-device live transcription,
 * the on-device Korean model, and transcription of saved recordings.
 *
 * Events: speechResult {text, final, at}, speechStatus {state, message}, modelProgress {percent},
 * fileProgress {name, percent}.
 */
@CapacitorPlugin(
        name = "CallRecorder",
        permissions = {
                @Permission(strings = {Manifest.permission.RECORD_AUDIO}, alias = "microphone"),
                @Permission(strings = {Manifest.permission.READ_PHONE_STATE}, alias = "phone"),
                @Permission(strings = {Manifest.permission.POST_NOTIFICATIONS}, alias = "notifications")
        }
)
public class CallRecorderPlugin extends Plugin {
    // call-<startMs>-<durationMs>.m4a: automatic call recording. rec-<startMs>-<durationMs>.wav: manual recording.
    private static final Pattern FILE_NAME = Pattern.compile("(call|rec)-(\\d+)-(\\d+)\\.(m4a|wav|mp3|aac|ogg|3gp|amr)");
    /** Audio formats that can be imported and transcribed. */
    static final java.util.Set<String> IMPORT_EXTENSIONS = new java.util.HashSet<>(java.util.Arrays.asList("m4a", "mp3", "aac", "wav", "ogg", "3gp", "amr"));
    /** Imports in progress: id -> stream writing the .part file. */
    private static final Map<String, OutputStream> importStreams = new HashMap<>();
    private static final Map<String, File> importParts = new HashMap<>();

    // The manual recording in progress (one at a time).
    private static SpeechEngine.Live manualLive;
    private static File manualFile;
    private static long manualStartedAt;

    private final Handler handler = new Handler(Looper.getMainLooper());

    @Override
    public void load() {
        // Load the Korean model in the background as soon as the app starts.
        Context context = getContext();
        new Thread(() -> SpeechEngine.preload(context), "baronote-preload").start();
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

    /** Ask only for the microphone. Resolves with { granted }. */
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

    /** Starts importing a recording made with the phone's own call recorder (or any audio file). Resolves with { id }. */
    @PluginMethod
    public void importBegin(PluginCall call) {
        String ext = call.getString("ext", "").toLowerCase(Locale.ROOT);
        if (!IMPORT_EXTENSIONS.contains(ext)) {
            call.reject("지원하지 않는 형식입니다. (m4a, mp3, aac, wav, ogg, 3gp, amr)");
            return;
        }
        String id = UUID.randomUUID().toString().replace("-", "");
        File part = new File(CallRecordingService.callsDir(getContext()), "import-" + id + "." + ext + ".part");
        try {
            OutputStream out = new FileOutputStream(part);
            importStreams.put(id, out);
            importParts.put(id, part);
            JSObject result = new JSObject();
            result.put("id", id);
            call.resolve(result);
        } catch (IOException e) {
            call.reject("가져오기를 시작하지 못했습니다: " + e.getMessage());
        }
    }

    /** Appends one chunk (base64) to an import in progress. */
    @PluginMethod
    public void importChunk(PluginCall call) {
        OutputStream out = importStreams.get(call.getString("id", ""));
        String data = call.getString("base64", "");
        if (out == null || data == null) {
            call.reject("가져오기 정보가 없습니다.");
            return;
        }
        try {
            out.write(Base64.decode(data, Base64.DEFAULT));
            call.resolve();
        } catch (IOException | IllegalArgumentException e) {
            call.reject("파일을 쓰지 못했습니다: " + e.getMessage());
        }
    }

    /** Finishes an import and names the file like the other recordings. Resolves with { name, started_ms }. */
    @PluginMethod
    public void importEnd(PluginCall call) {
        String id = call.getString("id", "");
        String ext = call.getString("ext", "").toLowerCase(Locale.ROOT);
        long startedMs = call.getLong("startedMs", System.currentTimeMillis());
        long durationMs = Math.max(0L, call.getLong("durationMs", 0L));
        OutputStream out = importStreams.remove(id);
        File part = importParts.remove(id);
        if (out == null || part == null || !IMPORT_EXTENSIONS.contains(ext)) {
            call.reject("가져오기 정보가 없습니다.");
            return;
        }
        try {
            out.close();
        } catch (IOException e) {
            call.reject("파일을 저장하지 못했습니다: " + e.getMessage());
            return;
        }
        if (part.length() == 0) {
            //noinspection ResultOfMethodCallIgnored
            part.delete();
            call.reject("빈 파일입니다.");
            return;
        }
        File dir = CallRecordingService.callsDir(getContext());
        long started = startedMs;
        File target = new File(dir, "rec-" + started + "-" + durationMs + "." + ext);
        while (target.exists()) {
            started += 1;
            target = new File(dir, "rec-" + started + "-" + durationMs + "." + ext);
        }
        if (!part.renameTo(target)) {
            //noinspection ResultOfMethodCallIgnored
            part.delete();
            call.reject("파일 이름을 바꾸지 못했습니다.");
            return;
        }
        JSObject result = new JSObject();
        result.put("name", target.getName());
        result.put("started_ms", started);
        call.resolve(result);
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

    /** Current state for the status line: listening, call in progress, last step, last error, model installed. */
    @PluginMethod
    public void status(PluginCall call) {
        JSObject result = new JSObject();
        result.put("running", CallRecordingService.isRunning());
        result.put("permitted", hasRequired());
        result.put("inCall", callActive());
        result.put("recordingCall", CallRecordingService.isRecordingCall());
        result.put("recordingManual", manualLive != null);
        result.put("modelInstalled", SpeechEngine.installed(getContext()));
        result.put("engineSpeed", WhisperEngine.lastSpeed());
        result.put("engineLoadMs", WhisperEngine.loadMs());
        result.put("lastEvent", CallRecordingService.lastEvent());
        result.put("lastError", CallRecordingService.lastError());
        result.put("lastAt", CallRecordingService.lastAt());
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

    /**
     * Start a manual recording. The same microphone input is saved to a WAV file and, when the Korean model is
     * installed, transcribed live. Resolves with { started_ms, transcribing }.
     */
    @PluginMethod
    public void recordStart(PluginCall call) {
        if (!state("microphone").equals("granted")) {
            call.reject("마이크 권한이 꺼져 있습니다.");
            return;
        }
        if (callActive()) {
            call.reject("통화 중에는 녹음을 시작할 수 없습니다. 통화가 끝난 뒤 다시 시도하세요.");
            return;
        }
        if (CallRecordingService.isRecordingCall()) {
            call.reject("통화 자동 녹음이 마이크를 사용 중입니다. 통화가 끝난 뒤 다시 시도하세요.");
            return;
        }
        if (manualLive != null) {
            call.reject("이미 녹음 중입니다.");
            return;
        }
        long startedAt = System.currentTimeMillis();
        File file = new File(CallRecordingService.callsDir(getContext()), "pending-rec-" + startedAt + ".tmp");
        SpeechEngine.Listener listener = new SpeechEngine.Listener() {
            @Override
            public void partial(String text) {
                emitSpeech(text, false, 0);
            }

            @Override
            public void result(String text, double atSec) {
                emitSpeech(text, true, atSec);
            }

            @Override
            public void status(String state, String message) {
                emitStatus(state, message);
            }
        };
        try {
            manualLive = SpeechEngine.startLive(getContext(), file, listener);
        } catch (Exception e) {
            manualLive = null;
            //noinspection ResultOfMethodCallIgnored
            file.delete();
            CallRecordingService.log("녹음을 시작하지 못함", e.getMessage());
            call.reject("녹음을 시작하지 못했습니다: " + e.getMessage());
            return;
        }
        manualFile = file;
        manualStartedAt = startedAt;
        CallRecordingService.log("녹음 중", null);
        JSObject result = new JSObject();
        result.put("started_ms", startedAt);
        result.put("transcribing", SpeechEngine.installed(getContext()));
        call.resolve(result);
    }

    /** Stop the manual recording and keep it as a WAV file. Resolves with { name }. */
    @PluginMethod
    public void recordStop(PluginCall call) {
        if (manualLive == null) {
            call.reject("진행 중인 녹음이 없습니다.");
            return;
        }
        long durationMs = System.currentTimeMillis() - manualStartedAt;
        SpeechEngine.Live live = manualLive;
        manualLive = null;
        try {
            SpeechEngine.stopLive(live);
        } catch (IOException e) {
            call.reject("녹음을 저장하지 못했습니다: " + e.getMessage());
            return;
        }
        File file = manualFile;
        manualFile = null;
        // A WAV header is 44 bytes; anything shorter has no audio in it.
        if (file == null || !file.isFile() || file.length() <= 44) {
            if (file != null) {
                //noinspection ResultOfMethodCallIgnored
                file.delete();
            }
            CallRecordingService.log("녹음이 비어 저장되지 않음", "마이크 입력이 없었습니다.");
            call.reject("녹음이 너무 짧아 저장하지 못했습니다.");
            return;
        }
        String name = "rec-" + manualStartedAt + "-" + durationMs + ".wav";
        File done = new File(CallRecordingService.callsDir(getContext()), name);
        if (!file.renameTo(done)) {
            //noinspection ResultOfMethodCallIgnored
            file.delete();
            call.reject("녹음 파일을 저장하지 못했습니다.");
            return;
        }
        CallRecordingService.log("녹음 저장됨", null);
        JSObject result = new JSObject();
        result.put("name", name);
        call.resolve(result);
    }

    @PluginMethod
    public void modelStatus(PluginCall call) {
        JSObject result = new JSObject();
        result.put("installed", SpeechEngine.installed(getContext()));
        call.resolve(result);
    }

    /** Downloads the Korean model (about 87 MB, once). Progress arrives as modelProgress events. */
    @PluginMethod
    public void installModel(PluginCall call) {
        Context context = getContext();
        new Thread(() -> {
            try {
                SpeechEngine.install(context, percent -> {
                    JSObject data = new JSObject();
                    data.put("percent", percent);
                    postEvent("modelProgress", data);
                });
                JSObject result = new JSObject();
                result.put("installed", true);
                handler.post(() -> call.resolve(result));
            } catch (Exception e) {
                handler.post(() -> call.reject("받아쓰기 엔진을 설치하지 못했습니다: " + e.getMessage()));
            }
        }, "baronote-model").start();
    }

    /** Transcribes a saved recording (WAV or m4a). Resolves with { lines: [{text, at}] }. */
    @PluginMethod
    public void transcribeFile(PluginCall call) {
        String name = call.getString("name");
        File file = resolveFile(name);
        if (file == null) {
            call.reject("녹음 파일을 찾을 수 없습니다.");
            return;
        }
        Context context = getContext();
        if (!SpeechEngine.installed(context)) {
            call.reject("받아쓰기 엔진을 먼저 설치하세요.");
            return;
        }
        new Thread(() -> {
            try {
                JSONArray lines = SpeechEngine.transcribe(context, file, percent -> {
                    JSObject data = new JSObject();
                    data.put("name", name);
                    data.put("percent", percent);
                    postEvent("fileProgress", data);
                });
                JSObject result = new JSObject();
                result.put("lines", lines);
                handler.post(() -> call.resolve(result));
            } catch (Exception e) {
                handler.post(() -> call.reject("녹취하지 못했습니다: " + e.getMessage()));
            }
        }, "baronote-transcribe").start();
    }

    private void emitSpeech(String text, boolean isFinal, double atSec) {
        if (text == null || text.trim().isEmpty()) return;
        JSObject data = new JSObject();
        data.put("text", text.trim());
        data.put("final", isFinal);
        data.put("at", atSec);
        postEvent("speechResult", data);
    }

    private void emitStatus(String state, String message) {
        JSObject data = new JSObject();
        data.put("state", state);
        data.put("message", message == null ? "" : message);
        postEvent("speechStatus", data);
    }

    /** Events may come from background threads: deliver them on the main thread. */
    private void postEvent(String name, JSObject data) {
        handler.post(() -> notifyListeners(name, data));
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

    /** Whether a call is in progress right now, read from the telephony system (not from a remembered flag). */
    private boolean callActive() {
        try {
            TelephonyManager tm = (TelephonyManager) getContext().getSystemService(Context.TELEPHONY_SERVICE);
            return tm != null && tm.getCallState() != TelephonyManager.CALL_STATE_IDLE;
        } catch (SecurityException e) {
            return false;
        }
    }
}
