package com.snpe.baronote.installer;

import android.app.Activity;
import android.content.Intent;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.provider.Settings;
import android.view.Gravity;
import android.view.View;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.TextView;

import androidx.core.content.FileProvider;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.security.MessageDigest;
import java.util.Locale;
import java.util.regex.Pattern;

/**
 * BaroNote installer. Downloads the latest BaroNote.apk from GitHub Releases, checks it against the published
 * SHA-256, and opens the system installer. Nothing is installed unless the checksum matches.
 */
public class InstallerActivity extends Activity {
    static final String APK_URL = "https://github.com/jh2deity-collab/BaroNote/releases/latest/download/BaroNote.apk";
    static final String SHA_URL = APK_URL + ".sha256";
    private static final String APK_NAME = "BaroNote.apk";
    private static final Pattern SHA256 = Pattern.compile("[0-9a-fA-F]{64}");

    private final Handler ui = new Handler(Looper.getMainLooper());
    private TextView title;
    private TextView status;
    private TextView detail;
    private ProgressBar bar;
    private Button action;
    private File verifiedApk;
    private boolean busy;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        setContentView(buildUi());
        action.setOnClickListener(v -> onAction());
        refreshButton();
    }

    @Override
    protected void onResume() {
        super.onResume();
        // Coming back from the permission screen: update the button to match.
        if (!busy) refreshButton();
    }

    private View buildUi() {
        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setGravity(Gravity.CENTER_HORIZONTAL);
        root.setBackgroundColor(Color.parseColor("#09090B"));
        int pad = dp(28);
        root.setPadding(pad, dp(72), pad, dp(32));

        TextView kicker = new TextView(this);
        kicker.setText("BAROTE INSTALLER");
        kicker.setTextColor(Color.parseColor("#67E8F9"));
        kicker.setTextSize(11);
        kicker.setLetterSpacing(0.18f);
        root.addView(kicker);

        title = new TextView(this);
        title.setText("BaroNote 설치");
        title.setTextColor(Color.WHITE);
        title.setTextSize(28);
        title.setTypeface(Typeface.DEFAULT_BOLD);
        title.setPadding(0, dp(8), 0, dp(6));
        root.addView(title);

        TextView sub = new TextView(this);
        sub.setText("최신 버전을 받아 안전하게 확인한 뒤 설치 창을 엽니다.");
        sub.setTextColor(Color.parseColor("#A1A1AA"));
        sub.setTextSize(14);
        sub.setGravity(Gravity.CENTER);
        sub.setLineSpacing(0, 1.3f);
        root.addView(sub);

        status = new TextView(this);
        status.setText("준비되었습니다");
        status.setTextColor(Color.WHITE);
        status.setTextSize(16);
        status.setTypeface(Typeface.DEFAULT_BOLD);
        status.setPadding(0, dp(40), 0, dp(12));
        root.addView(status);

        bar = new ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal);
        bar.setMax(100);
        bar.setProgress(0);
        LinearLayout.LayoutParams barParams = new LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, dp(6));
        root.addView(bar, barParams);

        detail = new TextView(this);
        detail.setTextColor(Color.parseColor("#A1A1AA"));
        detail.setTextSize(12);
        detail.setGravity(Gravity.CENTER);
        detail.setLineSpacing(0, 1.3f);
        detail.setPadding(0, dp(12), 0, 0);
        root.addView(detail);

        View spacer = new View(this);
        root.addView(spacer, new LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, 0, 1f));

        action = new Button(this);
        action.setAllCaps(false);
        action.setTextColor(Color.parseColor("#09090B"));
        action.setTypeface(Typeface.DEFAULT_BOLD);
        action.setTextSize(16);
        GradientDrawable pill = new GradientDrawable(GradientDrawable.Orientation.LEFT_RIGHT,
                new int[]{Color.parseColor("#6EE7B7"), Color.parseColor("#67E8F9"), Color.parseColor("#38BDF8")});
        pill.setCornerRadius(dp(18));
        action.setBackground(pill);
        LinearLayout.LayoutParams buttonParams = new LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, dp(56));
        root.addView(action, buttonParams);

        TextView footer = new TextView(this);
        footer.setText("© 2026 SNPE.Inc · MIT License");
        footer.setTextColor(Color.parseColor("#52525B"));
        footer.setTextSize(11);
        footer.setGravity(Gravity.CENTER);
        footer.setPadding(0, dp(16), 0, 0);
        root.addView(footer);
        return root;
    }

    private void onAction() {
        if (busy) return;
        if (!canInstall()) {
            openPermissionSettings();
            return;
        }
        if (verifiedApk != null && verifiedApk.isFile()) {
            openInstaller(verifiedApk);
            return;
        }
        startDownload();
    }

    private boolean canInstall() {
        return Build.VERSION.SDK_INT < Build.VERSION_CODES.O || getPackageManager().canRequestPackageInstalls();
    }

    private void refreshButton() {
        if (!canInstall()) {
            setStatus("설치 권한이 필요합니다");
            setDetail("‘출처를 알 수 없는 앱 허용’을 켠 뒤 돌아와 주세요.");
            action.setText("권한 허용하기");
        } else if (verifiedApk != null && verifiedApk.isFile()) {
            setStatus("설치 준비가 끝났습니다");
            setDetail("설치 창에서 ‘설치’를 누르세요.");
            action.setText("설치 창 열기");
        } else {
            setStatus("준비되었습니다");
            setDetail("");
            action.setText("BaroNote 받아서 설치");
        }
    }

    private void openPermissionSettings() {
        Intent intent = new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + getPackageName()));
        startActivity(intent);
    }

    private void startDownload() {
        busy = true;
        action.setText("받는 중…");
        setStatus("최신 버전을 받는 중");
        setDetail("");
        bar.setProgress(0);
        new Thread(() -> {
            try {
                String expected = fetchChecksum();
                File apk = new File(getCacheDir(), APK_NAME);
                download(APK_URL, apk);
                String actual = sha256(apk);
                if (!actual.equalsIgnoreCase(expected)) {
                    //noinspection ResultOfMethodCallIgnored
                    apk.delete();
                    throw new IOException("받은 파일이 공식 파일과 다릅니다. 다시 시도해 주세요.");
                }
                ui.post(() -> {
                    busy = false;
                    verifiedApk = apk;
                    bar.setProgress(100);
                    openInstaller(apk);
                    refreshButton();
                });
            } catch (Exception e) {
                ui.post(() -> {
                    busy = false;
                    setStatus("설치하지 못했습니다");
                    setDetail(e.getMessage() == null ? "네트워크 연결을 확인하고 다시 시도하세요." : e.getMessage());
                    action.setText("다시 시도");
                    bar.setProgress(0);
                });
            }
        }, "baronote-installer").start();
    }

    private String fetchChecksum() throws IOException {
        HttpURLConnection conn = open(SHA_URL);
        try (InputStream in = conn.getInputStream()) {
            String text = new String(readAll(in), "UTF-8").trim();
            String token = text.split("\\s+")[0];
            if (!SHA256.matcher(token).matches()) throw new IOException("공식 체크섬을 확인하지 못했습니다.");
            return token;
        } finally {
            conn.disconnect();
        }
    }

    private void download(String url, File target) throws IOException {
        HttpURLConnection conn = open(url);
        try (InputStream in = conn.getInputStream(); OutputStream out = new FileOutputStream(target)) {
            long total = conn.getContentLengthLong();
            byte[] buffer = new byte[64 * 1024];
            long done = 0;
            int last = -1;
            int n;
            while ((n = in.read(buffer)) != -1) {
                out.write(buffer, 0, n);
                done += n;
                if (total > 0) {
                    int p = (int) (done * 100 / total);
                    if (p != last) {
                        last = p;
                        ui.post(() -> bar.setProgress(Math.min(99, p)));
                    }
                }
            }
        } finally {
            conn.disconnect();
        }
    }

    private HttpURLConnection open(String url) throws IOException {
        HttpURLConnection conn = (HttpURLConnection) new URL(url).openConnection();
        conn.setConnectTimeout(15000);
        conn.setReadTimeout(30000);
        conn.setInstanceFollowRedirects(true);
        int code = conn.getResponseCode();
        if (code != HttpURLConnection.HTTP_OK) {
            conn.disconnect();
            throw new IOException("서버 응답 오류 (" + code + ")");
        }
        return conn;
    }

    private static String sha256(File file) throws IOException {
        try (InputStream in = new java.io.FileInputStream(file)) {
            MessageDigest digest = MessageDigest.getInstance("SHA-256");
            byte[] buffer = new byte[64 * 1024];
            int n;
            while ((n = in.read(buffer)) != -1) digest.update(buffer, 0, n);
            StringBuilder hex = new StringBuilder();
            for (byte b : digest.digest()) hex.append(String.format(Locale.ROOT, "%02x", b));
            return hex.toString();
        } catch (java.security.NoSuchAlgorithmException e) {
            throw new IOException(e);
        }
    }

    private static byte[] readAll(InputStream in) throws IOException {
        java.io.ByteArrayOutputStream out = new java.io.ByteArrayOutputStream();
        byte[] buffer = new byte[8192];
        int n;
        while ((n = in.read(buffer)) != -1) out.write(buffer, 0, n);
        return out.toByteArray();
    }

    private void openInstaller(File apk) {
        Uri uri = FileProvider.getUriForFile(this, getPackageName() + ".fileprovider", apk);
        Intent intent = new Intent(Intent.ACTION_VIEW);
        intent.setDataAndType(uri, "application/vnd.android.package-archive");
        intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
        setStatus("설치 창을 열었습니다");
        setDetail("설치가 끝나면 BaroNote를 열어 보세요.");
        startActivity(intent);
    }

    private void setStatus(String text) {
        status.setText(text);
    }

    private void setDetail(String text) {
        detail.setText(text);
    }

    private int dp(int value) {
        return Math.round(value * getResources().getDisplayMetrics().density);
    }
}
