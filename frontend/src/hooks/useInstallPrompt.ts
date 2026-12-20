import { useCallback, useEffect, useRef, useState } from "react";

const DISMISSED_KEY = "pharmy.pwa-install.dismissed.v1";

type Outcome = "accepted" | "dismissed" | "unavailable";

// Module-level capture of the beforeinstallprompt event so it's never missed
// due to React mount timing. Chrome fires this event early — before the
// component tree is hydrated — and it only fires once per page load.
// A CustomEvent is dispatched after capture so the React hook (which owns
// the consumption) can be notified asynchronously even after mount.
let _deferredPrompt: BeforeInstallPromptEvent | null = null;
if (typeof window !== "undefined") {
  window.addEventListener("beforeinstallprompt", (e) => {
    // Standard deferred-prompt pattern: we call preventDefault() to
    // suppress Chrome's auto-mini-infobar, then re-prompt via a Sonner
    // toast 4 seconds later (see InstallPromptBridge). The Chromium
    // console warning "Banner not shown: beforeinstallpromptevent
    // preventDefault() called. The page must call beforeinstallprompt
    // event.prompt() to show the banner." is a KNOWN FALSE POSITIVE
    // in the deferred-prompt pattern — Chrome logs the warning the
    // moment preventDefault() is called, regardless of whether the
    // page later calls prompt(). The actual prompt() fires later from
    // the toast's Install onClick handler. The warning is harmless
    // and appears even when prompt() is properly called afterwards.
    // Do NOT remove the preventDefault() — suppressing the mini-infobar
    // is the entire point of the deferred-prompt pattern.
    e.preventDefault();
    _deferredPrompt = e;
    window.dispatchEvent(new CustomEvent("pharmy:pwa-prompt-captured"));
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

// Test seam — resets module-level capture between tests.
// Intentionally not in the barrel export.
export function __resetDeferredPromptForTest__(): void {
  _deferredPrompt = null;
}

export function useInstallPrompt() {
  const [dismissed, setDismissed] = useState(() => !!lsGet(DISMISSED_KEY));
  const dismissedRef = useRef(dismissed);
  const [standalone] = useState(isStandaloneMode);
  const mobile = isMobileUA();
  const ios = isIOS();

  // Pure read — no side effect. The consume happens in an effect so React
  // StrictMode double-effect doesn't lose the module-level capture. The
  // useState init runs once per real mount; the effect runs twice, but the
  // consumedRef guard prevents re-consuming the same event.
  const [deferred, setDeferred] = useState<BeforeInstallPromptEvent | null>(
    () => (standalone || dismissed ? null : _deferredPrompt),
  );
  const deferredRef = useRef<BeforeInstallPromptEvent | null>(deferred);
  const consumedRef = useRef(false);

  // Sync refs for the prompt() closure and keep in sync with state
  deferredRef.current = deferred;
  dismissedRef.current = dismissed;

  // Subscribe to module-level capture notifications via CustomEvent.
  // The module-level listener saves the event into _deferredPrompt then
  // dispatches the CustomEvent. We also poll _deferredPrompt immediately
  // in case the capture happened before this effect was set up (common case).
  useEffect(() => {
    if (standalone || dismissed) return;

    const consume = () => {
      if (consumedRef.current) return;
      const event = _deferredPrompt;
      if (!event) return;
      consumedRef.current = true;
      _deferredPrompt = null;
      deferredRef.current = event;
      setDeferred(event);
    };

    const onCaptured = () => consume();
    window.addEventListener("pharmy:pwa-prompt-captured", onCaptured);
    consume();
    return () => window.removeEventListener("pharmy:pwa-prompt-captured", onCaptured);
  }, [standalone, dismissed]);

  // Clear deferred when the user accepts the native install dialog.
  useEffect(() => {
    if (standalone || dismissed) return;
    const onInstalled = () => {
      setDeferred(null);
      deferredRef.current = null;
    };
    window.addEventListener("appinstalled", onInstalled);
    return () => window.removeEventListener("appinstalled", onInstalled);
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
