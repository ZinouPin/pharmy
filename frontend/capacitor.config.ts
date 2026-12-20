import type { CapacitorConfig } from "@capacitor/cli";

/**
 * Capacitor native shell for Pharmy (custom-sound push notifications).
 *
 * Standard Web Push cannot play a site-provided sound while backgrounded
 * (WHATWG NotificationOptions has no `sound` member), so the Android app
 * delivers through FCM + a native NotificationChannel carrying the bundled
 * `notification.mp3`. The web layer is the SAME Vite build (`dist/`) —
 * nothing is duplicated; Capacitor only adds the native bridge.
 *
 * Operator steps (one time): `npm run build`, `npx cap sync`, open
 * `android/` in Android Studio, add `google-services.json` (from the
 * Firebase console) under `android/app/`, build signed APK/AAB.
 * Bundle id `com.pharmy.app` is a placeholder — use your Play identity.
 */
const config: CapacitorConfig = {
  appId: "com.pharmy.app",
  appName: "Pharmy",
  webDir: "dist",
  android: {
    // Allow the WebView to reach the API origin in debug builds; release
    // uses HTTPS only (cleartext is NOT enabled here).
  },
};

export default config;
