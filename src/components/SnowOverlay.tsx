import React, { useEffect, useRef } from 'react';

interface SnowOverlayProps {
  density?: 'normal' | 'subtle' | 'foreground';
  className?: string;
}

interface Snowflake {
  x: number;
  y: number;
  radius: number;
  speedY: number;
  driftX: number;
  swayAmp: number;
  swayFreq: number;
  phase: number;
  opacity: number;
  layer: 0 | 1 | 2;
  twinkleSpeed: number;
  isCrystal: boolean;
  rotation: number;
  rotSpeed: number;
}

/**
 * Draws a crisp, delicate 6-arm snowflake crystal centered at (0, 0).
 */
function drawCrystal(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  radius: number,
  rotation: number,
  alpha: number
) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(rotation);
  ctx.strokeStyle = `rgba(255, 255, 255, ${alpha.toFixed(3)})`;
  ctx.lineWidth = Math.max(0.95, radius * 0.17);
  ctx.lineCap = 'round';

  for (let i = 0; i < 6; i++) {
    ctx.rotate(Math.PI / 3);
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(0, -radius);
    ctx.moveTo(0, -radius * 0.55);
    ctx.lineTo(-radius * 0.3, -radius * 0.82);
    ctx.moveTo(0, -radius * 0.55);
    ctx.lineTo(radius * 0.3, -radius * 0.82);
    ctx.stroke();
  }
  ctx.restore();
}

/**
 * Bulletproof multi-depth realistic canvas snowfall animation.
 * Renders immediately on mount (never skipped by reduced-motion flags inside
 * Telegram WebViews or battery-saver modes) and tracks container resizing with
 * ResizeObserver so flakes always span 100% of the viewport.
 */
