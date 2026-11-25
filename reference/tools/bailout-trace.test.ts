/**
 * Traza del aporte de los dueños (FirmBankruptcyFireSales, evento 20/21) en el tick de un corte por depósito de hogar
 * negativo (P4, pedido de Nico, 2026-11-19): ¿el monto del último hogar sale de la fórmula de JMAB o de un resto? y, con
 * los mismos valores, ¿cuánto cobraría la fórmula de JMAB en `double`? Solo lee; no cambia el motor.
 *
 * Corre SEED en PRNG hasta TICK; en ese tick envuelve `PaymentBatch.prototype.payLoan` y `refundBailout`. Cada aporte de
 * un hogar a un préstamo (parte + sobrepago, o reembolso) se registra con el patrimonio del hogar en ese momento (el que
 * usa el port: `householdNetWealth` con los saldos del lote, antes de anotar el pago). Por empresa, al primer aporte se
 * toman: los préstamos de su lista, la pérdida inicial de cada uno (saldo del préstamo en el lote, en unidades: lo que
 * queda después de repartir la liquidez), el patrimonio total W y D (`bailoutCost`). Después se recorre la secuencia como
 * JMAB (`FirmBankruptcyFireSales` 164–190): monto = D·w/W·lᵢ/Λ en `double`, y lᵢ y Λ bajan con el monto. Se compara con lo
 * que anotó el port. Informa: la diferencia máxima, Λ y la suma de las lᵢ positivas y negativas cada 1.000 hogares, y
 * cada aporte de los últimos LAST hogares (lᵢ, Λ, w, fórmula, port).
 * Correr desde packages/engine:
 *   SEED=12 TICK=223 npx vitest run -c ../../reference/tools/vitest.tools.config.ts bailout-trace
 * Salida: reference/p0/runs/oracle/bailout-trace-s<SEED>.txt
 */
