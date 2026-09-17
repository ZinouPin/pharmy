# Pharmy Windows native notifications (custom sound) — integration kit

Status: **scaffold + decision record. NOT built or tested here** (no
packaging certs, no WNS credentials, no device verification possible in
this environment). Do not claim this works until the operator runbook
below has been executed on a real PC.

## Decision

Smallest appropriate shell: a **WebView2 app reusing the same Vite
`dist/` build** (no Electron/Tauri runtime, no duplicated frontend),
distributed as **MSIX** (or sparse-packaged for toast identity). Why:

- The requirement is OS toast identity + a packaged mp3 + WNS for
  closed-app delivery. WebView2 + MSIX provides all three with the
  smallest new runtime (WebView2 ships with Windows).
- Electron/Tauri would add a second Chromium/runtime solely to wrap a
  page that already runs in the user's browser — rejected as
  disproportionate for a notification shell.

## Custom-audio mechanism (no browser involved)

Toast XML `<audio src="ms-appx:///Assets/Sounds/notification.mp3"/>`
(see `pharmy-toast.xml`). Package `frontend/src/assets/sounds/
notification.mp3` as Content at that path; it is the same file the
foreground page plays — one source of truth, one build-time copy.

## What the backend already supports

- `POST /devices {platform:"windows", token:<WNS channel URI>}` stores
  the destination (multi-device per user, CASCADE on user delete).
- Fan-out calls `send_wns()`, currently a **stub** returning failure
  (same pattern as the old SMS placeholder). Wiring it means: exchange
  `WNS_PACKAGE_SID`/`WNS_CLIENT_SECRET` for an OAuth token and POST the
  rendered `pharmy-toast.xml` to the channel URI; delete the row on
  404/410. The storage + fan-out shape needs no change.
- Deep links reuse the server-computed `url` (same-origin SPA path) via
  the toast `launch` attribute; the app routes it on activation
  (cold start included).

## Operator runbook (real PC required)

1. Create the WebView2 + MSIX shell pointed at the Pharmy origin.
2. Package the mp3, register the AppUserModelID (Start-menu shortcut).
3. Obtain a WNS channel URI at runtime; POST it to `/devices`.
4. Implement `send_wns()`; minimise the app; trigger a notification.
5. Confirm: native toast + `notification.mp3` + tap lands on the route.