export const SnowOverlay: React.FC<SnowOverlayProps> = ({
  density = 'normal',
  className = '',
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let width = 0;
    let height = 0;
    let dpr = 1;
    let rafId = 0;
    let isDisposed = false;
    let lastTime = performance.now();
    let elapsed = 0;
    let flakes: Snowflake[] = [];

    const createFlake = (randomY: boolean): Snowflake => {
      const roll = Math.random();
      const layer: 0 | 1 | 2 =
        density === 'foreground'
          ? roll < 0.65
            ? 1
            : 2
          : roll < 0.42
          ? 0
          : roll < 0.84
          ? 1
          : 2;

      if (layer === 0) {
        return {
          x: Math.random() * width,
          y: randomY ? Math.random() * height : -10,
          radius: 1.2 + Math.random() * 1.4,
          speedY: 26 + Math.random() * 24,
          driftX: -8 + Math.random() * 16,
          swayAmp: 8 + Math.random() * 12,
          swayFreq: 0.5 + Math.random() * 0.55,
          phase: Math.random() * Math.PI * 2,
          opacity: 0.62 + Math.random() * 0.32,
          layer,
          twinkleSpeed: 1.5 + Math.random() * 2.2,
          isCrystal: false,
          rotation: 0,
          rotSpeed: 0,
        };
      }
      if (layer === 1) {
        const isCrystal = Math.random() < (density === 'foreground' ? 0.38 : 0.24);
        return {
          x: Math.random() * width,
          y: randomY ? Math.random() * height : -16,
          radius: isCrystal ? 4.0 + Math.random() * 3.4 : 2.6 + Math.random() * 2.6,
          speedY: 42 + Math.random() * 36,
          driftX: -12 + Math.random() * 24,
          swayAmp: 14 + Math.random() * 22,
          swayFreq: 0.6 + Math.random() * 0.65,
          phase: Math.random() * Math.PI * 2,
          opacity: isCrystal ? 0.8 + Math.random() * 0.2 : 0.78 + Math.random() * 0.22,
          layer,
          twinkleSpeed: 2 + Math.random() * 2.5,
          isCrystal,
          rotation: Math.random() * Math.PI * 2,
          rotSpeed: (Math.random() - 0.5) * 1.1,
        };
      }
      return {
        x: Math.random() * width,
        y: randomY ? Math.random() * height : -26,
        radius: 5.5 + Math.random() * 5.0,
        speedY: 66 + Math.random() * 44,
        driftX: -16 + Math.random() * 32,
        swayAmp: 22 + Math.random() * 28,
        swayFreq: 0.5 + Math.random() * 0.55,
        phase: Math.random() * Math.PI * 2,
        opacity: 0.42 + Math.random() * 0.28,
        layer,
        twinkleSpeed: 1.2 + Math.random() * 1.5,
        isCrystal: false,
        rotation: 0,
        rotSpeed: 0,
      };
    };

    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      const parent = canvas.parentElement;
      const nextW = Math.max(
        1,
        Math.round(rect.width || parent?.clientWidth || window.innerWidth || 400)
      );
      const nextH = Math.max(
        1,
        Math.round(rect.height || parent?.clientHeight || window.innerHeight || 800)
      );
      if (nextW === width && nextH === height && flakes.length > 0) return;

      width = nextW;
      height = nextH;
      dpr = Math.min(2, window.devicePixelRatio || 1);
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      const baseCount = density === 'foreground' ? 28 : density === 'subtle' ? 76 : 138;
      const areaFactor = Math.min(1.6, Math.max(0.85, (width * height) / (400 * 800)));
      const targetCount = Math.round(baseCount * areaFactor);
      flakes = Array.from({ length: targetCount }, () => createFlake(true));
    };

    const renderFrame = (dt: number) => {
      elapsed += dt;
      const wind = Math.sin(elapsed * 0.34) * 20 + Math.sin(elapsed * 0.12) * 10;

      ctx.clearRect(0, 0, width, height);

      for (let i = 0; i < flakes.length; i++) {
        const f = flakes[i];
        const depthFactor = f.layer === 0 ? 0.45 : f.layer === 1 ? 0.85 : 1.3;
        const sway = Math.sin(elapsed * f.swayFreq + f.phase) * f.swayAmp;

        f.y += f.speedY * dt;
        f.x += (f.driftX + wind * depthFactor + sway * 0.4) * dt;
        if (f.isCrystal) {
          f.rotation += f.rotSpeed * dt;
        }

        if (f.y > height + f.radius * 2 + 16) {
          flakes[i] = createFlake(false);
          continue;
        }
        if (f.x > width + f.radius * 3) f.x = -f.radius * 2;
        if (f.x < -f.radius * 3) f.x = width + f.radius * 2;

        const twinkle = 0.88 + 0.12 * Math.sin(elapsed * f.twinkleSpeed + f.phase);
        const alpha = Math.min(1, f.opacity * twinkle);

        if (f.layer === 0) {
          ctx.fillStyle = `rgba(255, 255, 255, ${alpha.toFixed(3)})`;
          ctx.beginPath();
          ctx.arc(f.x, f.y, f.radius, 0, Math.PI * 2);
          ctx.fill();
        } else if (f.isCrystal) {
          drawCrystal(ctx, f.x, f.y, f.radius, f.rotation, alpha);
        } else {
          const grad = ctx.createRadialGradient(
            f.x,
            f.y,
            f.radius * 0.1,
            f.x,
            f.y,
            f.radius
          );
          if (f.layer === 1) {
            grad.addColorStop(0, `rgba(255, 255, 255, ${alpha.toFixed(3)})`);
            grad.addColorStop(0.55, `rgba(224, 242, 254, ${(alpha * 0.78).toFixed(3)})`);
            grad.addColorStop(1, 'rgba(186, 230, 253, 0)');
          } else {
            grad.addColorStop(0, `rgba(255, 255, 255, ${alpha.toFixed(3)})`);
            grad.addColorStop(0.48, `rgba(224, 242, 254, ${(alpha * 0.56).toFixed(3)})`);
            grad.addColorStop(1, 'rgba(186, 230, 253, 0)');
          }
          ctx.fillStyle = grad;
          ctx.beginPath();
          ctx.arc(f.x, f.y, f.radius, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    };

    const tick = (now: number) => {
      if (isDisposed) return;
      const dt = Math.min(0.05, Math.max(0.008, (now - lastTime) / 1000));
      lastTime = now;
      renderFrame(dt);
      rafId = requestAnimationFrame(tick);
    };

    // Draw first frame immediately, then animate continuously
    resize();
    renderFrame(0.016);
    lastTime = performance.now();
    rafId = requestAnimationFrame(tick);

    // Keep canvas sized cleanly whenever layout changes
    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined' && canvas.parentElement) {
      ro = new ResizeObserver(() => resize());
      ro.observe(canvas.parentElement);
    }
    window.addEventListener('resize', resize);

    return () => {
      isDisposed = true;
      if (rafId) cancelAnimationFrame(rafId);
      if (ro) ro.disconnect();
      window.removeEventListener('resize', resize);
    };
  }, [density]);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className={`pointer-events-none select-none block w-full h-full ${className}`}
    />
  );
};
