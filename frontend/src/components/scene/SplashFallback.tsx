/**
 * Static brand splash used as the Suspense fallback while the lazy-loaded
 * <LoadingScreen> chunk (framer-motion) is being fetched. Keeps the visual
 * continuous — theme background + centered logo — so there is NEVER a spinner
 * flash between the index.html placeholder and the animated splash.
 */
export function SplashFallback() {
  return (
    <div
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
      <img
        src="/logo-bg.webp"
        alt=""
        style={{ width: "min(60vw, 340px)", height: "auto", pointerEvents: "none" }}
      />
    </div>
  );
}