/**
 * Notification sound (F-new-request).
 *
 * Plays a sound when a pharmacist's unread-count rises (a new request was
 * posted). The audio is loaded once from a Vite-bundled asset and cached.
 *
 * The .mp3 is imported as a module so Vite content-hashes the filename for
 * production builds (cache-busting) and resolves the correct path in both
 * development and production.
 *
 * Browsers require a prior user gesture before audio can play; on a freshly
 * loaded tab with no interaction the first beep may be blocked. Once the
 * pharmacist has clicked anywhere, subsequent polls can play freely.
 */

import notificationSound from "@/assets/sounds/notification.mp3";

let audio: HTMLAudioElement | null = null;

/** Play the notification sound. No-op (silently) if playback is blocked by
 *  the browser's autoplay policy. */
export function playNotificationSound(): void {
  if (typeof window === "undefined" || typeof Audio === "undefined") return;
  try {
    if (!audio) {
      audio = new Audio(notificationSound);
      audio.preload = "auto";
    }
    // Rewind so rapid successive notifications still beep from the start.
    audio.currentTime = 0;
    const result = audio.play();
    if (typeof result?.then === "function") {
      // Swallow autoplay-block / missing-file rejections; never throw to the
      // caller (the unread-count poll) — sound is a best-effort side effect.
      result.catch(() => {});
    }
  } catch {
    /* ignore: never let sound break the UI */
  }
}
