/**
 * Diagnóstico (2026-11-16): magnitud de la rareza de `Households.updateExpectations` (215–240): `int qty += cantidad`
 * trunca en cada suma, y la observación del precio de consumo es Σ precio × cantidad / qty con ese qty. Compara, por hogar,
 * esa observación con la del promedio ponderado sin truncar (Σ precio × cantidad / Σ cantidad), sobre los bienes del tick
 * (volcado después del evento 18). Solo lee.
 * Correr desde packages/engine: npx vitest run -c ../../reference/tools/vitest.tools.config.ts hh-qty-bias
 */
import { fileURLToPath } from 'node:url';
import { it } from 'vitest';
import { dumpExists, readDump, stateFromDump } from '../../packages/engine/test/support/jmab-dump';

const ORACLE = fileURLToPath(new URL('../p0/runs/oracle/', import.meta.url));
const RUNS = [
  ['p3-t50', 50],
  ['p3-t146', 146],
  ['p3-s102-t300', 300],
] as const;

for (const [run, tick] of RUNS) {
  const path = `${ORACLE}${run}/state/tick-${tick}-ev-18.jsonl`;
  it.skipIf(!dumpExists(path))(`sesgo de la observación del precio, tick ${tick}`, () => {
    const s = stateFromDump(readDump(path));
    const ratios: number[] = [];
    let zero = 0;
    let none = 0;
    let goodsPer = 0;
    let truncatedTotal = 0;
    let exactTotal = 0;
    for (const h of s.households) {
      const goods = h.consumptionGoods;
      if (goods.length === 0) {
        none++;
        continue;
      }
      goodsPer += goods.length;
      let qty = 0;
      let q = 0;
      let pq = 0;
      for (const g of goods) {
        qty = Math.trunc(qty + g.quantity); // (int)(qty + cantidad), cantidades ≥ 0
        q += g.quantity;
        pq += g.price * g.quantity;
      }
      truncatedTotal += qty;
      exactTotal += q;
      if (qty === 0) {
        zero++;
        continue;
      }
      ratios.push(pq / qty / (pq / q)); // observación con truncado / promedio ponderado = q / qty
    }
    ratios.sort((a, b) => a - b);
    const pct = (p: number) => ratios[Math.min(ratios.length - 1, Math.floor(p * ratios.length))]!;
    const mean = ratios.reduce((a, b) => a + b, 0) / ratios.length;
    console.log(
      `tick ${tick} (${run}): hogares con bienes ${s.households.length - none} (${(goodsPer / (s.households.length - none)).toFixed(2)} bienes c/u), sin bienes ${none}, qty = 0 con bienes ${zero}; ` +
        `observación / promedio ponderado: media ${mean.toFixed(4)}, mediana ${pct(0.5).toFixed(4)}, p90 ${pct(0.9).toFixed(4)}, máx ${ratios[ratios.length - 1]!.toFixed(4)}; ` +
        `Σ qty truncado / Σ cantidad ${(truncatedTotal / exactTotal).toFixed(4)}`,
    );
  });
}
