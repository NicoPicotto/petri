/**
 * Error de entrada de los operandos agregados de las decisiones (punto 3 de Nico, 2026-11-16): con el registrador
 * corrigiendo los operandos por su error de entrada anotado (`DecisionOptions.inputs`, evaluado con el `InputCarry` como en
 * el V3), cuánto vale |ε| en cada lugar. La fragilidad de esos lugares queda en 2 µ + |ε| en la práctica: este es el
 * informe de cuánto pasa de 2 µ. Corre cada evento suelto de los ticks del V3. Solo lee.
 * Salida: reference/p0/runs/oracle/aggregate-eps.tsv. Correr desde packages/engine:
 *   npx vitest run -c ../../reference/tools/vitest.tools.config.ts aggregate-eps
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { it } from 'vitest';
import * as C from '../../packages/engine/src/caiani';
import { InputCarry } from '../../packages/engine/test/support/input-carry';
import { dumpExists, idMaps, readDump, stateFromDump } from '../../packages/engine/test/support/jmab-dump';

const ORACLE = fileURLToPath(new URL('../p0/runs/oracle/', import.meta.url));
const DEFAULT =
  'p3-t1:1,p3-t50:50,p3-t81:81,p3-t108:108,p3-s102-t293:293,p3-t128:128,p3-t133:133,p3-s102-t300:300,p3-t146:146,p3-t161:161,p3-s102-t292:292,p3-s104-t103:103';
const RUNS = (process.env.RUNS ?? DEFAULT).split(',').map((x) => {
  const [run, tick] = x.split(':');
  return { run: run!, tick: Number(tick) };
});

type Ev = { e: number; run: (s: C.CaianiState, rng: C.CaianiRng) => unknown };
const EVENTS: Ev[] = [
  { e: 0, run: (s) => C.computeExpectationsEvent(s) },
  { e: 1, run: C.capitalPriceEvent },
  { e: 2, run: C.consumptionPriceEvent },
  { e: 3, run: C.capitalMarketFirstStepEvent },
  { e: 4, run: (s) => C.rdDecisionEvent(s) },
  { e: 5, run: C.investmentDemandEvent },
  { e: 6, run: C.creditSupplyEvent },
  { e: 7, run: C.depositSupplyEvent },
  { e: 8, run: (s) => C.depositInterestEvent(s) },
  { e: 9, run: (s) => C.creditDemandEvent(s) },
  { e: 10, run: C.creditMarketEvent },
  { e: 11, run: C.laborSupplyEvent },
  { e: 12, run: C.laborDemandEvent },
  { e: 13, run: C.governmentLaborEvent },
  { e: 14, run: C.laborMarketEvent },
  { e: 15, run: (s) => C.productionEvent(s) },
  { e: 16, run: (s) => C.rdOutcomeEvent(s) },
  { e: 17, run: (s) => C.consumptionDemandEvent(s) },
  { e: 18, run: C.consumptionMarketEvent },
  { e: 19, run: C.capitalMarketSecondStepEvent },
  { e: 20, run: (s) => C.creditInterestsEvent(s) },
  { e: 21, run: C.wagePaymentEvent },
  { e: 22, run: (s) => C.bondInterestEvent(s) },
  { e: 23, run: (s) => C.advanceInterestEvent(s) },
  { e: 24, run: (s) => C.taxesEvent(s) },
  { e: 25, run: (s) => C.dividendsEvent(s) },
  { e: 26, run: (s) => C.depositDemandEvent(s) },
  { e: 27, run: C.depositMarketEvent },
  { e: 28, run: C.bankBankruptcyEvent },
  { e: 29, run: (s) => C.bondSupplyEvent(s) },
  { e: 30, run: C.bondMarketFirstStepEvent },
  { e: 31, run: (s) => C.bondDemandEvent(s) },
  { e: 32, run: (s) => C.reservesDemandBondEvent(s) },
  { e: 33, run: C.reservesMarketBondEvent },
  { e: 34, run: (s) => C.cbBondsPurchasesEvent(s) },
  { e: 35, run: C.bondMarketSecondStepEvent },
  { e: 36, run: (s) => C.reservesDemandBaselEvent(s) },
  { e: 37, run: C.reservesMarketBaselEvent },
  { e: 74, run: (s) => C.populationHandlerEvent(s) },
];

it('error de entrada de los operandos agregados', () => {
  const rows: string[] = ['corrida\ttick\tevento\tlugar\tmáx |ε| (µ)'];
  const bySite = new Map<string, { eps: number; where: string }>();
  for (const { run, tick } of RUNS) {
    const dir = `${ORACLE}${run}/state/`;
    if (!dumpExists(`${dir}tick-${tick}.jsonl`)) continue;
    const draws = C.parseDraws(readFileSync(`${ORACLE}${run}/draws.tsv`, 'utf8')).filter((r) => r.tick === tick);
    let before = `${dir}tick-${tick}.jsonl`;
    for (const ev of EVENTS) {
      const after = `${dir}tick-${tick}-ev-${ev.e}.jsonl`;
      if (!dumpExists(after)) continue;
      const d = readDump(before);
      before = after;
      const { toJ } = idMaps(d.meta);
      const s = stateFromDump(d);
      const carry = new InputCarry(s);
      const rng = new C.OracleCaianiRng(draws.filter((r) => r.event === ev.e), { agentId: toJ });
      rng.tick = tick;
      const rec = new C.DecisionRecorder();
      rec.inputError = (t) => carry.inputError(t);
      try {
        C.withDecisions(rec, ev.e, () => ev.run(s, rng));
      } catch {
        // los errores del evento no importan acá
      }
      for (const [site, eps] of rec.aggregateError) {
        rows.push(`${run}\t${tick}\t${ev.e}\t${site}\t${eps.toFixed(3)}`);
        const k = bySite.get(site);
        if (!k || eps > k.eps) bySite.set(site, { eps, where: `${run}, evento ${ev.e}` });
      }
    }
  }
  rows.push('', 'Máximo por lugar:');
  for (const [site, k] of [...bySite].sort((x, y) => y[1].eps - x[1].eps)) rows.push(`${site}\t${k.eps.toFixed(3)} µ\t${k.where}`);
  writeFileSync(`${ORACLE}aggregate-eps.tsv`, rows.join('\n') + '\n');
}, 3_600_000);
