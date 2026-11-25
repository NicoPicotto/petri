/**
 * Camino (a) para las cuotas de la quiebra por salarios (P3, 2026-11-14; sec. 27 de docs/reglas-caiani.md): cada
 * empleado recibe D/n en `double` (como JMAB) y el último D − Σ(anteriores). Verifica, sin tocar el motor:
 * 1. que la suma secuencial en `double` de las n cuotas es exactamente D (lema de Sterbenz: la resta es exacta porque
 *    Σ(anteriores) está entre D/2 y D para n ≥ 2);
 * 2. que el redondeo controlado (`controlledRound`, el del motor) reparte exactamente D en enteros, con otros pagos en
 *    el mismo lote (salarios de otras empresas a los mismos hogares), y cada cuota a < 1 µ de D/n.
 * Correr desde packages/engine: npx vitest run -c ../../reference/tools/vitest.tools.config.ts wage-split-exact
 */
import { expect, it } from 'vitest';
import { controlledRound } from '../../packages/engine/src/caiani/payments';
import { Rng } from '../../packages/engine/src/rng';

const shares = (D: number, n: number): number[] => {
  const x: number[] = [];
  let acc = 0;
  for (let i = 0; i < n - 1; i++) {
    x.push(D / n);
    acc += D / n;
  }
  x.push(D - acc);
  return x;
};

it('la suma secuencial de las cuotas es exactamente D (2.000.000 de casos)', () => {
  const rng = Rng.fromSeed(7);
  let bad = 0;
  for (let k = 0; k < 2_000_000; k++) {
    const D = Math.floor(rng.nextFloat() * 2 ** (10 + Math.floor(rng.nextFloat() * 30))); // hasta ~10¹² µ
    const n = 1 + Math.floor(rng.nextFloat() * 200);
    let s = 0;
    for (const v of shares(D, n)) s += v;
    if (s !== D) bad++;
  }
  expect(bad).toBe(0);
});

it('el redondeo controlado reparte exactamente D, con otros pagos en el lote (3.000 lotes)', () => {
  const rng = Rng.fromSeed(11);
  let worstShare = 0;
  for (let k = 0; k < 3000; k++) {
    const banks = 10;
    const households = 200;
    const hhBank = Array.from({ length: households }, () => Math.floor(rng.nextFloat() * banks));
    const x: number[] = [];
    const fromBank: number[] = [];
    const fromAcc: number[] = [];
    const toAcc: number[] = [];
    const toBank: number[] = [];
    // Otras empresas que pagan salarios en double (cuentas 10.000 + j, banco al azar).
    for (let j = 0; j < 20; j++) {
      const b = Math.floor(rng.nextFloat() * banks);
      for (let e = 0; e < 10; e++) {
        const h = Math.floor(rng.nextFloat() * households);
        x.push(1e6 * (3 + 4 * rng.nextFloat()));
        fromBank.push(100 + b);
        fromAcc.push(10_000 + j);
        toAcc.push(h);
        toBank.push(100 + hhBank[h]!);
      }
    }
    // La empresa quebrada (cuenta 20.000, saldo D) reparte su depósito entre n empleados.
    const D = Math.floor(rng.nextFloat() * 1e9);
    const n = 1 + Math.floor(rng.nextFloat() * 60);
    const b = Math.floor(rng.nextFloat() * banks);
    const start = x.length;
    for (const v of shares(D, n)) {
      const h = Math.floor(rng.nextFloat() * households);
      x.push(v);
      fromBank.push(100 + b);
      fromAcc.push(20_000);
      toAcc.push(h);
      toBank.push(100 + hhBank[h]!);
    }
    const r = controlledRound(x, { fromBank, fromAcc, toAcc, toBank }, (acc) => (acc === 20_000 ? D : undefined));
    expect(r.relaxed).toBe(false);
    let paid = 0;
    for (let i = start; i < x.length; i++) {
      paid += r.m[i]!;
      worstShare = Math.max(worstShare, Math.abs(r.m[i]! - D / n));
    }
    expect(paid).toBe(D);
  }
  expect(worstShare).toBeLessThan(1);
  console.log(`peor cuota contra D/n: ${worstShare.toFixed(6)} µ`);
});
