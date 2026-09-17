# Pharmy native push (custom notification sound) — operator runbook

Standard Web Push cannot play a site-provided sound while backgrounded
(WHATWG `NotificationOptions` has no `sound` member). Native shells get
the exact `notification.mp3` through OS channels instead. The browser
build is unchanged and keeps working with the OS default sound.

Source of truth for the sound: `frontend/src/assets/sounds/
notification.mp3` (foreground page plays it via `lib/sound.ts`).

## Shared backend (all platforms)

- `POST /devices {platform, token, app_version?}` — register (idempotent
  on token; multi-device per user; browsers use `/push/subscriptions`).
- `DELETE /devices {token}` — logout/reinstall cleanup.
- Fan-out: every notification goes to ALL destinations (browser subs +
  native tokens). Foreground suppression is per-client (SW visible-tab
  skip; native shell in-app render). Best-effort throughout; dead tokens
  (FCM UNREGISTERED / push-service 410/404) are deleted at send time.
- Disabled by default: empty `FCM_CREDENTIALS_FILE` (Android) and empty
  `WNS_*` (Windows) make fan-out a no-op; registration still works.

## Android (Capacitor shell in `frontend/android/`)

1. Firebase console → new project → `google-services.json` into
   `frontend/android/app/` (NEVER commit — root `.gitignore` covers it).
   Backend: set `FCM_CREDENTIALS_FILE` to the service account JSON
   (server-side file, never committed).
2. `cd frontend && npm run build && npx cap sync android`.
3. Channel contract (load-bearing): `MainActivity.CHANNEL_ID`
   (`pharmy_alerts`) MUST equal backend `ANDROID_CHANNEL_ID`
   (`backend/app/core/native_push.py`); the bundled
   `res/raw/pharmy_notification.mp3` is the channel sound. If the mp3
   changes, re-copy it to `res/raw/` and rebuild.
4. Open in Android Studio, run on a physical device, grant notification
   permission (Android 13+ runtime prompt is handled in-app), log in,
   background the app, trigger a notification → tray toast + mp3 + tap
   routes to the deep link.

## Windows

See `windows/README.md` (WebView2 + MSIX decision, toast XML template,
WNS stub on the backend). Not built here.

## Verification status

- Backend (registry, FCM shape, fan-out, cleanup): unit-tested here.
- Android/Windows on-device sound: NOT verified here (no SDK/devices) —
  do not mark complete until the runbooks above pass on real hardware.
