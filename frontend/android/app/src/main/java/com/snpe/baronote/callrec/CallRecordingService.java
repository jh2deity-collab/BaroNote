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
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.content.pm.ServiceInfo;
import android.media.AudioFormat;
import android.media.AudioManager;
import android.media.AudioRecord;
import android.media.MediaRecorder;
import android.os.Build;
import android.os.IBinder;
import android.telephony.TelephonyManager;

import androidx.core.app.NotificationCompat;
import androidx.core.content.ContextCompat;

import java.io.File;
import java.io.IOException;
import java.io.RandomAccessFile;

/**
 * Keeps the app listening for phone calls while auto-recording is on.
 *
 * When a call is answered (OFFHOOK) it captures the microphone to a WAV file; when the call ends (IDLE) it keeps the
 * file only if sound was actually captured. Silent captures are discarded and the reason is logged, so the user is
 * never told a silent recording was saved. The speakerphone is switched on for the call (when enabled) so the other
 * party's voice reaches the microphone, and it is restored afterwards.
 */
public class CallRecordingService extends Service {
    static final String ACTION_START = "com.snpe.baronote.callrec.START";
    static final String ACTION_STOP = "com.snpe.baronote.callrec.STOP";

    private static final String CHANNEL_ID = "auto-call";
    private static final int NOTIFICATION_ID = 4107;
    private static final int RATE = 16000;
    private static final int CHUNK = 3200;              // 100 ms at 16 kHz, 16-bit mono
    private static final int WAV_HEADER = 44;
    /**
     * Below this RMS (full scale 1.0, about -62 dBFS) the capture is very quiet. Quiet audio is kept (with a warning);
     * only a capture where every sample is exactly zero means the device is blocking the microphone.
     */
    private static final double QUIET_RMS = 0.0008;
    /** Seconds of silence during a call before the user is told the microphone is not picking up the call. */
    private static final long WARN_AFTER_MS = 15000;
    static final String PREFS = "baronote.callrec";
    static final String PREF_SPEAKER = "speakerAssist";

    private static volatile boolean running = false;
    private static volatile boolean recordingCall = false;
    private static volatile String lastEvent = "";
    private static volatile String lastError = "";
    private static volatile long lastAt = 0;

