package com.snpe.baronote;

import android.Manifest;
import android.content.pm.PackageManager;
import android.os.Bundle;
import android.webkit.PermissionRequest;

import androidx.core.content.ContextCompat;

import com.getcapacitor.BridgeActivity;
import com.getcapacitor.BridgeWebChromeClient;
import com.snpe.baronote.callrec.CallRecorderPlugin;

import java.util.Arrays;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(CallRecorderPlugin.class);
        super.onCreate(savedInstanceState);

        // The web page asks for the microphone through the WebView. Grant that request whenever Android
        // already allows the app to record, so recording never depends on the WebView's own permission state.
        getBridge().getWebView().setWebChromeClient(new BridgeWebChromeClient(getBridge()) {
            @Override
            public void onPermissionRequest(PermissionRequest request) {
                boolean wantsMic = Arrays.asList(request.getResources()).contains(PermissionRequest.RESOURCE_AUDIO_CAPTURE);
                boolean androidAllows = ContextCompat.checkSelfPermission(MainActivity.this, Manifest.permission.RECORD_AUDIO)
                        == PackageManager.PERMISSION_GRANTED;
                if (wantsMic && androidAllows) {
                    request.grant(request.getResources());
                    return;
                }
                super.onPermissionRequest(request);
            }
        });
    }
}