import { it } from 'vitest';
import { appendFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import * as C from '../../packages/engine/src/caiani';
import { contractIds, contractOf } from '../../packages/engine/src/caiani/ledger';
import { Rng } from '../../packages/engine/src/rng';

const ORACLE = fileURLToPath(new URL('../p0/runs/oracle/', import.meta.url));
const SEED = Number(process.env.SEED ?? 12);
const TICK = Number(process.env.TICK ?? 223);
const LAST = Number(process.env.LAST ?? 3);

type Entry = { h: number; loan: number; w: number; port: number };
type Firm = { id: number; loans: number[]; l0: number[]; W: number; D: number; entries: Entry[] };

it('traza del aporte de los dueños', async () => {
  const out = `${ORACLE}bailout-trace-s${SEED}.txt`;
  writeFileSync(out, `semilla ${SEED}, tick ${TICK}\n`);
  const rng = new C.PrngCaianiRng(Rng.fromSeed(SEED));
  const s = C.initialize(rng);
  type Batch = { balance: (c: number) => number };
  const proto = C.PaymentBatch.prototype as unknown as { payLoan: (...a: unknown[]) => number; refundBailout: (...a: unknown[]) => number };
  const originalLoan = proto.payLoan;
  const originalRefund = proto.refundBailout;
  const firms: Firm[] = [];
  const hh = new Map(s.households.map((h) => [h.id, h]));
  const wealthOf = (batch: Batch, deposit: number) => C.householdNetWealth(s, hh.get(contractOf(s.ledger, deposit).holder)!, (id) => batch.balance(id));
  const firmOf = (batch: Batch, loan: number): Firm => {
    const id = contractOf(s.ledger, loan).issuer;
    let f = firms[firms.length - 1];
    if (!f || f.id !== id) {
      const loans = [...contractIds(s.ledger, id, 'liabilities', 'loan')];
      let W = 0;
      for (const h of s.populations.households) W += C.householdNetWealth(s, hh.get(h)!, (c) => batch.balance(c));
      const firm = s.consumptionFirms.find((x) => x.id === id)!;
      f = { id, loans, l0: loans.map((x) => batch.balance(x) / 1e6), W, D: firm.bailoutCost / 1e6, entries: [] };
      firms.push(f);
    }
    return f;
  };
  const report = () => {
    for (const f of firms) {
      const l = [...f.l0];
      let Lam = l.reduce((a, b) => a + b, 0);
      appendFileSync(out, `\nempresa ${f.id}: ${f.loans.length} préstamos, D = ${f.D} (bailoutCost, redondeado a µ), W = ${f.W}, Λ inicial = ${Lam}, pérdidas iniciales ${l.map((x) => x.toPrecision(6)).join(' ')}\n`);
      // D exacto (sin el redondeo de bailoutCost): del primer aporte, D = a·W·Λ/(w·l).
      const e0 = f.entries[0]!;
      const D = (e0.port * f.W * Lam) / (e0.w * l[f.loans.indexOf(e0.loan)]!);
      appendFileSync(out, `D deducido del primer aporte ${D} (contra bailoutCost ${f.D})\n`);
      const order: number[] = [];
      for (const e of f.entries) if (order[order.length - 1] !== e.h) order.push(e.h);
      const lastSet = new Set(order.slice(-LAST));
      let maxRel = 0;
      let maxAt = '';
      let k = 0;
      let prevH = -1;
      for (const e of f.entries) {
        if (e.h !== prevH) {
          if (k % 1000 === 0) {
            let pos = 0;
            let neg = 0;
            for (const x of l) if (x >= 0) pos += x; else neg += x;
            appendFileSync(out, `  hogar nº ${k}: Λ = ${Lam.toPrecision(8)}, Σ lᵢ > 0 = ${pos.toPrecision(8)}, Σ lᵢ < 0 = ${neg.toPrecision(8)}\n`);
          }
          k += 1;
          prevH = e.h;
        }
        const i = f.loans.indexOf(e.loan);
        const formula = (((D * e.w) / f.W) * l[i]!) / Lam;
        const rel = Math.abs(formula - e.port) / Math.max(Math.abs(formula), 1e-12);
        if (rel > maxRel) [maxRel, maxAt] = [rel, `hogar ${e.h} préstamo ${e.loan}: fórmula ${formula}, port ${e.port}`];
        if (lastSet.has(e.h)) {
          appendFileSync(out, `  hogar ${e.h} (nº ${k} de ${order.length}) préstamo ${i} (${e.loan}): lᵢ = ${l[i]}, Λ = ${Lam}, w = ${e.w}, fórmula de JMAB = ${formula}, port = ${e.port}\n`);
        }
        l[i]! -= e.port;
        Lam -= e.port;
      }
      appendFileSync(out, `  diferencia relativa máxima fórmula/port: ${maxRel} (${maxAt})\n  al final: Λ = ${Lam}, pérdidas ${l.map((x) => x.toPrecision(6)).join(' ')}\n`);
    }
  };
  for (let t = 1; t <= TICK; t++) {
    let last = -1;
    if (t === TICK) {
      proto.payLoan = function (this: Batch, ...a: unknown[]) {
        const [kind, from, loan, amount] = a as [string, number, number, number];
        if (kind === 'bailout') {
          const f = firmOf(this, loan);
          f.entries.push({ h: contractOf(s.ledger, from).holder, loan, w: wealthOf(this, from), port: amount / 1e6 });
        } else if (kind === 'bailoutExcess') {
          const f = firms[firms.length - 1]!;
          const e = f.entries[f.entries.length - 1]!;
          if (e.loan !== loan || e.h !== contractOf(s.ledger, from).holder) throw new Error('sobrepago sin su aporte');
          e.port += amount / 1e6;
        }
        return originalLoan.apply(this, a);
      };
      proto.refundBailout = function (this: Batch, ...a: unknown[]) {
        const [loan, deposit, amount] = a as [number, number, number];
        const f = firmOf(this, loan);
        f.entries.push({ h: contractOf(s.ledger, deposit).holder, loan, w: wealthOf(this, deposit), port: -amount / 1e6 });
        return originalRefund.apply(this, a);
      };
    }
    try {
      C.caianiTick(s, rng, { afterEvent: (id) => { last = id; } });
    } catch (err) {
      appendFileSync(out, `ERROR en el tick ${t}, último evento completo ${last}: ${(err as Error).message}\n`);
      break;
    }
    if (t % 50 === 0) appendFileSync(out, `tick ${t} ok\n`);
    await new Promise<void>((resolve) => setImmediate(resolve));
  }
  proto.payLoan = originalLoan;
  proto.refundBailout = originalRefund;
  report();
}, 86_400_000);
