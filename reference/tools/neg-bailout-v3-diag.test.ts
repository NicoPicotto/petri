/**
 * Diagnóstico del V3 del depósito de hogar negativo (P5/V5, 2026-11-25): por qué el evento 21 suelto de `p5-neg-g20-s6`
 * (tick 204) y `p5-neg-g20-s29` (tick 207) no pasa. Solo lee; no cambia el motor.
 *
 * Para cada tick: corre el evento 21 desde el volcado del evento 20 (reglas de γ2 = 0, sorteos del oráculo, sin registrador)
 * sobre dos estados: A, el del V3 (saldos y campos en µ, redondeados), y B, el mismo volcado con los `double` de JMAB (como
 * el estado B de input-error-check.test.ts: aserciones de enteros flojas, el lote no se cierra y un pago negativo de menos de
 * 10⁻⁶ µ, un residuo de JMAB, se anota como 0). En los dos envuelve los aportes de los dueños (`payLoan('bailout' y
 * 'bailoutExcess')`, `refundBailout`) y, por empresa quebrada, recorre la secuencia como JMAB (D·w/W·lᵢ/Λ, con lᵢ y Λ que
 * bajan con cada aporte), igual que bailout-trace.test.ts. Informa por empresa D, W, Λ inicial y, para los últimos LAST
 * hogares, lᵢ, Λ, w y el aporte en A y en B; y para cada hogar con el depósito negativo al cerrar, el saldo en A, en B y en
 * JMAB (volcado del evento 21).
 * Correr desde packages/engine:
 *   npx vitest run -c ../../reference/tools/vitest.tools.config.ts neg-bailout-v3-diag
 * Salida: reference/p0/runs/oracle/neg-bailout-v3-diag.txt
 */
import { it } from 'vitest';
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import * as C from '../../packages/engine/src/caiani';
import { contractIds, contractOf } from '../../packages/engine/src/caiani/ledger';
import { INPUT_FIELDS, INPUT_VALUES, householdDepositBalances, idMaps, readDump, stateFromDump } from '../../packages/engine/test/support/jmab-dump';
import { RULES_G2_0 } from '../../packages/engine/test/support/v3-runs';

const ORACLE = fileURLToPath(new URL('../p0/runs/oracle/', import.meta.url));
const CASES = [
  { run: 'p5-neg-g20-s6', tick: 204 },
  { run: 'p5-neg-g20-s29', tick: 207 },
];
const LAST = Number(process.env.LAST ?? 3);
const RULES = { ...C.RULES, ...RULES_G2_0 };

type Entry = { h: number; loan: number; w: number; amount: number };
type Firm = { id: number; loans: number[]; l0: number[]; W: number; D: number; entries: Entry[] };
type Batch = { balance: (c: number) => number };

/** Corre el evento 21 sobre `s` y devuelve las empresas con sus aportes y el lote (sin cerrar si `loose`). */
function run(s: C.CaianiState, rng: C.CaianiRng, loose: boolean): { firms: Firm[]; balance: (c: number) => number } {
  const proto = C.PaymentBatch.prototype as unknown as {
    payLoan: (...a: unknown[]) => number;
    refundBailout: (...a: unknown[]) => number;
    pay: (...a: unknown[]) => void;
    settle: () => unknown;
  };
  const saved = { payLoan: proto.payLoan, refundBailout: proto.refundBailout, pay: proto.pay, settle: proto.settle, isSafe: Number.isSafeInteger };
  const firms: Firm[] = [];
  const hh = new Map(s.households.map((h) => [h.id, h]));
  let lastBatch: Batch | undefined;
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
  proto.payLoan = function (this: Batch, ...a: unknown[]) {
    lastBatch = this;
    // En B, el lugar que queda en un préstamo puede ser un residuo negativo de JMAB (−3,8·10⁻⁹ µ en s6): se anota 0.
    if (loose && (a[3] as number) < 0 && (a[3] as number) > -1e-6) a[3] = 0;
    const [kind, from, loan, amount] = a as [string, number, number, number];
    if (kind === 'bailout') {
      firmOf(this, loan).entries.push({ h: contractOf(s.ledger, from).holder, loan, w: wealthOf(this, from), amount: amount / 1e6 });
    } else if (kind === 'bailoutExcess') {
      const e = firms[firms.length - 1]!.entries.at(-1)!;
      e.amount += amount / 1e6;
    }
    return saved.payLoan.apply(this, a);
  };
  proto.refundBailout = function (this: Batch, ...a: unknown[]) {
    lastBatch = this;
    const [loan, deposit, amount] = a as [number, number, number];
    firmOf(this, loan).entries.push({ h: contractOf(s.ledger, deposit).holder, loan, w: wealthOf(this, deposit), amount: -amount / 1e6 });
    return saved.refundBailout.apply(this, a);
  };
  if (loose) {
    Number.isSafeInteger = ((x: unknown) => typeof x === 'number' && Number.isFinite(x)) as typeof Number.isSafeInteger;
    proto.pay = function (this: Batch, ...a: unknown[]) {
      lastBatch = this;
      const amount = a[2] as number;
      if (amount < 0 && amount > -1e-6) a[2] = 0; // residuo negativo de JMAB (un segundo depósito de −3,8·10⁻¹⁵)
      return saved.pay.apply(this, a);
    };
    proto.settle = function (this: Batch) {
      lastBatch = this;
      closed = true;
      const self = this as unknown as { settled: boolean; rounded: number[]; pending: { amount: number }[] };
      self.settled = true;
      self.rounded = self.pending.map((p) => p.amount);
      return { payments: 0, relaxed: false, maxPaymentDiff: 0, maxGroupDiff: 0, edges: new Map() };
    };
  }
  let closed = false;
  try {
    C.wagePaymentEvent(s, rng);
  } catch (err) {
    // En B, lo que falla después de leer el lote (las quitas del final, con saldos no enteros) no importa.
    if (!loose || !closed) throw err;
  } finally {
    proto.payLoan = saved.payLoan;
    proto.refundBailout = saved.refundBailout;
    proto.pay = saved.pay;
    proto.settle = saved.settle;
    Number.isSafeInteger = saved.isSafe;
  }
  const b = lastBatch;
  return { firms, balance: loose && b ? (c) => b.balance(c) : (c) => contractOf(s.ledger, c).amount };
}

