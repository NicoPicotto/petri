/**
 * Distancias NaN en las decisiones del port (pedido de Nico, 2026-11-16: decisionDistance tiene que tirar error si alguna vez
 * calcula una distancia NaN). Antes de cambiarlo, mide dónde pasa hoy: corre cada evento suelto de los ticks del V3 con un
 * registrador que anota las decisiones con distancia NaN (lugar, evento, operandos). Solo lee.
 * Salida: reference/p0/runs/oracle/nan-distance.tsv. Correr desde packages/engine:
 *   npx vitest run -c ../../reference/tools/vitest.tools.config.ts nan-distance
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { it } from 'vitest';
import * as C from '../../packages/engine/src/caiani';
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

class NanRecorder extends C.DecisionRecorder {
  readonly hits: string[] = [];
  override record(site: string, outcome: number, a: number, b: number, distance: number, tolerance: C.Tolerance, agent?: number): void {
    super.record(site, outcome, a, b, distance, tolerance, agent);
    if (Number.isNaN(distance)) this.hits.push(`${site}\t${a}\t${b}\t${outcome}\t${agent ?? ''}`);
  }
}

it('distancias NaN en las decisiones', () => {
  const rows: string[] = ['corrida\ttick\tevento\tlugar\ta\tb\tresultado\tagente'];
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
      const rng = new C.OracleCaianiRng(draws.filter((r) => r.event === ev.e), { agentId: toJ });
      rng.tick = tick;
      const rec = new NanRecorder();
      try {
        C.withDecisions(rec, ev.e, () => ev.run(s, rng));
      } catch {
        // los errores del evento no importan acá
      }
      for (const h of rec.hits) rows.push(`${run}\t${tick}\t${ev.e}\t${h}`);
    }
  }
  writeFileSync(`${ORACLE}nan-distance.tsv`, rows.join('\n') + '\n');
}, 3_600_000);
