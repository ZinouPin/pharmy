import { useCallback, useEffect, useRef, useState } from "react";

const DISMISSED_KEY = "pharmy.pwa-install.dismissed.v1";

type Outcome = "accepted" | "dismissed" | "unavailable";

// Module-level capture of the beforeinstallprompt event so it's never missed
// due to React mount timing. Chrome fires this event early — before the
// component tree is hydrated — and it only fires once per page load.
let _deferredPrompt: BeforeInstallPromptEvent | null = null;
if (typeof window !== "undefined") {
  window.addEventListener("beforeinstallprompt", (e) => {
    e.preventDefault();
    _deferredPrompt = e;
  });
}

function lsGet(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function lsSet(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* localStorage unavailable (private mode) — swallow */
  }
}

function isMobileUA(): boolean {
  return /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
}

function isIOS(): boolean {
  return /iPhone|iPad|iPod/i.test(navigator.userAgent);
}

function isStandaloneMode(): boolean {
  if (typeof window === "undefined") return false;
  if ((navigator as unknown as { standalone?: boolean }).standalone) return true;
  try {
    return window.matchMedia("(display-mode: standalone)").matches;
  } catch {
    return false;
  }
}

export function useInstallPrompt() {
  const [dismissed, setDismissed] = useState(() => !!lsGet(DISMISSED_KEY));
  const dismissedRef = useRef(dismissed);
  const [standalone] = useState(isStandaloneMode);
  const mobile = isMobileUA();
  const ios = isIOS();

  // Consume the module-level capture once so it doesn't leak across renders
  // or tests. In production the event fires once per page load before React
  // mounts; subsequent hook calls get null.
  const initialDeferred = standalone || dismissed ? null : _deferredPrompt;
  _deferredPrompt = null;
  const [deferred, setDeferred] = useState<BeforeInstallPromptEvent | null>(initialDeferred);
  const deferredRef = useRef<BeforeInstallPromptEvent | null>(initialDeferred);

  // Keep refs in sync for the event handler closure
  dismissedRef.current = dismissed;

  useEffect(() => {
    if (standalone || dismissed) return;

    const onPrompt = (e: Event) => {
      e.preventDefault();
      const event = e as BeforeInstallPromptEvent;
      setDeferred(event);
      deferredRef.current = event;
    };

    const onInstalled = () => {
      setDeferred(null);
      deferredRef.current = null;
    };

    window.addEventListener("beforeinstallprompt", onPrompt);
    window.addEventListener("appinstalled", onInstalled);
    return () => {
      window.removeEventListener("beforeinstallprompt", onPrompt);
      window.removeEventListener("appinstalled", onInstalled);
    };
  }, [standalone, dismissed]);

  const prompt = useCallback(async (): Promise<Outcome> => {
    const event = deferredRef.current;
    if (!event) return "unavailable";
    deferredRef.current = null;
    setDeferred(null);
    try {
      await event.prompt();
      const { outcome } = await event.userChoice;
      if (outcome === "accepted") {
        lsSet(DISMISSED_KEY, String(Date.now()));
        setDismissed(true);
      }
      return outcome;
    } catch {
      return "unavailable";
    }
  }, []);

  const dismissForever = useCallback(() => {
    lsSet(DISMISSED_KEY, String(Date.now()));
    setDismissed(true);
    setDeferred(null);
    deferredRef.current = null;
  }, []);

  return {
    mobile,
    ios,
    standalone,
    canInstall: !!deferred,
    dismissed,
    prompt,
    dismissForever,
  };
}
