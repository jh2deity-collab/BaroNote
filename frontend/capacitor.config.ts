import type { CapacitorConfig } from '@capacitor/cli';

// The Android app wraps the static phone build (out/, APP_TARGET=apk). It talks to the user's BaroNote server
// over HTTPS; the server address is entered in the app.
const config: CapacitorConfig = {
  appId: 'com.snpe.baronote',
  appName: 'BaroNote',
  webDir: 'out',
  backgroundColor: '#09090B',
  android: {
    backgroundColor: '#09090B',
  },
};

export default config;
