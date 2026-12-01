package com.snpe.baronote.callrec;

import android.Manifest;
import android.content.Intent;
import android.net.Uri;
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
    private static final Pattern FILE_NAME = Pattern.compile("call-(\\d+)-(\\d+)\\.m4a");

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
                item.put("started_ms", Long.parseLong(m.group(1)));
                item.put("duration_ms", Long.parseLong(m.group(2)));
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
