/**
 * Reproducción sintética del "Timeout calling onTaskUpdate" de vitest (diagnóstico pedido por Nico, 2026-11-17). Imita la
 * forma del V3: muchos tests seguidos de ~1 s de cálculo cada uno, cediendo una macrotarea entre tests, y algunos que
 * imprimen un console.log grande (como el resumen agrupado de las 8.000 R2 de los ticks 133, 146 y 300: ~8.000 líneas en un
 * solo console.log). Variables: BIG = tamaño en líneas del log grande (0: ninguno), N = tests, EVERY = cada cuántos tests.
 * Correr desde packages/engine:
 *   BIG=8000 npx vitest run -c ../../reference/tools/vitest.tools.config.ts rpc-timeout-repro
 */
import { afterEach, expect, it } from 'vitest';

const BIG = Number(process.env.BIG ?? 8000);
const N = Number(process.env.N ?? 120);
const EVERY = Number(process.env.EVERY ?? 10);
const WORK_MS = Number(process.env.WORK_MS ?? 800);

afterEach(() => new Promise<void>((resolve) => setImmediate(resolve)));

for (let i = 0; i < N; i++) {
  it(`paso ${i}`, () => {
    const t0 = Date.now();
    let x = 0;
    while (Date.now() - t0 < WORK_MS) x += Math.sqrt(x + 1);
    console.log(`paso ${i}: ${x.toFixed(0)} ${'resumen corto '.repeat(20)}`);
    if (BIG > 0 && i % EVERY === EVERY - 1) {
      const lines: string[] = [];
      for (let k = 0; k < BIG; k++) lines.push(`1 × residuo: "FirmBankruptcyFireSales.bankrupt aporte negativo", agente ${10000 + k}`);
      console.log(`paso ${i}, por lugar y agente:\n  ${lines.join('\n  ')}`);
    }
    expect(x).toBeGreaterThan(0);
  });
}
