/**
 * Reactive read of `Notification.permission`.
 *
 * The permission value only changes via user interaction (the browser's
 * permission dialog, or the user flipping the site's permission in browser
 * settings). `Notification` does NOT expose a usable static `addEventListener`
 * (WebIDL puts EventTarget members on the prototype, not the constructor),
 * so the store is backed by:
 *  1. `navigator.permissions.query({ name: "notifications" })` — the
 *     returned `PermissionStatus` fires `change` on Chrome / Edge / Firefox /
 *     Android. Unsupported engines reject the query, which is swallowed.
 *  2. a `focus` listener on `window` — the universal fallback: granting or
 *     revoking in browser settings requires returning to the tab, which
 *     fires `focus` (Safari, and any engine without a `change` event).
 */
import { useCallback, useSyncExternalStore } from "react";

import {
  getDesktopPermission,
  requestDesktopPermission,
} from "@/lib/notificationsDesktop";

export type PermissionState = NotificationPermission | "unsupported";

function subscribe(callback: () => void): () => void {
  let permissionStatus: PermissionStatus | null = null;
  let disposed = false;

  const query = (
    navigator as { permissions?: { query?: (desc: { name: "notifications" }) => Promise<PermissionStatus> } }
  ).permissions?.query;
  if (query) {
    query({ name: "notifications" })
      .then((status) => {
        if (disposed) return;
        permissionStatus = status;
        status.addEventListener("change", callback);
      })
      .catch(() => {
        /* unsupported permission name — the focus listener covers it */
      });
  }
  window.addEventListener("focus", callback);

  return () => {
    disposed = true;
    permissionStatus?.removeEventListener("change", callback);
    window.removeEventListener("focus", callback);
  };
}

function getSnapshot(): PermissionState {
  return getDesktopPermission();
}

export interface UseNotificationPermissionResult {
  /** "default" | "granted" | "denied" | "unsupported". */
  permission: PermissionState;
  /** True when the current browser can show OS-level notifications. */
  supported: boolean;
  /** Ask the browser for permission; resolves with the new state. */
  requestPermission: () => Promise<NotificationPermission>;
}

export function useNotificationPermission(): UseNotificationPermissionResult {
  const permission = useSyncExternalStore(subscribe, getSnapshot, () => "unsupported");
  const request = useCallback(() => requestDesktopPermission(), []);
  return { permission, supported: permission !== "unsupported", requestPermission: request };
}
