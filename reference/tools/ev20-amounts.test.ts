/**
 * Evento 20, pago por pago (P3, 2026-11-14; pedido de Nico, sec. 27 de docs/reglas-caiani.md). Solo lee. Para cada
 * pago del lote del evento 20 suelto: su tipo, si llega al lote ya entero y su error contra el monto de JMAB en
 * `double`, reconstruido desde el volcado:
 * - interés: tasa × saldo de JMAB;
 * - capital (`repay`) de una empresa que no quiebra: monto inicial de JMAB / plazo (FIXED_CAPITAL, también la última);
 * - parte de la liquidez de una empresa que quiebra: liquidez de JMAB × saldo de JMAB del préstamo / deuda de JMAB;
 * - traspaso entre cuentas (segundo depósito, efectivo): saldo de JMAB de la cuenta que paga.
 * Agrega por banco el efecto en las reservas (el que paga desde otro banco resta, el prestamista suma) y lo compara con
 * la diferencia de flujos que muestra el desglose (`reserves-breakdown.tsv`): (3) + (2) − δ₀ = variación en `double`
 * del port − variación de JMAB. Los aportes de los dueños ya están anotados (no se reconstruyen).
 * Correr desde packages/engine: npx vitest run -c ../../reference/tools/vitest.tools.config.ts ev20-amounts
 */
