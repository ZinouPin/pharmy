import { useEffect, useState } from "react";

import { toCountdownParts } from "@/lib/time";
import type { CountdownParts } from "@/lib/time";

/**
 * Imperative countdown hook (companion to the <Countdown> component). Useful
 * where a component needs the raw parts (e.g. to drive a tone) rather than a
 * formatted string. Pauses when the tab is hidden; resyncs on focus.
 */
export function useCountdown(target: string): CountdownParts {
  const [parts, setParts] = useState<CountdownParts>(() => toCountdownParts(target));

  useEffect(() => {
    let interval: ReturnType<typeof setInterval> | null = null;
    const tick = () => setParts(toCountdownParts(target));
    const start = () => {
      tick();
      interval = setInterval(tick, 1000);
    };
    const stop = () => {
      if (interval) clearInterval(interval);
      interval = null;
    };
    const onVisibility = () => {
      if (document.visibilityState === "visible") start();
      else stop();
    };

    if (document.visibilityState === "visible") start();
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      stop();
    };
  }, [target]);

  return parts;
}
