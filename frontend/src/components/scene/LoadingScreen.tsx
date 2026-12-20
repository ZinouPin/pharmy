import { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";

interface LoadingScreenProps {
  isReady: boolean;
  onComplete: () => void;
}

/**
 * Fullscreen brand splash shown before the app mounts.
 *
 * Theme-aware background (uses the `--background` token so it matches the
 * active light/dark theme), centered `logo-bg.webp`. The logo fades in, does
 * one soft glow pulse, then holds until both the flash has finished AND the
 * auth bootstrap has resolved (`isReady`). It then fades to the first page.
 */
export function LoadingScreen({ isReady, onComplete }: LoadingScreenProps) {
  const [flashDone, setFlashDone] = useState(false);
  const [done, setDone] = useState(false);
  const timeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Start the exit animation only when the flash has finished and auth is ready
  // (the first page must never appear before the session bootstrap resolves).
  useEffect(() => {
    if (flashDone && isReady) {
      setDone(true);
    }
  }, [flashDone, isReady]);

  // Safety net: never leave the splash stuck — force the exit after 8s.
  useEffect(() => {
    timeoutRef.current = setTimeout(() => setDone(true), 8000);
    return () => {
      if (timeoutRef.current) clearTimeout(timeoutRef.current);
    };
  }, []);

  return (
    <AnimatePresence mode="wait" onExitComplete={onComplete}>
      {!done && (
        <motion.div
          key="loader"
          initial={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.5, ease: "easeInOut" }}
          style={{
            position: "fixed",
            inset: 0,
            width: "100vw",
            height: "100dvh",
            zIndex: 50,
            overflow: "hidden",
            margin: 0,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            background: "hsl(var(--background))",
          }}
        >
          <motion.img
            src="/logo-bg.webp"
            alt=""
            initial={{ opacity: 1, scale: 1, filter: "brightness(1)" }}
            animate={{
              opacity: [1, 1, 0.92, 1, 0.92, 1],
              scale: [1, 1, 1.06, 1, 1.06, 1],
              // Continuous soft flash — the logo stays visible the whole time.
              filter: ["brightness(1)", "brightness(1.25)", "brightness(1)", "brightness(1.25)", "brightness(1)", "brightness(1.2)"],
            }}
            transition={{ duration: 2.2, times: [0, 0.2, 0.4, 0.6, 0.8, 1], ease: "easeInOut" }}
            onAnimationComplete={() => setFlashDone(true)}
            style={{
              width: "min(60vw, 340px)",
              height: "auto",
              pointerEvents: "none",
            }}
          />
        </motion.div>
      )}
    </AnimatePresence>
  );
}