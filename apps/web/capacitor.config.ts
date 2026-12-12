import type { CapacitorConfig } from '@capacitor/cli';

/**
 * The mobile app (Capacitor): the web app built with VITE_NATIVE=1 (pnpm build:native), in local
 * mode only (no server). Native HTTP for the app's fetch calls: Lichess and Chess.com are reached
 * without the browser's CORS rules. Back from Lichess OAuth through app.mansuba://lichess-callback.
 */
const config: CapacitorConfig = {
  appId: 'app.mansuba',
  appName: 'mansuba',
  webDir: 'dist',
  plugins: {
    CapacitorHttp: { enabled: true },
  },
};

export default config;
