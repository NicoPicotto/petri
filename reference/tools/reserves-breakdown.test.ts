/**
 * Desglose de la diferencia de las reservas de los bancos en el V3 suelto (P3, 2026-11-14; pedido de Nico, sec. 27 de
 * docs/reglas-caiani.md). Solo lee: no toca el motor ni las reglas. Para cada evento suelto pedido y cada banco:
 *   dif = reservas del port al cerrar − reservas de JMAB (µ, contra el `double` de JMAB)
 *       = (1) redondeo del lote + (2) error de entrada descontado + (3) resto
 *   (1) = variación entera de las reservas en el lote − su variación en `double` (los pendientes del lote, leídos con
 *         `PaymentBatch.balance` antes de cerrar: se intercepta `settle` solo en este diagnóstico).
 *   (2) = lo que descuenta el V3 (`InputCarry`: δ del saldo inicial + traspasos enteros + montos calculados anotados).
 *   (3) = dif − (1) − (2): lo que no explican ni el redondeo ni el descuento.
 * Cota de (1) (escrita antes de medir): < 2 µ si las reservas del banco solo liquidan pagos de sus clientes; < 3 µ si
 * además pagan o cobran como cuenta en el lote (la cuenta es un grupo del "banco" BC, aparte de la familia del banco).
 * Además, para la escala de (3): pagos entre bancos que tocan las reservas del banco y tamaño del descuento (|(2) − δ₀|).
 * Correr desde packages/engine: npx vitest run -c ../../reference/tools/vitest.tools.config.ts reserves-breakdown
 * Variables: CASES="300:21,146:21" (por defecto, los cuatro casos, el testigo y la muestra de escala).
 */
import { it } from 'vitest';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import * as C from '../../packages/engine/src/caiani';
import { INPUT_VALUES, idMaps, readDump, stateFromDump } from '../../packages/engine/test/support/jmab-dump';
import { InputCarry } from '../../packages/engine/test/support/input-carry';

const ORACLE = fileURLToPath(new URL('../p0/runs/oracle/', import.meta.url));
const RUN: Record<number, string> = {
  1: 'p3-t1', 50: 'p3-t50', 81: 'p3-t81', 108: 'p3-t108', 128: 'p3-t128', 133: 'p3-t133', 146: 'p3-t146', 161: 'p3-t161',
  293: 'p3-s102-t293', 300: 'p3-s102-t300',
};
const EVENT: Record<number, (s: C.CaianiState, r: C.CaianiRng) => unknown> = {
  20: (s) => C.creditInterestsEvent(s),
  21: C.wagePaymentEvent,
  24: (s) => C.taxesEvent(s),
  25: (s) => C.dividendsEvent(s),
};
const DEFAULT = [
  '300:21', '146:21', '146:25', '108:20', '108:21',
  ...[1, 50, 81, 128, 133, 161, 293].flatMap((t) => [20, 21, 24, 25].map((e) => `${t}:${e}`)),
  '108:24', '108:25', '146:20', '146:24', '300:20', '300:24', '300:25',
];
const CASES = (process.env.CASES?.split(',') ?? DEFAULT).map((c) => c.split(':').map(Number) as [number, number]);

// Captura del lote antes de cerrarlo (solo en este diagnóstico).
let captured: { batch: C.PaymentBatch; balanceBefore: Map<number, number> } | null = null;
let watch: number[] = [];
const origSettle = C.PaymentBatch.prototype.settle;
C.PaymentBatch.prototype.settle = function (this: C.PaymentBatch) {
  captured = { batch: this, balanceBefore: new Map(watch.map((r) => [r, this.balance(r)])) };
  return origSettle.call(this);
};

it('desglose de las reservas de los bancos', () => {
  const rows: string[] = ['tick\tevento\tbanco\tcota1\tdif\t(1)\t(2)\t(3)\tdelta0\tdescuento\tpagosEntreBancos\tpagosLote'];
  for (const [tick, e] of CASES) {
    const dir = `${ORACLE}${RUN[tick]}/state/`;
    const before = readDump(`${dir}tick-${tick}-ev-${e - 1}.jsonl`);
    const after = readDump(`${dir}tick-${tick}-ev-${e}.jsonl`);
    const s = stateFromDump(before);
    const { toJ } = idMaps(before.meta);
    const draws = C.parseDraws(readFileSync(`${ORACLE}${RUN[tick]}/draws.tsv`, 'utf8')).filter((r) => r.tick === tick && r.event === e);
    const rng = new C.OracleCaianiRng(draws, { agentId: toJ });
    rng.tick = tick;
    const reserves = s.banks.map((b) => C.contractIds(s.ledger, b.id, 'assets', 'reserves')[0]!);
    const initial = reserves.map((r) => C.contractOf(s.ledger, r).amount);
    watch = reserves;
    captured = null;
    // Como en el V3: el `InputCarry` se arma antes de correr el evento (toma los saldos de entrada).
    const carry = new InputCarry(s);
    const inputs = new C.InputRecorder();
    const derived = new C.DerivedRecorder();
    C.withDerived(derived, () => C.withInputs(inputs, () => EVENT[e]!(s, rng)));
    carry.fromLog(s.ledger.flowLog).fromInputs(inputs);
    const jv = INPUT_VALUES.get(s)!;
    const cap = captured as { batch: C.PaymentBatch; balanceBefore: Map<number, number> } | null;
    s.banks.forEach((b, k) => {
      const r = reserves[k]!;
      const finalPort = C.contractOf(s.ledger, r).amount;
      const ja = after.agents.get(toJ(b.id))!;
      const jFinal = (ja['SimpleAbstractAgent.stockMatrix'] as { 'AbstractItem.value': number }[][][])[0]![6]![0]!['AbstractItem.value'] * 1e6;
      const diff = finalPort - jFinal;
      const pendingDouble = cap ? cap.balanceBefore.get(r)! - initial[k]! : 0;
      const rounding = finalPort - initial[k]! - pendingDouble;
      const discount = carry.carry(r);
      const delta0 = initial[k]! - jv.get(r)!;
      const rest = diff - rounding - discount;
      // Cota de (1): ¿las reservas del banco pagan o cobran como cuenta en el lote?
      let asAccount = false;
      let interBank = 0;
      for (const p of cap?.batch.pending ?? []) {
        if (p.from === r || p.to === r) asAccount = true;
        const fb = p.kind === 'bailoutRefund' ? C.contractOf(s.ledger, p.from).holder : C.contractOf(s.ledger, p.from).issuer;
        const tb = p.kind === 'account' || p.kind === 'bailoutRefund' ? C.contractOf(s.ledger, p.to).issuer : C.contractOf(s.ledger, p.to).holder;
        if (fb !== tb && (fb === b.id || tb === b.id)) interBank++;
      }
      const f = (x: number) => x.toFixed(3);
      rows.push(
        [tick, e, toJ(b.id), asAccount ? 3 : 2, f(diff), f(rounding), f(discount), f(rest), f(delta0), f(Math.abs(discount - delta0)), interBank, cap?.batch.pending.length ?? 0].join('\t'),
      );
    });
  }
  const out = fileURLToPath(new URL('../p0/runs/oracle/reserves-breakdown.tsv', import.meta.url));
  writeFileSync(out, rows.join('\n') + '\n');
  console.log(`${rows.length - 1} filas en ${out}`);
});
