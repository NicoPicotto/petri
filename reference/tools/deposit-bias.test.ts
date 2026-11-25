/**
 * Sesgo medio de los depósitos de los hogares en el encadenado (P3, 2026-11-13; docs/reglas-caiani.md, sec. 23).
 * Corre los eventos 0–23 desde el principio del tick (sorteos del oráculo) y después de cada uno compara el depósito
 * de cada hogar con el volcado de JMAB: media, desvío y máximo de (port − JMAB) en µ, y lo que cambió la media en el
 * evento. Distingue un sesgo de la simetría del tick 1 (montos idénticos que redondean igual) de uno de las reglas
 * de redondeo del port (que aparecería también en los ticks 50, 81 y 108).
 * Correr desde packages/engine: npx vitest run -c ../../reference/tools/vitest.tools.config.ts deposit-bias
 */
import { afterEach, it } from 'vitest';

// Cede una macrotarea entre tests (si no, vitest informa "Timeout calling onTaskUpdate"; ver caiani-events.test.ts).
afterEach(() => new Promise<void>((resolve) => setImmediate(resolve)));
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { readDump, stateFromDump, idMaps, itemValue } from '../../packages/engine/test/support/jmab-dump';
import * as C from '../../packages/engine/src/caiani';

const ORACLE = fileURLToPath(new URL('../p0/runs/oracle/', import.meta.url));
const EVENTS: ((s: C.CaianiState, r: C.CaianiRng) => unknown)[] = [
  (s) => C.computeExpectationsEvent(s), C.capitalPriceEvent, C.consumptionPriceEvent, C.capitalMarketFirstStepEvent,
  (s) => C.rdDecisionEvent(s), C.investmentDemandEvent, C.creditSupplyEvent, C.depositSupplyEvent,
  (s) => C.depositInterestEvent(s), (s) => C.creditDemandEvent(s), C.creditMarketEvent, C.laborSupplyEvent,
  C.laborDemandEvent, C.governmentLaborEvent, C.laborMarketEvent, (s) => C.productionEvent(s), (s) => C.rdOutcomeEvent(s),
  (s) => C.consumptionDemandEvent(s), C.consumptionMarketEvent, C.capitalMarketSecondStepEvent,
  (s) => C.creditInterestsEvent(s), C.wagePaymentEvent, (s) => C.bondInterestEvent(s), (s) => C.advanceInterestEvent(s),
];

for (const [run, tick] of [['p3-t1', 1], ['p3-t50', 50], ['p3-t81', 81], ['p3-t108', 108]] as const) {
  it(`sesgo de los depósitos de los hogares, ${run}`, () => {
    const dir = `${ORACLE}${run}/state/`;
    const d0 = readDump(`${dir}tick-${tick}.jsonl`);
    const s = stateFromDump(d0);
    const { toJ } = idMaps(d0.meta);
    const draws = C.parseDraws(readFileSync(`${ORACLE}${run}/draws.tsv`, 'utf8'));
    const stats = (d: ReturnType<typeof readDump>) => {
      let sum = 0, sq = 0, max = 0, n = 0;
      for (const h of s.households) {
        const id = C.contractIds(s.ledger, h.id, 'assets', 'deposit')[0];
        const items = (d.agents.get(toJ(h.id))!['SimpleAbstractAgent.stockMatrix'] as any[][][])[0]![1]!;
        if (id === undefined || items.length === 0) continue;
        const x = C.contractOf(s.ledger, id).amount - itemValue(items[0], 'deposit') * 1e6;
        sum += x; sq += x * x; max = Math.max(max, Math.abs(x)); n++;
      }
      const mean = sum / n;
      return { mean, sd: Math.sqrt(sq / n - mean * mean), max, n };
    };
    let prev = stats(d0).mean;
    const rows = [`inicio: media ${prev.toFixed(3)} µ`];
    EVENTS.forEach((f, e) => {
      const rng = new C.OracleCaianiRng(draws.filter((r) => r.tick === tick && r.event === e), { agentId: toJ });
      rng.tick = tick;
      f(s, rng);
      const st = stats(readDump(`${dir}tick-${tick}-ev-${e}.jsonl`));
      if (Math.abs(st.mean - prev) > 1e-3 || e === EVENTS.length - 1)
        rows.push(`evento ${e}: media ${st.mean.toFixed(3)} µ (cambio ${(st.mean - prev).toFixed(3)}), desvío ${st.sd.toFixed(3)}, máx ${st.max.toFixed(2)}, n ${st.n}`);
      prev = st.mean;
    });
    console.log(`${run}:\n  ${rows.join('\n  ')}`);
  }, 900_000);
}