import { it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import * as C from '../../packages/engine/src/caiani';
import { idMaps, INPUT_VALUES, readDump, stateFromDump } from '../../packages/engine/test/support/jmab-dump';

const ORACLE = fileURLToPath(new URL('../p0/runs/oracle/', import.meta.url));
const RUN: Record<number, string> = {
  50: 'p3-t50', 81: 'p3-t81', 108: 'p3-t108', 128: 'p3-t128', 133: 'p3-t133', 146: 'p3-t146', 161: 'p3-t161',
  293: 'p3-s102-t293', 300: 'p3-s102-t300',
};
type J = Record<string, unknown>;

let pending: C.PendingPayment[] = [];
const origSettle = C.PaymentBatch.prototype.settle;
C.PaymentBatch.prototype.settle = function (this: C.PaymentBatch) {
  pending = [...this.pending];
  return origSettle.call(this);
};

it('evento 20, pago por pago', () => {
  const breakdown = readFileSync(fileURLToPath(new URL('../p0/runs/oracle/reserves-breakdown.tsv', import.meta.url)), 'utf8')
    .trim()
    .split('\n')
    .slice(1)
    .map((l) => l.split('\t'));
  for (const tick of Object.keys(RUN).map(Number)) {
    const dir = `${ORACLE}${RUN[tick]}/state/`;
    const d = readDump(`${dir}tick-${tick}-ev-19.jsonl`);
    const s = stateFromDump(d);
    const { toJ } = idMaps(d.meta);
    const L = s.ledger;
    const jv = INPUT_VALUES.get(s)!; // saldo de JMAB (µ, double) de cada contrato
    // Monto inicial de JMAB de cada préstamo: misma posición en la lista de activos del banco.
    const initialJ = new Map<number, number>();
    for (const b of s.banks) {
      const items = ((d.agents.get(toJ(b.id))!['SimpleAbstractAgent.stockMatrix'] as J[][][])[0]![4]!) as J[];
      C.contractIds(L, b.id, 'assets', 'loan').forEach((id, k) => initialJ.set(id, (items[k]!['initialAmount'] as number) * 1e6));
    }
    const before = new Map(Object.values(L.contracts).map((c) => [c.id, { ...c }]));
    const defaultedBefore = new Set([...s.consumptionFirms, ...s.capitalFirms].filter((f) => f.defaulted).map((f) => f.id));
    pending = [];
    C.creditInterestsEvent(s);
    const bankrupt = new Set([...s.consumptionFirms, ...s.capitalFirms].filter((f) => f.defaulted && !defaultedBefore.has(f.id)).map((f) => f.id));
    // Liquidez y deuda de JMAB de cada empresa que quiebra.
    const liqJ = new Map<number, number>();
    const debtJ = new Map<number, number>();
    for (const f of bankrupt) {
      let liq = 0;
      for (const id of [...C.contractIds(L, f, 'assets', 'deposit'), ...C.contractIds(L, f, 'assets', 'cash')]) liq += jv.get(id) ?? 0;
      for (const c of before.values()) if (c.holder === f && (c.kind === 'deposit' || c.kind === 'cash') && !C.contractIds(L, f, 'assets', c.kind).includes(c.id)) liq += jv.get(c.id) ?? 0;
      let debt = 0;
      for (const c of before.values()) if (c.kind === 'loan' && c.issuer === f) debt += jv.get(c.id)!;
      liqJ.set(f, liq);
      debtJ.set(f, debt);
    }
    const byKind = new Map<string, { n: number; integer: number; maxErr: number }>();
    const perBank = new Map<number, { all: number; integer: number; double: number }>();
    for (const p of pending) {
      if (p.kind === 'bailout' || p.kind === 'bailoutExcess' || p.kind === 'bailoutRefund') continue;
      const from = before.get(p.from)!;
      const to = before.get(p.to)!;
      let xJ: number;
      let kind: string;
      if (p.kind === 'interest') {
        xJ = to.rate * jv.get(p.to)!;
        kind = 'interés';
      } else if (p.kind === 'repay' && bankrupt.has(to.issuer)) {
        xJ = (liqJ.get(to.issuer)! * jv.get(p.to)!) / debtJ.get(to.issuer)!;
        kind = 'parte de la liquidez (quiebra)';
      } else if (p.kind === 'repay') {
        xJ = initialJ.get(p.to)! / to.length!;
        kind = to.age === to.length ? 'capital, última cuota' : 'capital';
      } else {
        xJ = jv.get(p.from)!;
        kind = 'traspaso entre cuentas';
      }
      const err = p.amount - xJ;
      const isInt = Number.isInteger(p.amount);
      const k = byKind.get(kind) ?? { n: 0, integer: 0, maxErr: 0 };
      k.n++;
      if (isInt) k.integer++;
      k.maxErr = Math.max(k.maxErr, Math.abs(err));
      byKind.set(kind, k);
      const payerBank = from.issuer;
      const payeeBank = p.kind === 'account' ? to.issuer : to.holder;
      if (payerBank === payeeBank) continue;
      for (const [b, sign] of [
        [payerBank, -1],
        [payeeBank, 1],
      ] as const) {
        const e = perBank.get(b) ?? { all: 0, integer: 0, double: 0 };
        e.all += sign * err;
        if (isInt) e.integer += sign * err;
        else e.double += sign * err;
        perBank.set(b, e);
      }
    }
    console.log(`tick ${tick}: ${pending.length} pagos; quiebras ${[...bankrupt].map(toJ).join(', ') || '—'}`);
    for (const [k, v] of byKind) console.log(`  ${k}: ${v.n} pagos, ${v.integer} enteros, máx |error| ${v.maxErr.toFixed(3)} µ`);
    console.log('  banco  flujos medidos  reconstruidos  (enteros, double)  resto');
    for (const b of s.banks) {
      const row = breakdown.find((r) => Number(r[0]) === tick && r[1] === '20' && Number(r[2]) === toJ(b.id));
      if (!row) continue;
      const measured = Number(row[7]) + Number(row[6]) - Number(row[8]);
      const e = perBank.get(b.id) ?? { all: 0, integer: 0, double: 0 };
      console.log(`  ${toJ(b.id)}   ${measured >= 0 ? '+' : ''}${measured.toFixed(3)}        ${e.all >= 0 ? '+' : ''}${e.all.toFixed(3)}   (${e.integer.toFixed(3)}, ${e.double.toFixed(3)})   ${(measured - e.all).toFixed(3)}`);
    }
  }
});
