import { useEffect, useRef, useState } from "react";
import { useLocation } from "react-router-dom";
import { useTheme } from "../context/ThemeContext";

interface Flake {
  x: number;
  y: number;
  r: number;
  speedY: number;
  swayAmp: number;
  swayFreq: number;
  phase: number;
  alpha: number;
  layer: 0 | 1 | 2;
}

function isOperationalPath(pathname: string): boolean {
  return (
    pathname === "/restaurant" ||
    pathname.startsWith("/restaurant/") ||
    pathname === "/rider" ||
    pathname.startsWith("/rider/")
  );
}

function buildFlake(width: number, height: number, randomY: boolean): Flake {
  const roll = Math.random();
  const layer: 0 | 1 | 2 = roll < 0.45 ? 0 : roll < 0.8 ? 1 : 2;
  const r =
    layer === 0 ? 1.1 + Math.random() * 0.7 : layer === 1 ? 1.9 + Math.random() * 0.9 : 2.9 + Math.random() * 1.1;
  const speedY =
    layer === 0 ? 18 + Math.random() * 10 : layer === 1 ? 28 + Math.random() * 14 : 42 + Math.random() * 16;
  const alpha =
    layer === 0 ? 0.45 + Math.random() * 0.16 : layer === 1 ? 0.65 + Math.random() * 0.16 : 0.8 + Math.random() * 0.15;

  return {
    x: Math.random() * width,
    y: randomY ? Math.random() * height : -10 - Math.random() * 24,
    r,
    speedY,
    swayAmp: 8 + Math.random() * 16,
    swayFreq: 0.6 + Math.random() * 0.8,
    phase: Math.random() * Math.PI * 2,
    alpha,
    layer,
  };
}

export function SnowfallOverlay() {
  const { isChristmas } = useTheme();
  const { pathname } = useLocation();
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [reducedMotion, setReducedMotion] = useState<boolean>(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return false;
    return Boolean(window.matchMedia("(prefers-reduced-motion: reduce)")?.matches);
  });

  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return;
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    if (!mq) return;
    const update = () => setReducedMotion(Boolean(mq.matches));
    update();
    if (typeof mq.addEventListener === "function") {
      mq.addEventListener("change", update);
      return () => mq.removeEventListener("change", update);
    }
    if (typeof mq.addListener === "function") {
      mq.addListener(update);
      return () => mq.removeListener(update);
    }
    return undefined;
  }, []);

  const enabled = isChristmas && !reducedMotion && !isOperationalPath(pathname);

  useEffect(() => {
    if (!enabled) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const styles = getComputedStyle(document.documentElement);
    const snowCore = styles.getPropertyValue("--snow-core").trim() || "white";
    const snowHalo = styles.getPropertyValue("--snow-halo").trim() || snowCore;

    let width = window.innerWidth;
    let height = window.innerHeight;
    let flakes: Flake[] = [];

    const resize = () => {
      width = window.innerWidth;
      height = window.innerHeight;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.max(1, Math.floor(width * dpr));
      canvas.height = Math.max(1, Math.floor(height * dpr));
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      const targetCount = width < 768 ? 30 : 60;
      if (flakes.length === 0) {
        flakes = Array.from({ length: targetCount }, () => buildFlake(width, height, true));
      } else if (flakes.length < targetCount) {
        while (flakes.length < targetCount) {
          flakes.push(buildFlake(width, height, true));
        }
      } else if (flakes.length > targetCount) {
        flakes = flakes.slice(0, targetCount);
      }
    };

    resize();
    window.addEventListener("resize", resize);

    let rafId: number | null = null;
    let lastTime = performance.now();

    const step = (now: number) => {
      if (document.visibilityState === "hidden") {
        rafId = null;
        return;
      }
      const dt = Math.min((now - lastTime) / 1000, 0.05);
      lastTime = now;

      ctx.clearRect(0, 0, width, height);

      for (const f of flakes) {
        f.y += f.speedY * dt;
        f.phase += f.swayFreq * dt;
        const drawX = f.x + Math.sin(f.phase) * f.swayAmp;

        if (f.y - f.r > height + 8) {
          f.y = -f.r - 6;
          f.x = Math.random() * width;
        }

        ctx.save();
        ctx.globalAlpha = f.alpha;
        // Soft cool-slate outer halo ensures visibility on both light cards and dark imagery.
        ctx.fillStyle = snowCore;
        ctx.shadowColor = snowHalo;
        ctx.shadowBlur = f.r * 2.4;
        ctx.beginPath();
        ctx.arc(drawX, f.y, f.r, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = snowHalo;
        ctx.lineWidth = 0.65;
        ctx.stroke();
        ctx.restore();
      }

      rafId = window.requestAnimationFrame(step);
    };

    const startLoop = () => {
      if (rafId !== null || document.visibilityState === "hidden") return;
      lastTime = performance.now();
      rafId = window.requestAnimationFrame(step);
    };

    const handleVisibility = () => {
      if (document.visibilityState === "hidden") {
        if (rafId !== null) {
          window.cancelAnimationFrame(rafId);
          rafId = null;
        }
      } else {
        startLoop();
      }
    };

    document.addEventListener("visibilitychange", handleVisibility);
    startLoop();

    return () => {
      window.removeEventListener("resize", resize);
      document.removeEventListener("visibilitychange", handleVisibility);
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
      }
    };
  }, [enabled]);

  if (!enabled) return null;

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      data-testid="snowfall-canvas"
      className="pointer-events-none fixed inset-0 z-40 h-full w-full"
    />
  );
}

export const Snowfall = SnowfallOverlay;
