package com.e4e5;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(LichessAppPlugin.class);
        super.onCreate(savedInstanceState);
    }
}