it('diagnóstico del evento 21 de s6 y s29 (depósito de hogar negativo)', () => {
  const out = `${ORACLE}neg-bailout-v3-diag.txt`;
  writeFileSync(out, `Diagnóstico del evento 21 suelto (neg-bailout-v3-diag.test.ts), ${new Date().toISOString()}\n`);
  for (const { run: name, tick } of CASES) {
    const dir = `${ORACLE}${name}/state/`;
    const before = readDump(`${dir}tick-${tick}-ev-20.jsonl`);
    const after = readDump(`${dir}tick-${tick}-ev-21.jsonl`);
    const draws = C.parseDraws(readFileSync(`${ORACLE}${name}/draws.tsv`, 'utf8')).filter((x) => x.tick === tick && x.event === 21);
    const { toJ } = idMaps(before.meta);
    const rngOf = () => {
      const r = new C.OracleCaianiRng(draws, { agentId: toJ });
      r.tick = tick;
      return r;
    };
    const A = stateFromDump(before, RULES);
    const B = stateFromDump(before, RULES);
    const jv = INPUT_VALUES.get(B)!;
    const jf = INPUT_FIELDS.get(B)!;
    for (const c of Object.values(B.ledger.contracts)) {
      const v = jv.get(c.id);
      if (v !== undefined) c.amount = v;
      const ia = jf.get(`contrato:${c.id}:initialAmount`);
      if (ia !== undefined) c.initialAmount = (c.initialAmount as number) - ia;
    }
    const agentsB = new Map<number, Record<string, number>>();
    for (const a of [...B.households, ...B.consumptionFirms, ...B.capitalFirms, ...B.banks, B.centralBank]) agentsB.set(a.id, a as unknown as Record<string, number>);
    for (const [key, d] of jf) {
      const m = /^(\d+):([A-Za-z]+)$/.exec(key);
      if (!m) continue;
      const a = agentsB.get(Number(m[1]));
      if (a) a[m[2]!] = a[m[2]!]! - d;
    }
    const ra = run(A, rngOf(), false);
    const rb = run(B, rngOf(), true);
    appendFileSync(out, `\n=== ${name}, tick ${tick}, evento 21: ${ra.firms.length} quiebras con aporte de los dueños (A), ${rb.firms.length} (B)\n`);
    ra.firms.forEach((fa, n) => {
      const fb = rb.firms[n];
      const lam0 = (f: Firm) => f.l0.reduce((x, y) => x + y, 0);
      appendFileSync(out, `empresa ${toJ(fa.id)}: ${fa.loans.length} préstamos; D = ${fa.D} (A) / ${fb?.D} (B); W = ${fa.W} (A) / ${fb?.W} (B); Λ inicial = ${lam0(fa)} (A) / ${fb ? lam0(fb) : '—'} (B)\n`);
      for (const [label, f] of [['A', fa], ['B', fb]] as const) {
        if (!f) continue;
        const l = [...f.l0];
        let lam = lam0(f);
        const order: number[] = [];
        for (const e of f.entries) if (order.at(-1) !== e.h) order.push(e.h);
        const lastSet = new Set(order.slice(-LAST));
        for (const e of f.entries) {
          const i = f.loans.indexOf(e.loan);
          if (lastSet.has(e.h)) {
            appendFileSync(out, `  ${label} hogar ${toJ(e.h)} (nº ${order.indexOf(e.h) + 1} de ${order.length}) préstamo ${i}: lᵢ = ${l[i]}, Λ = ${lam}, w = ${e.w}, aporte = ${e.amount}\n`);
          }
          l[i]! -= e.amount;
          lam -= e.amount;
        }
        appendFileSync(out, `  ${label} al final: Λ = ${lam}, pérdidas ${l.join(' ')}\n`);
      }
    });
    // Hogares con el depósito negativo al cerrar el evento, en A (ledger), en B (lote) y en JMAB (volcado del evento 21).
    const jmabClose = householdDepositBalances(A, () => after);
    for (const h of A.households) {
      for (const id of contractIds(A.ledger, h.id, 'assets', 'deposit')) {
        const a = contractOf(A.ledger, id).amount;
        const b = rb.balance(id);
        const j = jmabClose(id)!;
        if (a < 0 || b < 0 || j < 0) appendFileSync(out, `hogar ${toJ(h.id)}, depósito ${id}: A ${a} µ, B ${b} µ, JMAB ${j} µ (A − JMAB ${a - j} µ, B − JMAB ${b - j} µ)\n`);
      }
    }
  }
}, 600_000);
