import { useRef, useState, useEffect, lazy, Suspense } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { useI18n } from "@/i18n";
import { LoadingState } from "@/components/ui/spinner";
import { useWebGLAvailable } from "@/components/scene/useWebGLAvailable";

const LazyScene = lazy(() =>
  import("./Scene").then((m) => ({ default: m.Scene })),
);

interface LoadingScreenProps {
  isReady: boolean;
  onComplete: () => void;
}

export function LoadingScreen({ isReady, onComplete }: LoadingScreenProps) {
  // Remove the static loading-screen placeholder rendered in index.html
  // so the animated React version takes over. The static placeholder lets
  // the browser paint the hero image during initial HTML parsing (before
  // any JS executes), improving LCP by ~3s.
  useEffect(() => {
    const el = document.getElementById("pharmy-loading-screen");
    if (el) el.remove();
  }, []);

  const { t } = useI18n();
  const webgl = useWebGLAvailable();
  const [progress, setProgress] = useState(0);
  const [done, setDone] = useState(false);

  const forceCompleteRef = useRef(false);
  const intervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const timeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    let current = 0;

    intervalRef.current = setInterval(() => {
      const step = isReady || forceCompleteRef.current ? Math.random() * 12 + 2 : Math.random() * 8;
      current += step;
      if (!isReady && !forceCompleteRef.current) {
        current = Math.min(current, 90);
      }
      if (current >= 100) {
        current = 100;
        if (intervalRef.current) clearInterval(intervalRef.current);
        // Trigger the exit animation; onExitComplete below then calls onComplete.
        // This keeps the AnimatePresence + framer-motion dependency local to
        // this lazy-loaded chunk instead of pulling it into the main bundle.
        setTimeout(() => setDone(true), 1800);
      }
      setProgress(current);
    }, 80);

    timeoutRef.current = setTimeout(() => {
      forceCompleteRef.current = true;
    }, 8000);

    return () => {
      if (intervalRef.current) clearInterval(intervalRef.current);
      if (timeoutRef.current) clearTimeout(timeoutRef.current);
    };
  }, [isReady]);

  return (
    <AnimatePresence mode="wait" onExitComplete={onComplete}>
      {!done && (
        webgl ? (
          <motion.div
            key="loader"
            initial={{ opacity: 1 }}
            exit={{ opacity: 0, scale: 1.05 }}
            transition={{ duration: 1.2, ease: "easeInOut" }}
            style={{
              position: "fixed",
              inset: 0,
              width: "100vw",
              height: "100dvh",
              zIndex: 50,
              overflow: "hidden",
              margin: 0,
            }}
          >
            <img
              src="/bg-pharmy.webp"
              alt=""
              fetchpriority="high"
              style={{
                position: "absolute",
                inset: 0,
                width: "100%",
                height: "100%",
                objectFit: "cover",
                objectPosition: "center",
                pointerEvents: "none",
              }}
            />
            <Suspense fallback={<LoadingState />}>
              <LazyScene progress={progress} />
            </Suspense>

            <div
              style={{
                position: "absolute",
                bottom: "clamp(12%, 18vh, 22%)",
                left: 0,
                width: "100%",
                display: "flex",
                justifyContent: "center",
                pointerEvents: "none",
                padding: "0 16px",
                boxSizing: "border-box",
              }}
            >
              <div
                style={{
                  display: "flex",
                  flexDirection: "column",
                  alignItems: "center",
                  fontFamily: "system-ui, -apple-system, sans-serif",
                  background: "rgba(255, 255, 255, 0.75)",
                  padding: "clamp(8px, 1.5vh, 12px) clamp(20px, 6vw, 36px)",
                  borderRadius: 30,
                  backdropFilter: "blur(10px)",
                  WebkitBackdropFilter: "blur(10px)",
                  boxShadow: "0 4px 20px rgba(29, 78, 216, 0.15), 0 1px 3px rgba(0, 0, 0, 0.05)",
                  border: "1px solid rgba(255, 255, 255, 0.9)",
                }}
              >
                <div
                  style={{
                    fontSize: "clamp(28px, 7vw, 40px)",
                    fontWeight: 800,
                    color: "#1D4ED8",
                    lineHeight: 1,
                    letterSpacing: "-0.5px",
                  }}
                >
                  {Math.floor(progress)}
                  <span
                    style={{
                      fontSize: "clamp(14px, 3.5vw, 20px)",
                      fontWeight: 700,
                      marginLeft: 2,
                      color: "#0284C7",
                    }}
                  >
                    %
                  </span>
                </div>
                <div
                  style={{
                    fontSize: "clamp(10px, 2.5vw, 12px)",
                    textTransform: "uppercase",
                    letterSpacing: "clamp(3px, 1vw, 5px)",
                    fontWeight: 700,
                    color: "#0284C7",
                    marginTop: 4,
                  }}
                >
                  {t("common.loading")}
                </div>
              </div>
            </div>
          </motion.div>
        ) : (
          <motion.div
            key="no-webgl"
            initial={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.5 }}
            style={{
              position: "fixed",
              inset: 0,
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              background: "linear-gradient(135deg, #0f172a, #1e3a5f)",
            }}
          >
            <LoadingState />
          </motion.div>
        )
      )}
    </AnimatePresence>
  );
}