    private AudioRecord audio;
    private Thread capture;
    private volatile boolean capturing;
    private final Object fileLock = new Object();
    private RandomAccessFile file;
    private File currentFile;
    private long startedAt;
    private long dataBytes;
    private double peakRms;
    private int peakAbs;
    private long lastLoudAt;
    private boolean warned;
    private boolean speakerChanged;
    /** What happened to the speakerphone on this call, reported with a silent capture. */
    private String speakerNote = "";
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
        stopCapture(false);
        running = false;
        log("통화 감지 종료", null);
        super.onDestroy();
    }

    private synchronized void beginRecording() {
        // A capture left over from an earlier call would keep the microphone busy. Stop it first.
        if (capturing) {
            stopCapture(false);
            log("이전 녹음 정리", null);
        }
        if (ContextCompat.checkSelfPermission(this, Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
            log("통화 녹음 시작 실패", "마이크 권한이 없습니다.");
            return;
        }
        startedAt = System.currentTimeMillis();
        int min = AudioRecord.getMinBufferSize(RATE, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT);
        String error = "";
        // MIC has no echo cancellation: with the speakerphone on, echo cancellation would erase the other party.
        for (int source : new int[]{MediaRecorder.AudioSource.MIC, MediaRecorder.AudioSource.VOICE_RECOGNITION}) {
            AudioRecord candidate = new AudioRecord(source, RATE, AudioFormat.CHANNEL_IN_MONO,
                    AudioFormat.ENCODING_PCM_16BIT, Math.max(min, 8192));
            if (candidate.getState() != AudioRecord.STATE_INITIALIZED) {
                candidate.release();
                error = "마이크를 열지 못했습니다.";
                continue;
            }
            try {
                currentFile = new File(callsDir(this), "pending-" + startedAt + ".tmp");
                file = new RandomAccessFile(currentFile, "rw");
                file.setLength(0);
                file.write(wavHeader(0));
                dataBytes = 0;
                peakRms = 0;
                peakAbs = 0;
                lastLoudAt = startedAt;
                warned = false;
                audio = candidate;
                audio.startRecording();
                recordingCall = true;
                capturing = true;
                enableSpeakerAssist();
                capture = new Thread(this::captureLoop, "baronote-call-capture");
                capture.start();
                log("통화 녹음 중 (" + (source == MediaRecorder.AudioSource.MIC ? "마이크" : "음성") + ")", null);
                updateNotification("통화 녹음 중", "이 통화를 녹음하고 있습니다.");
                return;
            } catch (Exception e) {
                error = e.getClass().getSimpleName();
                candidate.release();
                synchronized (fileLock) {
                    closeFile();
                }
            }
        }
        recordingCall = false;
        log("통화 녹음 시작 실패", error);
    }

    /** Reads the microphone, writes the WAV, and tracks the loudest level so silence can be detected. */
    private void captureLoop() {
        byte[] buffer = new byte[CHUNK];
        try {
            while (capturing) {
                int n = audio.read(buffer, 0, buffer.length);
                if (n <= 0) continue;
                synchronized (fileLock) {
                    if (file != null) {
                        file.write(buffer, 0, n);
                        dataBytes += n;
                    }
                }
                double rms = rmsOf(buffer, n);
                peakAbs = Math.max(peakAbs, peakAbsOf(buffer, n));
                long now = System.currentTimeMillis();
                if (rms > peakRms) peakRms = rms;
                if (rms >= QUIET_RMS) lastLoudAt = now;
                if (!warned && now - lastLoudAt >= WARN_AFTER_MS && now - startedAt >= WARN_AFTER_MS) {
                    warned = true;
                    log("통화 중 음성이 들리지 않습니다", "이 기기는 통화 중 마이크 음성을 전달하지 않을 수 있습니다. 스피커폰을 켜 보세요.");
                }
            }
        } catch (Exception e) {
            log("통화 녹음 중 오류", e.getMessage());
        }
    }

    private synchronized void endRecording() {
        recordingCall = false;
        if (!capturing) {
            disableSpeakerAssist();
            return;
        }
        stopCapture(true);
        disableSpeakerAssist();
        updateNotification("통화 자동 녹음 대기 중", "전화를 받으면 자동으로 녹음합니다.");
    }

    /** Stops the capture thread and the microphone. Keeps the file only when sound was captured and keep is true. */
    private void stopCapture(boolean keep) {
        capturing = false;
        Thread t = capture;
        capture = null;
        if (t != null) {
            try {
                t.join(3000);
            } catch (InterruptedException ignored) {
                Thread.currentThread().interrupt();
            }
        }
        if (audio != null) {
            try {
                audio.stop();
            } catch (IllegalStateException ignored) {
                // already stopped
            }
            audio.release();
            audio = null;
        }
        recordingCall = false;
        long duration = System.currentTimeMillis() - startedAt;
        // Blocked: the microphone returned only zeros. Quiet: real sound, just low (keep it).
        boolean blocked = dataBytes > 0 && peakAbs == 0;
        boolean hasSound = dataBytes > 0 && !blocked;
        boolean quiet = hasSound && peakRms < QUIET_RMS;
        String levels = "최대 " + dbfs(peakAbs / 32768.0) + " · 평균 " + dbfs(peakRms) + " · " + speakerNote;
        File temp = currentFile;
        synchronized (fileLock) {
            try {
                if (file != null && keep && hasSound) {
                    file.seek(0);
                    file.write(wavHeader(dataBytes));
                }
            } catch (IOException e) {
                keep = false;
            }
            closeFile();
        }
        if (temp == null) return;
        if (keep && hasSound) {
            File done = new File(callsDir(this), "call-" + startedAt + "-" + duration + ".wav");
            if (temp.renameTo(done)) {
                if (quiet) {
                    log("통화 녹음 저장됨(매우 작은 소리)", "소리가 매우 작습니다(" + levels + "). 스피커폰을 켜거나 기본 통화 녹음 파일을 가져오세요.");
                } else {
                    log("통화 녹음 저장됨", levels);
                }
            } else {
                //noinspection ResultOfMethodCallIgnored
                temp.delete();
                log("통화 녹음 저장 실패", "파일 이름을 바꾸지 못했습니다.");
            }
        } else {
            //noinspection ResultOfMethodCallIgnored
            temp.delete();
            if (keep) {
                // Blocked: the device returned digital silence. Say so, with the way out.
                log(blocked ? "통화 녹음이 무음이라 저장하지 않음(기기가 마이크를 막음)" : "통화 녹음이 무음이라 저장하지 않음",
                        "마이크가 소리를 전혀 돌려주지 않았습니다(" + levels + "). 이 기기는 통화 중 앱의 마이크 입력을 막습니다. 기본 통화 녹음 기능으로 녹음한 파일을 '녹음 파일 가져오기'로 가져오세요.");
            }
        }
    }

    /** Caller holds fileLock. */
    private void closeFile() {
        try {
            if (file != null) file.close();
        } catch (IOException ignored) {
            // already closed
        } finally {
            file = null;
        }
    }

    /** Turns the speakerphone on for the call (when enabled) so the other party's voice reaches the microphone. */
    private void enableSpeakerAssist() {
        speakerChanged = false;
        SharedPreferences prefs = getSharedPreferences(PREFS, MODE_PRIVATE);
        if (!prefs.getBoolean(PREF_SPEAKER, true)) {
            speakerNote = "스피커폰 꺼짐(설정)";
            return;
        }
        AudioManager am = (AudioManager) getSystemService(AUDIO_SERVICE);
        if (am == null) return;
        try {
            if (Build.VERSION.SDK_INT >= 31) {
                // During a call the audio route is set through the communication device; the old speakerphone
                // switch is ignored on current Android versions.
                android.media.AudioDeviceInfo speaker = null;
                for (android.media.AudioDeviceInfo d : am.getAvailableCommunicationDevices()) {
                    if (d.getType() == android.media.AudioDeviceInfo.TYPE_BUILTIN_SPEAKER) speaker = d;
                }
                if (speaker != null) {
                    speakerChanged = am.setCommunicationDevice(speaker);
                }
                speakerNote = speakerChanged ? "스피커폰 켜짐" : "스피커폰 전환 실패(기기가 허용하지 않음)";
            } else {
                am.setSpeakerphoneOn(true);
                speakerChanged = am.isSpeakerphoneOn();
                speakerNote = speakerChanged ? "스피커폰 켜짐" : "스피커폰 전환 실패";
            }
        } catch (SecurityException e) {
            speakerNote = "스피커폰 전환 권한 없음";
        }
    }

    private void disableSpeakerAssist() {
        if (!speakerChanged) return;
        AudioManager am = (AudioManager) getSystemService(AUDIO_SERVICE);
        if (am != null) {
            if (Build.VERSION.SDK_INT >= 31) am.clearCommunicationDevice();
            else am.setSpeakerphoneOn(false);
        }
        speakerChanged = false;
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

    private static int peakAbsOf(byte[] pcm, int n) {
        int peak = 0;
        for (int i = 0; i + 1 < n; i += 2) {
            int v = Math.abs((short) ((pcm[i] & 0xff) | (pcm[i + 1] << 8)));
            if (v > peak) peak = v;
        }
        return peak;
    }

    /** Level in dBFS for a full-scale ratio, as text for the status line. */
    static String dbfs(double ratio) {
        if (ratio <= 0) return "무음(0)";
        return String.format(java.util.Locale.ROOT, "%.0f dBFS", 20 * Math.log10(ratio));
    }

    private static double rmsOf(byte[] pcm, int n) {
        double sum = 0;
        int count = 0;
        for (int i = 0; i + 1 < n; i += 2) {
            short s = (short) ((pcm[i] & 0xff) | (pcm[i + 1] << 8));
            double v = s / 32768.0;
            sum += v * v;
            count++;
        }
        return count == 0 ? 0 : Math.sqrt(sum / count);
    }

    /** 44-byte PCM WAV header for 16 kHz, mono, 16-bit. */
    static byte[] wavHeader(long dataBytes) {
        java.nio.ByteBuffer b = java.nio.ByteBuffer.allocate(WAV_HEADER).order(java.nio.ByteOrder.LITTLE_ENDIAN);
        b.put("RIFF".getBytes()).putInt((int) (36 + dataBytes)).put("WAVE".getBytes());
        b.put("fmt ".getBytes()).putInt(16).putShort((short) 1).putShort((short) 1)
                .putInt(RATE).putInt(RATE * 2).putShort((short) 2).putShort((short) 16);
        b.put("data".getBytes()).putInt((int) dataBytes);
        return b.array();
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
