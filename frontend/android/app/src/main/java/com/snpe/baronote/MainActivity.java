package com.snpe.baronote;

import android.os.Bundle;

import com.getcapacitor.BridgeActivity;
import com.snpe.baronote.callrec.CallRecorderPlugin;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(CallRecorderPlugin.class);
        super.onCreate(savedInstanceState);
    }
}
