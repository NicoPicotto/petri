/**
 * Diagnóstico del encadenado del evento 24 en el tick 1 (P3, 2026-11-13; docs/reglas-caiani.md, sec. 23): corre los
 * eventos 0–23 desde el principio del tick (sorteos del oráculo) y, antes del 24, compara el patrimonio de cada banco
 * (suma de sus contratos, port) con el de JMAB, y la suma de las diferencias de sus contratos por tipo.
 * Correr desde packages/engine: npx vitest run -c ../../reference/tools/vitest.tools.config.ts ev24-chain-bank
 */
import { it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { readDump, stateFromDump, idMaps, itemValue, SM_KIND } from '../../packages/engine/test/support/jmab-dump';
import * as C from '../../packages/engine/src/caiani';

const ORACLE = fileURLToPath(new URL('../p0/runs/oracle/', import.meta.url));
const RUN: [string, number] = [process.env.RUN ?? 'p3-t1', Number(process.env.TICK ?? 1)];

it('patrimonio de los bancos en el encadenado, antes del evento 24', () => {
  const [run, tick] = RUN;
  const dir = `${ORACLE}${run}/state/`;
  const d0 = readDump(`${dir}tick-${tick}.jsonl`);
  const d23 = readDump(`${dir}tick-${tick}-ev-23.jsonl`);
  const s = stateFromDump(d0);
  const { toJ } = idMaps(d0.meta);
  const draws = C.parseDraws(readFileSync(`${ORACLE}${run}/draws.tsv`, 'utf8'));
  const ev: ((s: C.CaianiState, r: C.CaianiRng) => unknown)[] = [
    (s) => C.computeExpectationsEvent(s), C.capitalPriceEvent, C.consumptionPriceEvent, C.capitalMarketFirstStepEvent,
    (s) => C.rdDecisionEvent(s), C.investmentDemandEvent, C.creditSupplyEvent, C.depositSupplyEvent,
    (s) => C.depositInterestEvent(s), (s) => C.creditDemandEvent(s), C.creditMarketEvent, C.laborSupplyEvent,
    C.laborDemandEvent, C.governmentLaborEvent, C.laborMarketEvent, (s) => C.productionEvent(s), (s) => C.rdOutcomeEvent(s),
    (s) => C.consumptionDemandEvent(s), C.consumptionMarketEvent, C.capitalMarketSecondStepEvent,
    (s) => C.creditInterestsEvent(s), C.wagePaymentEvent, (s) => C.bondInterestEvent(s), (s) => C.advanceInterestEvent(s),
  ];
  ev.forEach((f, e) => {
    const rng = new C.OracleCaianiRng(draws.filter((r) => r.tick === tick && r.event === e), { agentId: toJ });
    rng.tick = tick;
    f(s, rng);
  });
  for (const b of s.banks) {
    const j = d23.agents.get(toJ(b.id))!;
    const sm = j['SimpleAbstractAgent.stockMatrix'] as any[][][];
    const byKind: Record<string, number> = {};
    for (const [side, name, sign] of [[0, 'assets', 1], [1, 'liabilities', -1]] as const) {
      for (const k of [0, 1, 4, 5, 6, 7]) {
        const kind = SM_KIND[k]!;
        const ids = C.contractIds(s.ledger, b.id, name, kind);
        const items = sm[side]![k]!;
        let diff = 0;
        ids.forEach((id, n) => (diff += C.contractOf(s.ledger, id).amount - itemValue(items[n], kind) * 1e6));
        if (ids.length) byKind[`${name} ${kind} (${ids.length})`] = sign * diff;
      }
    }
    const tot = Object.values(byKind).reduce((a, x) => a + x, 0);
    console.log(`banco ${toJ(b.id)}: patrimonio port − JMAB = ${tot.toFixed(1)} µ`, JSON.stringify(Object.fromEntries(Object.entries(byKind).map(([k, v]) => [k, Number(v.toFixed(1))]))));
  }
}, 600_000);
