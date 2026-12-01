package com.snpe.baronote.callrec;

import android.Manifest;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.pm.PackageManager;
import android.content.pm.ServiceInfo;
import android.media.MediaRecorder;
import android.os.Build;
import android.os.IBinder;
import android.telephony.TelephonyManager;

import androidx.core.app.NotificationCompat;
import androidx.core.content.ContextCompat;

import java.io.File;

/**
 * Keeps the app listening for phone calls while auto-recording is on.
 *
 * When a call is answered (OFFHOOK) it records the microphone; when the call ends (IDLE) it saves the file as
 * calls/call-<startMs>-<durationMs>.m4a. Every step is written to a small status log so the app can show why a
 * recording did not happen (for example, the device refusing the microphone during a call).
 */
public class CallRecordingService extends Service {
    static final String ACTION_START = "com.snpe.baronote.callrec.START";
    static final String ACTION_STOP = "com.snpe.baronote.callrec.STOP";

    private static final String CHANNEL_ID = "auto-call";
    private static final int NOTIFICATION_ID = 4107;
    /** Microphone sources to try, in order. Some devices refuse one source during a call and accept another. */
    private static final int[] SOURCES = {MediaRecorder.AudioSource.VOICE_COMMUNICATION, MediaRecorder.AudioSource.MIC};

    private static volatile boolean running = false;
    private static volatile boolean recordingCall = false;
    private static volatile String lastEvent = "";
    private static volatile String lastError = "";
    private static volatile long lastAt = 0;

    private MediaRecorder recorder;
    private File currentFile;
    private long startedAt;
    private boolean receiverRegistered = false;

    static boolean isRunning() {
        return running;
    }

    static boolean isRecordingCall() {
        return recordingCall;
    }

    static String lastEvent() {
        return lastEvent;
    }

    static String lastError() {
        return lastError;
    }

    static long lastAt() {
        return lastAt;
    }

    /** Records one step in the status log shown to the user. */
    static void log(String event, String error) {
        lastEvent = event;
        lastError = error == null ? "" : error;
        lastAt = System.currentTimeMillis();
    }

    static File callsDir(Context context) {
        File dir = new File(context.getFilesDir(), "calls");
        //noinspection ResultOfMethodCallIgnored
        dir.mkdirs();
        return dir;
    }

    static String sourceName(int source) {
        return source == MediaRecorder.AudioSource.VOICE_COMMUNICATION ? "통화 음성" : "마이크";
    }

    private final BroadcastReceiver phoneStateReceiver = new BroadcastReceiver() {
        @Override
        public void onReceive(Context context, Intent intent) {
            String state = intent.getStringExtra(TelephonyManager.EXTRA_STATE);
            if (TelephonyManager.EXTRA_STATE_OFFHOOK.equals(state)) {
                beginRecording();
            } else if (TelephonyManager.EXTRA_STATE_IDLE.equals(state)) {
                endRecording();
            }
        }
    };

    @Override
    public void onCreate() {
        super.onCreate();
        running = true;
        createChannel();
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent != null && ACTION_STOP.equals(intent.getAction())) {
            shutdown();
            return START_NOT_STICKY;
        }
        startForegroundCompat(buildNotification("통화 자동 녹음 대기 중", "전화를 받으면 자동으로 녹음합니다."));
        if (!receiverRegistered) {
            IntentFilter filter = new IntentFilter(TelephonyManager.ACTION_PHONE_STATE_CHANGED);
            // PHONE_STATE is a system broadcast, so the receiver must be registered as exported.
            ContextCompat.registerReceiver(this, phoneStateReceiver, filter, ContextCompat.RECEIVER_EXPORTED);
            receiverRegistered = true;
            log("통화 감지 시작", null);
        }
        return START_STICKY;
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    @Override
    public void onDestroy() {
        if (receiverRegistered) {
            try {
                unregisterReceiver(phoneStateReceiver);
            } catch (IllegalArgumentException ignored) {
                // already unregistered
            }
            receiverRegistered = false;
        }
        releaseRecorder();
        running = false;
        log("통화 감지 종료", null);
        super.onDestroy();
    }

