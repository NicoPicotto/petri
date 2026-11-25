/**
 * Búsqueda de lotes donde las cotas estrictas del redondeo controlado no tienen solución (`relaxed` verdadero), para
 * elegir el caso a mano del camino relajado (pendientes.md, P4: tests a mano; reglas-caiani.md, sec. 1, "Cotas relajadas").
 * Lotes chicos al azar (2–6 pagos, cuentas que pueden cobrar y pagar, 1–3 bancos) con montos en tres escalas: decimales
 * chicos (0,1 a 5), montos realistas (hasta 10¹² µ) y montos cerca de 2⁵² µ. Informa cuántos relajados hubo por escala y
 * el primero de cada una.
 * Correr desde packages/engine: npx vitest run -c ../../reference/tools/vitest.tools.config.ts relaxed-search
 */
import { it } from 'vitest';
import { controlledRound } from '../../packages/engine/src/caiani/payments';
import { Rng } from '../../packages/engine/src/rng';

type Scale = 'chicos' | 'realistas' | 'cerca de 2^52';

const value = (rng: Rng, scale: Scale): number => {
  if (scale === 'chicos') return rng.nextInt(50) / 10 + (rng.nextFloat() < 0.3 ? rng.nextInt(4) : 0);
  if (scale === 'realistas') {
    // Monto × tasa, como intereses y cuotas: base grande con parte fraccionaria arbitraria.
    const base = rng.nextInt(1_000_000) * 1_000_000 + rng.nextInt(1_000_000);
    return rng.nextFloat() < 0.5 ? base * 0.0075 : rng.nextInt(10) / 10 + (rng.nextFloat() < 0.5 ? base : 0);
  }
  const big = 4_503_599_627_370_496; // 2⁵²
  return rng.nextFloat() < 0.5 ? big - rng.nextInt(4) : rng.nextInt(4) / 2;
};

it('búsqueda de lotes con cotas relajadas', () => {
  for (const scale of ['chicos', 'realistas', 'cerca de 2^52'] as Scale[]) {
    const rng = Rng.fromSeed(2026);
    let relaxed = 0;
    let first: string | null = null;
    const trials = 200_000;
    for (let t = 0; t < trials; t++) {
      const n = 2 + rng.nextInt(5);
      const nAcc = 2 + rng.nextInt(3);
      const bankOf = Array.from({ length: nAcc }, () => 1 + rng.nextInt(3));
      const rows: [number, number, number, number][] = [];
      const x: number[] = [];
      for (let i = 0; i < n; i++) {
        const a = rng.nextInt(nAcc);
        let b = rng.nextInt(nAcc);
        if (b === a) b = (a + 1) % nAcc;
        rows.push([bankOf[a]!, 100 + a, 100 + b, bankOf[b]!]);
        x.push(value(rng, scale));
      }
      const g = { fromBank: rows.map((r) => r[0]), fromAcc: rows.map((r) => r[1]), toAcc: rows.map((r) => r[2]), toBank: rows.map((r) => r[3]) };
      try {
        const r = controlledRound(x, g);
        if (r.relaxed) {
          relaxed++;
          first ??= JSON.stringify({ x, rows, m: r.m, maxGroupDiff: r.maxGroupDiff });
        }
      } catch (e) {
        console.log(`${scale}: error ${(e as Error).message} en ${JSON.stringify({ x, rows })}`);
      }
    }
    console.log(`${scale}: ${relaxed} relajados de ${trials}${first ? `; primero: ${first}` : ''}`);
  }
});
