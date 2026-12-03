/**
 * Grilla de los 8.000 hogares del port: un punto por hogar, en el orden de creación (cada hogar queda siempre en su lugar).
 * Color: empleado privado, empleado público o desocupado. Canvas 2D a propósito (PixiJS entra en la Fase 5).
 */
import { useEffect, useRef } from 'react';

const COLUMNS = 100;
const CELL = 5;
const DOT = 4;

export function HouseholdGrid({ status }: { status: Uint8Array }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const n = status.length;
  const rows = Math.max(1, Math.ceil(n / COLUMNS));

  useEffect(() => {
    const canvas = ref.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    const css = getComputedStyle(canvas);
    // HOUSEHOLD_STATUS: 0 desocupado, 1 privado, 2 público.
    const colors = ['--dot-unemployed', '--dot-employed', '--dot-public'].map((v) => css.getPropertyValue(v).trim());
    const ratio = window.devicePixelRatio || 1;
    canvas.width = COLUMNS * CELL * ratio;
    canvas.height = rows * CELL * ratio;
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.clearRect(0, 0, COLUMNS * CELL, rows * CELL);
    for (let k = 0; k < 3; k++) {
      ctx.fillStyle = colors[k]!;
      for (let i = 0; i < n; i++) {
        if (status[i] !== k) continue;
        ctx.fillRect((i % COLUMNS) * CELL, Math.floor(i / COLUMNS) * CELL, DOT, DOT);
      }
    }
  }, [status, n, rows]);

  return (
    <canvas ref={ref} className="dot-grid" style={{ width: COLUMNS * CELL, height: rows * CELL }} role="img" aria-label={`Grilla de ${n} hogares`} />
  );
}
