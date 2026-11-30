/**
 * Diagnóstico del control de las anotaciones (2026-11-25): el traspaso `deposits` del evento 19 del tick 222 de
 * `p5-neg-g20-s11` (γ2 = 0) se desvía 0,248 µ de su error de entrada verdadero. Solo lee; no cambia el motor.
 * Corre el evento 19 suelto desde el volcado del 18 (estado A del V3, reglas de γ2 = 0, sorteos del oráculo) con un
 * registrador de entradas y lista, por empresa, los pagos del lote en orden (de qué cuenta a cuál, monto, categoría) para
 * las empresas con algún traspaso `deposits` anotado, con los términos anotados de cada traspaso.
 * Correr desde packages/engine:
 *   npx vitest run -c ../../reference/tools/vitest.tools.config.ts ev19-partial-transfer-diag
 * Salida: reference/p0/runs/oracle/ev19-partial-transfer-diag.txt
 */
import { it } from 'vitest';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import * as C from '../../packages/engine/src/caiani';
import { contractOf } from '../../packages/engine/src/caiani/ledger';
import { INPUT_VALUES, idMaps, readDump, stateFromDump } from '../../packages/engine/test/support/jmab-dump';
import { RULES_G2_0 } from '../../packages/engine/test/support/v3-runs';

const ORACLE = fileURLToPath(new URL('../p0/runs/oracle/', import.meta.url));
const RUN = process.env.RUN ?? 'p5-neg-g20-s11';
const TICK = Number(process.env.TICK ?? 222);

it('traspasos del evento 19 con su anotación', () => {
  const dump = readDump(`${ORACLE}${RUN}/state/tick-${TICK}-ev-18.jsonl`);
  const { toJ } = idMaps(dump.meta);
  const s = stateFromDump(dump, { ...C.RULES, ...RULES_G2_0 });
  const jv = INPUT_VALUES.get(s)!;
  const draws = C.parseDraws(readFileSync(`${ORACLE}${RUN}/draws.tsv`, 'utf8')).filter((x) => x.tick === TICK && x.event === 19);
  const rng = new C.OracleCaianiRng(draws, { agentId: toJ });
  rng.tick = TICK;
  const proto = C.PaymentBatch.prototype as unknown as { settle: () => unknown; pending: C.PendingPayment[] };
  const settle = proto.settle;
  let pending: C.PendingPayment[] = [];
  proto.settle = function (this: typeof proto) {
    pending = this.pending;
    return settle.call(this);
  };
  const rec = new C.InputRecorder();
  try {
    C.withInputs(rec, () => C.capitalMarketSecondStepEvent(s, rng));
  } finally {
    proto.settle = settle;
  }
  const lines: string[] = [`${RUN}, tick ${TICK}, evento 19`];
  const holder = (c: number) => contractOf(s.ledger, c).holder;
  const firms = new Set(pending.filter((p) => p.category === 'deposits').map((p) => holder(p.from)));
  for (const f of firms) {
    lines.push(`\nempresa ${toJ(f)}:`);
    for (const p of pending) {
      if (holder(p.from) !== f && holder(p.to) !== f) continue;
      const d = (c: number) => `${c} (saldo inicial ${contractOf(s.ledger, c).amount} µ en el ledger, JMAB ${jv.get(c)} µ)`;
      lines.push(`  ${p.category} ${p.kind}: ${d(p.from)} → ${d(p.to)}: ${p.amount} µ`);
    }
    for (const a of rec.payments) {
      if (holder(a.from) !== f) continue;
      lines.push(`  anotado ${a.from} → ${a.to}: ${JSON.stringify(a.terms)}`);
    }
  }
  writeFileSync(`${ORACLE}ev19-partial-transfer-diag.txt`, lines.join('\n') + '\n');
}, 300_000);
