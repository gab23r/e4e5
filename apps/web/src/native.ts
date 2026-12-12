/**
 * Running in the mobile app (Capacitor) rather than a browser: no service worker, Lichess OAuth back through the app's own address (see local/lichessLogin.ts).
 */
import { Capacitor, registerPlugin } from '@capacitor/core';

export const isNative = (): boolean => Capacitor.isNativePlatform();

export const isAndroid = (): boolean => Capacitor.getPlatform() === 'android';

/** Android only (android/app/.../LichessAppPlugin.java): the PGN to the Lichess app's analysis board. */
const LichessApp = registerPlugin<{ analyse(o: { pgn: string }): Promise<void> }>('LichessApp');

/**
 * Opens a PGN in the Lichess app when it is installed (Android app), else false (the caller opens
 * the web analysis board instead).
 */
export const analyseInLichessApp = async (pgn: string): Promise<boolean> => {
  if (!isAndroid()) return false;
  try {
    await LichessApp.analyse({ pgn });
    return true;
  } catch {
    return false;
  }
};

/** The app's address Lichess sends back to after OAuth (declared in the Android and iOS projects). */
export const NATIVE_CALLBACK = 'app.mansuba://lichess-callback';
