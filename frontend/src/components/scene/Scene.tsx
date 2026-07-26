import { lazy, Suspense, useRef, useEffect, useState } from "react";

const SceneCanvas = lazy(() => import("./SceneCanvas"));

interface SceneProps {
  progress: number;
}

interface Particle {
  x: number;
  y: number;
  size: number;
  alpha: number;
  decay: number;
  vx: number;
  vy: number;
  rotation: number;
  rotSpeed: number;
  color: string;
}

export function Scene({ progress }: SceneProps) {
  const [ready, setReady] = useState(false);

  useEffect(() => {
    if (typeof requestIdleCallback === "function") {
      const id = requestIdleCallback(() => setReady(true), { timeout: 1000 });
      return () => cancelIdleCallback(id);
    }
    const id = setTimeout(() => setReady(true), 500);
    return () => clearTimeout(id);
  }, []);

  return (
    <>
      <CrossTrail />
      {ready && (
        <Suspense fallback={null}>
          <SceneCanvas progress={progress} />
        </Suspense>
      )}
    </>
  );
}

function CrossTrail() {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    let animationFrameId: number;
    const particles: Particle[] = [];

    const handleResize = () => {
      canvas.width = window.innerWidth;
      canvas.height = window.innerHeight;
    };
    handleResize();
    window.addEventListener("resize", handleResize);

    const addParticle = (x: number, y: number) => {
      particles.push({
        x,
        y,
        size: Math.random() * 8 + 14,
        alpha: 1,
        decay: Math.random() * 0.02 + 0.015,
        vx: (Math.random() - 0.5) * 1.5,
        vy: -(Math.random() * 1.8 + 0.8),
        rotation: Math.random() * Math.PI,
        rotSpeed: (Math.random() - 0.5) * 0.06,
        color: Math.random() > 0.3 ? "#1D4ED8" : "#0284C7",
      });
    };

    let lastX: number | null = null;
    let lastY: number | null = null;
    const handleMove = (clientX: number, clientY: number) => {
      if (lastX !== null && lastY !== null) {
        const dist = Math.hypot(clientX - lastX, clientY - lastY);
        if (dist < 10) return;
      }
      lastX = clientX;
      lastY = clientY;
      addParticle(clientX, clientY);
    };

    const onMouseMove = (e: MouseEvent) => handleMove(e.clientX, e.clientY);
    const onTouchMove = (e: TouchEvent) => {
      if (e.touches && e.touches[0]) {
        handleMove(e.touches[0].clientX, e.touches[0].clientY);
      }
    };

    window.addEventListener("mousemove", onMouseMove);
    window.addEventListener("touchmove", onTouchMove, { passive: true });
    window.addEventListener("touchstart", onTouchMove as EventListener, { passive: true });

    const drawCross = (
      ctx: CanvasRenderingContext2D,
      x: number,
      y: number,
      size: number,
      color: string,
      alpha: number,
      rotation: number,
    ) => {
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(rotation);
      ctx.globalAlpha = alpha;
      ctx.shadowColor = color;
      ctx.shadowBlur = 12;
      ctx.fillStyle = color;

      const armThickness = size * 0.32;
      const armLength = size;

      ctx.beginPath();
      if (ctx.roundRect) {
        ctx.roundRect(-armLength / 2, -armThickness / 2, armLength, armThickness, 3);
        ctx.roundRect(-armThickness / 2, -armLength / 2, armThickness, armLength, 3);
      } else {
        ctx.rect(-armLength / 2, -armThickness / 2, armLength, armThickness);
        ctx.rect(-armThickness / 2, -armLength / 2, armThickness, armLength);
      }
      ctx.fill();
      ctx.restore();
    };

    const render = () => {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      for (let i = particles.length - 1; i >= 0; i--) {
        const p = particles[i];
        p.x += p.vx;
        p.y += p.vy;
        p.rotation += p.rotSpeed;
        p.alpha -= p.decay;

        if (p.alpha <= 0) {
          particles.splice(i, 1);
        } else {
          drawCross(ctx, p.x, p.y, p.size, p.color, p.alpha, p.rotation);
        }
      }
      animationFrameId = requestAnimationFrame(render);
    };

    render();

    return () => {
      window.removeEventListener("resize", handleResize);
      window.removeEventListener("mousemove", onMouseMove);
      window.removeEventListener("touchmove", onTouchMove);
      window.removeEventListener("touchstart", onTouchMove as EventListener);
      cancelAnimationFrame(animationFrameId);
    };
  }, []);

  return (
    <canvas
      ref={canvasRef}
      style={{
        position: "absolute",
        inset: 0,
        width: "100%",
        height: "100%",
        pointerEvents: "none",
        zIndex: 60,
      }}
    />
  );
}
