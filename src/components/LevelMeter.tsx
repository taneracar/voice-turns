import { useEffect, useRef } from "react";
import type { MeterFrame } from "../useVoiceTurns";

const MIN_DB = -90;
const MAX_DB = 0;

/**
 * Scrolling level trace: the mic level, the adaptive noise floor, and the
 * start/stop thresholds the detector is using right now. Drawn on a canvas
 * from a ref the audio callback writes into, so 50 frames a second cost no
 * React renders.
 */
export function LevelMeter({
  frames,
  capacity = 250,
  label,
}: {
  frames: () => MeterFrame[];
  capacity?: number;
  label: string;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const el = canvas.current;
    const g = el?.getContext("2d");
    if (!el || !g) return; // jsdom has no canvas
    let raf = 0;
    const draw = () => {
      const dpr = window.devicePixelRatio || 1;
      const w = el.clientWidth;
      const h = el.clientHeight;
      if (el.width !== Math.round(w * dpr) || el.height !== Math.round(h * dpr)) {
        el.width = Math.round(w * dpr);
        el.height = Math.round(h * dpr);
      }
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      g.clearRect(0, 0, w, h);
      const css = getComputedStyle(el);
      const y = (db: number) => h - ((Math.min(MAX_DB, Math.max(MIN_DB, db)) - MIN_DB) / (MAX_DB - MIN_DB)) * h;
      const data = frames();
      const step = w / Math.max(1, capacity - 1);
      const x0 = w - (data.length - 1) * step;

      // dB grid
      g.strokeStyle = css.getPropertyValue("--color-line");
      g.lineWidth = 1;
      for (let db = -80; db < 0; db += 20) {
        g.beginPath();
        g.moveTo(0, y(db) + 0.5);
        g.lineTo(w, y(db) + 0.5);
        g.stroke();
      }

      const line = (pick: (f: MeterFrame) => number, color: string, width: number, dash: number[] = []) => {
        if (data.length < 2) return;
        g.strokeStyle = color;
        g.lineWidth = width;
        g.setLineDash(dash);
        g.beginPath();
        data.forEach((f, i) => (i ? g.lineTo(x0 + i * step, y(pick(f))) : g.moveTo(x0, y(pick(f)))));
        g.stroke();
        g.setLineDash([]);
      };

      // Level as a filled area, thresholds and floor as lines.
      if (data.length > 1) {
        g.fillStyle = css.getPropertyValue("--color-user");
        g.globalAlpha = 0.2;
        g.beginPath();
        g.moveTo(x0, h);
        data.forEach((f, i) => g.lineTo(x0 + i * step, y(f.db)));
        g.lineTo(x0 + (data.length - 1) * step, h);
        g.closePath();
        g.fill();
        g.globalAlpha = 1;
      }
      line((f) => f.db, css.getPropertyValue("--color-user"), 1.5);
      line((f) => f.floorDb, css.getPropertyValue("--color-muted"), 1, [3, 3]);
      line((f) => f.startDb, css.getPropertyValue("--color-assistant"), 1.25);
      line((f) => f.stopDb, css.getPropertyValue("--color-warn"), 1, [6, 4]);
      raf = requestAnimationFrame(draw);
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, [frames, capacity]);

  return (
    <figure className="m-0">
      <canvas ref={canvas} role="img" aria-label={label} className="block h-40 w-full rounded-xl sm:h-48" />
      <figcaption className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted">
        <Key className="bg-user" text="Mic level" />
        <Key className="bg-assistant" text="Start threshold" />
        <Key className="bg-warn" text="Keep-talking threshold" />
        <Key className="bg-muted" text="Noise floor" />
      </figcaption>
    </figure>
  );
}

function Key({ className, text }: { className: string; text: string }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <span aria-hidden className={`h-0.5 w-4 rounded ${className}`} />
      {text}
    </span>
  );
}
