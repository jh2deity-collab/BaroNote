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
 * It runs as a foreground service (with a visible notification) so Android does not stop it. When a call is
 * answered (OFFHOOK) it records the microphone; when the call ends (IDLE) it saves the file as
 * calls/call-<startMs>-<durationMs>.m4a in the app's private storage. The web layer imports those files.
 */
public class CallRecordingService extends Service {
    static final String ACTION_START = "com.snpe.baronote.callrec.START";
    static final String ACTION_STOP = "com.snpe.baronote.callrec.STOP";

    private static final String CHANNEL_ID = "auto-call";
    private static final int NOTIFICATION_ID = 4107;
    private static volatile boolean running = false;

    private MediaRecorder recorder;
    private File currentFile;
    private long startedAt;
    private boolean receiverRegistered = false;

    static boolean isRunning() {
        return running;
    }

    static File callsDir(Context context) {
        File dir = new File(context.getFilesDir(), "calls");
        //noinspection ResultOfMethodCallIgnored
        dir.mkdirs();
        return dir;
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
        super.onDestroy();
    }

    private synchronized void beginRecording() {
        if (recorder != null) return;
        if (ContextCompat.checkSelfPermission(this, Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
            return;
        }
        startedAt = System.currentTimeMillis();
        currentFile = new File(callsDir(this), "pending-" + startedAt + ".tmp");
        MediaRecorder r = new MediaRecorder();
        try {
            r.setAudioSource(MediaRecorder.AudioSource.VOICE_COMMUNICATION);
            r.setOutputFormat(MediaRecorder.OutputFormat.MPEG_4);
            r.setAudioEncoder(MediaRecorder.AudioEncoder.AAC);
            r.setAudioSamplingRate(44100);
            r.setAudioEncodingBitRate(64000);
            r.setOutputFile(currentFile.getAbsolutePath());
            r.prepare();
            r.start();
            recorder = r;
            updateNotification("통화 녹음 중", "이 통화를 자동으로 녹음하고 있습니다.");
        } catch (Exception e) {
            // Some devices refuse the microphone during a call. Drop this attempt and keep listening.
            r.release();
            //noinspection ResultOfMethodCallIgnored
            currentFile.delete();
            currentFile = null;
        }
    }

    private synchronized void endRecording() {
        if (recorder == null) return;
        long durationMs = System.currentTimeMillis() - startedAt;
        boolean ok = true;
        try {
            recorder.stop();
        } catch (RuntimeException tooShort) {
            ok = false; // stop() throws when nothing usable was captured
        }
        releaseRecorder();
        if (ok && currentFile != null && currentFile.length() > 0) {
            File done = new File(callsDir(this), "call-" + startedAt + "-" + durationMs + ".m4a");
            if (!currentFile.renameTo(done)) {
                //noinspection ResultOfMethodCallIgnored
                currentFile.delete();
            }
        } else if (currentFile != null) {
            //noinspection ResultOfMethodCallIgnored
            currentFile.delete();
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