    private synchronized void beginRecording() {
        // A recorder left over from an earlier call would keep the microphone busy. Release it first.
        if (recorder != null) {
            releaseRecorder();
            log("이전 녹음 정리", null);
        }
        if (ContextCompat.checkSelfPermission(this, Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
            log("통화 녹음 시작 실패", "마이크 권한이 없습니다.");
            return;
        }
        startedAt = System.currentTimeMillis();
        String error = "";
        for (int source : SOURCES) {
            File file = new File(callsDir(this), "pending-" + startedAt + ".tmp");
            MediaRecorder r = new MediaRecorder();
            try {
                r.setAudioSource(source);
                r.setOutputFormat(MediaRecorder.OutputFormat.MPEG_4);
                r.setAudioEncoder(MediaRecorder.AudioEncoder.AAC);
                r.setAudioSamplingRate(44100);
                r.setAudioEncodingBitRate(64000);
                r.setOutputFile(file.getAbsolutePath());
                r.prepare();
                r.start();
                recorder = r;
                currentFile = file;
                recordingCall = true;
                log("통화 녹음 중 (" + sourceName(source) + ")", null);
                updateNotification("통화 녹음 중", "이 통화를 자동으로 녹음하고 있습니다.");
                return;
            } catch (Exception e) {
                error = sourceName(source) + " 사용 불가: " + e.getClass().getSimpleName();
                r.release();
                //noinspection ResultOfMethodCallIgnored
                file.delete();
            }
        }
        // Both microphone sources refused: the device does not allow recording during this call.
        log("통화 녹음 시작 실패", error);
    }

    private synchronized void endRecording() {
        recordingCall = false;
        if (recorder == null) return;
        long durationMs = System.currentTimeMillis() - startedAt;
        String problem = null;
        try {
            recorder.stop();
        } catch (RuntimeException tooShort) {
            problem = "녹음 정지 실패(통화가 너무 짧았을 수 있습니다)";
        }
        releaseRecorder();
        if (problem == null && currentFile != null && currentFile.length() > 1024) {
            File done = new File(callsDir(this), "call-" + startedAt + "-" + durationMs + ".m4a");
            if (currentFile.renameTo(done)) {
                log("통화 녹음 저장됨", null);
            } else {
                //noinspection ResultOfMethodCallIgnored
                currentFile.delete();
                log("통화 녹음 저장 실패", "파일 이름을 바꾸지 못했습니다.");
            }
        } else {
            if (currentFile != null) {
                //noinspection ResultOfMethodCallIgnored
                currentFile.delete();
            }
            // Usually the device recorded silence: it does not pass the call's audio to apps.
            log("통화 녹음이 비어 저장되지 않음", problem != null ? problem : "통화 중 마이크 음성이 전달되지 않았습니다. 스피커폰을 켜 보세요.");
        }
        currentFile = null;
        updateNotification("통화 자동 녹음 대기 중", "전화를 받으면 자동으로 녹음합니다.");
    }

    private void releaseRecorder() {
        if (recorder == null) return;
        try {
            recorder.release();
        } catch (RuntimeException ignored) {
            // already released
        }
        recorder = null;
        recordingCall = false;
    }

    private void shutdown() {
        endRecording();
        if (receiverRegistered) {
            try {
                unregisterReceiver(phoneStateReceiver);
            } catch (IllegalArgumentException ignored) {
                // already unregistered
            }
            receiverRegistered = false;
        }
        running = false;
        log("통화 감지 중지", null);
        stopForeground(true);
        stopSelf();
    }

    private void startForegroundCompat(Notification notification) {
        if (Build.VERSION.SDK_INT >= 29) {
            startForeground(NOTIFICATION_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE);
        } else {
            startForeground(NOTIFICATION_ID, notification);
        }
    }

    private void updateNotification(String title, String text) {
        NotificationManager nm = (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
        if (nm != null) nm.notify(NOTIFICATION_ID, buildNotification(title, text));
    }

    private Notification buildNotification(String title, String text) {
        Intent launch = getPackageManager().getLaunchIntentForPackage(getPackageName());
        PendingIntent open = launch == null ? null : PendingIntent.getActivity(
                this, 0, launch, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        return new NotificationCompat.Builder(this, CHANNEL_ID)
                .setContentTitle(title)
                .setContentText(text)
                .setSmallIcon(android.R.drawable.ic_btn_speak_now)
                .setOngoing(true)
                .setSilent(true)
                .setContentIntent(open)
                .build();
    }

    private void createChannel() {
        if (Build.VERSION.SDK_INT >= 26) {
            NotificationChannel channel = new NotificationChannel(CHANNEL_ID, "자동 통화 녹음", NotificationManager.IMPORTANCE_LOW);
            channel.setDescription("통화 자동 녹음이 켜져 있을 때 표시됩니다.");
            NotificationManager nm = getSystemService(NotificationManager.class);
            if (nm != null) nm.createNotificationChannel(channel);
        }
    }
}
