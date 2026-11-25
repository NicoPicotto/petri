/**
 * Estadística del reparto del aporte de los dueños en el port (P4, 2026-11-19), la misma que escribe el oráculo en
 * bankruptcy.tsv desde P4 (oracle.BankruptcyWatch.ownersStart/ownersHousehold): por quiebra de empresa de consumo con
 * aporte, D = Λ (1/0), hogares, factor máximo (pagado / parte D·w/W, con w al empezar el turno del hogar), su posición,
 * y del último hogar: factor, pagado, parte, depósito antes (saldo del lote) y después (antes − pagado). Para comparar con JMAB si el
 * último hogar paga de más con la misma frecuencia y tamaño (pendientes.md, depósito de hogar negativo).
 * Solo lee: envuelve `PaymentBatch.prototype.payLoan` y `refundBailout`. Corre SEED en PRNG hasta TICKS o hasta un corte.
 * Correr desde packages/engine:
 *   SEED=1 TICKS=400 npx vitest run -c ../../reference/tools/vitest.tools.config.ts port-bailout-stats
 * Salida: reference/p0/runs/oracle/port-bailout-stats-s<SEED>.tsv (líneas "bkr" ronda empresa + las 9 columnas)
 */
import { it } from 'vitest';
import { appendFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import * as C from '../../packages/engine/src/caiani';
import { contractIds, contractOf } from '../../packages/engine/src/caiani/ledger';
import { Rng } from '../../packages/engine/src/rng';

const ORACLE = fileURLToPath(new URL('../p0/runs/oracle/', import.meta.url));
const SEED = Number(process.env.SEED ?? 1);
const TICKS = Number(process.env.TICKS ?? 400);

it('estadística del aporte de los dueños (port)', async () => {
  const out = `${ORACLE}port-bailout-stats-s${SEED}.tsv`;
  writeFileSync(out, '');
  const rng = new C.PrngCaianiRng(Rng.fromSeed(SEED));
  const s = C.initialize(rng);
  type Batch = { balance: (c: number) => number };
  const proto = C.PaymentBatch.prototype as unknown as { payLoan: (...a: unknown[]) => number; refundBailout: (...a: unknown[]) => number };
  const originalLoan = proto.payLoan;
  const originalRefund = proto.refundBailout;
  const hh = new Map(s.households.map((h) => [h.id, h]));
  let round = 0;
  type Cur = { firm: number; D: number; W: number; full: boolean; n: number; maxF: number; maxPos: number; h: number; dep: number; share: number; dep0: number; paid: number; last: number[] };
  let cur: Cur | null = null;
  const closeHousehold = (b: Batch | null) => {
    if (!cur || cur.h < 0) return;
    const f = cur.paid / cur.share;
    if (f > cur.maxF) [cur.maxF, cur.maxPos] = [f, cur.n];
    cur.last = [f, cur.paid, cur.share, cur.dep0, cur.dep0 - cur.paid];
    void b;
  };
  const flush = () => {
    if (!cur) return;
    appendFileSync(out, ['bkr', round, cur.firm, cur.full ? 1 : 0, cur.n, cur.maxF, cur.maxPos, ...cur.last].join('\t') + '\n');
    cur = null;
  };
  let lastBatch: Batch | null = null;
  const onPayment = (b: Batch, loan: number, deposit: number, units: number) => {
    lastBatch = b;
    const firm = contractOf(s.ledger, loan).issuer;
    const h = contractOf(s.ledger, deposit).holder;
    if (!cur || cur.firm !== firm) {
      closeHousehold(b);
      flush();
      const loans = contractIds(s.ledger, firm, 'liabilities', 'loan');
      let lam = 0;
      for (const id of loans) lam += b.balance(id);
      let W = 0;
      for (const id of s.populations.households) W += C.householdNetWealth(s, hh.get(id)!, (c) => b.balance(c));
      const f = s.consumptionFirms.find((x) => x.id === firm)!;
      cur = { firm, D: f.bailoutCost / 1e6, W, full: Math.abs(f.bailoutCost - lam) <= 1, n: 0, maxF: -Infinity, maxPos: 0, h: -1, dep: -1, share: NaN, dep0: NaN, paid: 0, last: [] };
    }
    if (cur.h !== h) {
      closeHousehold(b);
      cur.n += 1;
      cur.h = h;
      cur.dep = deposit;
      cur.dep0 = b.balance(deposit) / 1e6;
      cur.share = (cur.D * C.householdNetWealth(s, hh.get(h)!, (c) => b.balance(c))) / cur.W;
      cur.paid = 0;
    }
    cur.paid += units;
  };
  proto.payLoan = function (this: Batch, ...a: unknown[]) {
    const [kind, from, loan, amount] = a as [string, number, number, number];
    if (kind === 'bailout' || kind === 'bailoutExcess') {
      // El sobrepago va después del aporte del mismo hogar al mismo préstamo: suma al pagado sin abrir otro turno.
      onPayment(this, loan, from, amount / 1e6);
    }
    const r = originalLoan.apply(this, a);
    return r;
  };
  proto.refundBailout = function (this: Batch, ...a: unknown[]) {
    const [loan, deposit, amount] = a as [number, number, number];
    onPayment(this, loan, deposit, -amount / 1e6);
    return originalRefund.apply(this, a);
  };
  try {
    for (let t = 1; t <= TICKS; t++) {
      round = t;
      try {
        C.caianiTick(s, rng, {
          afterEvent: () => {
            // El reparto de la última empresa del evento se cierra al terminar el evento.
            closeHousehold(lastBatch);
            flush();
          },
        });
      } catch (err) {
        closeHousehold(lastBatch);
        flush();
        appendFileSync(out, `ERROR\t${t}\t${(err as Error).message}\n`);
        break;
      }
      await new Promise<void>((resolve) => setImmediate(resolve));
    }
  } finally {
    proto.payLoan = originalLoan;
    proto.refundBailout = originalRefund;
  }
}, 86_400_000);
