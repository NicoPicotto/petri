/**
 * Diagnóstico de un corte de una réplica de V4 (P4, 2026-11-19): la semilla 70 cortó en el tick 71 con
 * "PaymentBatch.pay: monto inválido -0.19999999999999996", sin decir en qué evento. Solo lee; no cambia el motor.
 * Corre SEED en PRNG como port-v4.test.ts hasta TICK; en ese tick envuelve `PaymentBatch.prototype.pay` para registrar,
 * (y `payLoan`), cuando el monto es negativo o no finito: el contrato origen y destino (dueño, tipo, saldo en el ledger, saldo en el lote)
 * y la categoría. Con BAILOUTS=1, además un resumen por préstamo de los aportes de los dueños del tick. Al cortar informa el último evento completo, el mensaje y el stack.
 * Correr desde packages/engine:
 *   SEED=70 TICK=71 npx vitest run -c ../../reference/tools/vitest.tools.config.ts port-crash-diag
 * Salida: reference/p0/runs/oracle/port-crash-diag-s<SEED>.txt
 */
import { it } from 'vitest';
import { appendFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import * as C from '../../packages/engine/src/caiani';
import { contractOf } from '../../packages/engine/src/caiani/ledger';
import { Rng } from '../../packages/engine/src/rng';

const ORACLE = fileURLToPath(new URL('../p0/runs/oracle/', import.meta.url));
const SEED = Number(process.env.SEED ?? 70);
const TICK = Number(process.env.TICK ?? 71);

it('diagnóstico de un corte de V4', async () => {
  const out = `${ORACLE}port-crash-diag-s${SEED}.txt`;
  writeFileSync(out, `semilla ${SEED}, tick ${TICK}\n`);
  const rng = new C.PrngCaianiRng(Rng.fromSeed(SEED));
  const s = C.initialize(rng);
  const proto = C.PaymentBatch.prototype as unknown as { pay: (...a: unknown[]) => void; payLoan: (...a: unknown[]) => number; refundBailout: (...a: unknown[]) => number; balance: (c: number) => number };
  const originalRefund = proto.refundBailout;
  // Resumen por préstamo de los aportes de los dueños del tick TICK (BAILOUTS=1): cantidad, suma, máximo y quién lo paga,
  // el primer pago, el último, y los reembolsos (aportes negativos).
  type Agg = { n: number; sum: number; max: number; maxFrom: number; maxAt: number; first: number; last: number; refunds: number; refundSum: number; maxRefund: number; seq: number[] };
  const agg = new Map<string, Agg>();
  const aggOf = (loan: number, kind: string) => {
    const k = `${loan} ${kind}`;
    let a = agg.get(k);
    if (!a) agg.set(k, (a = { n: 0, sum: 0, max: 0, maxFrom: -1, maxAt: -1, first: NaN, last: NaN, refunds: 0, refundSum: 0, maxRefund: 0, seq: [] }));
    return a;
  };
  const dumpAgg = () => {
    for (const [k, a] of agg) {
      appendFileSync(out, `aportes al préstamo ${k}: ${a.n} pagos, suma ${a.sum / 1e6}, máximo ${a.max / 1e6} (contrato ${a.maxFrom}, pago nº ${a.maxAt}), primero ${a.first / 1e6}, último ${a.last / 1e6}; reembolsos ${a.refunds}, suma ${a.refundSum / 1e6}, máximo ${a.maxRefund / 1e6}\n`);
      appendFileSync(out, `  montos cada 500 pagos: ${a.seq.map((x) => (x / 1e6).toPrecision(4)).join(' ')}\n`);
    }
  };
  const original = proto.pay;
  const originalLoan = proto.payLoan;
  const describe = (batch: { balance: (c: number) => number }, id: number) => {
    const c = contractOf(s.ledger, id) as unknown as Record<string, unknown>;
    return `contrato ${id} ${JSON.stringify(c)} saldo en el lote ${batch.balance(id)}`;
  };
  for (let t = 1; t <= TICK; t++) {
    let last = -1;
    if (t === TICK) {
      proto.pay = function (this: { balance: (c: number) => number }, ...a: unknown[]) {
        const [from, to, amount, category] = a as [number, number, number, string];
        if (!Number.isFinite(amount) || amount < 0) {
          appendFileSync(out, `pago inválido después del evento ${last}: monto ${amount}, categoría ${category}\n  origen: ${describe(this, from)}\n  destino: ${describe(this, to)}\n`);
        }
        return original.apply(this, a);
      };
      proto.payLoan = function (this: { balance: (c: number) => number }, ...a: unknown[]) {
        const [kind, from, loan, amount] = a as [string, number, number, number];
        if (process.env.BAILOUTS && (kind === 'bailout' || kind === 'bailoutExcess')) {
          const g = aggOf(loan, kind);
          if (g.n % 500 === 0 || amount > 1e8) g.seq.push(amount);
          g.n += 1;
          g.sum += amount;
          if (g.n === 1) g.first = amount;
          g.last = amount;
          if (amount > g.max) Object.assign(g, { max: amount, maxFrom: from, maxAt: g.n });
        }
        if (!Number.isFinite(amount) || amount < 0) {
          appendFileSync(out, `payLoan inválido después del evento ${last}: ${kind}, monto ${amount}\n  origen: ${describe(this, from)}\n  préstamo: ${describe(this, loan)}\n`);
        }
        return originalLoan.apply(this, a);
      };
      proto.refundBailout = function (this: unknown, ...a: unknown[]) {
        const [loan, , amount] = a as [number, number, number];
        if (process.env.BAILOUTS) {
          const g = aggOf(loan, 'bailout');
          g.refunds += 1;
          g.refundSum += amount;
          g.maxRefund = Math.max(g.maxRefund, amount);
        }
        return originalRefund.apply(this, a);
      };
    }
    try {
      C.caianiTick(s, rng, { afterEvent: (id) => { last = id; } });
    } catch (err) {
      appendFileSync(out, `ERROR en el tick ${t}, último evento completo ${last}: ${(err as Error).message}\n${(err as Error).stack}\n`);
      dumpAgg();
      proto.pay = original;
      proto.payLoan = originalLoan;
      proto.refundBailout = originalRefund;
      return;
    }
    if (t % 10 === 0) appendFileSync(out, `tick ${t} ok\n`);
    await new Promise<void>((resolve) => setImmediate(resolve));
  }
  dumpAgg();
  proto.pay = original;
  proto.payLoan = originalLoan;
  proto.refundBailout = originalRefund;
  appendFileSync(out, `sin corte hasta el tick ${TICK}\n`);
}, 86_400_000);
