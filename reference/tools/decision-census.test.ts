/**
 * Censo de decisiones del port (pedido de Nico, 2026-11-16; docs/inventario-decisiones.md): corre cada evento suelto desde el
 * volcado de JMAB con un DecisionRecorder (sin forzar nada) y anota, por evento, qué lugares de decisions.ts registran y
 * cuántas comparaciones. Sirve para el inventario Java ↔ port (en qué eventos corre cada lugar, medido) y para estimar el
 * tamaño de decisions.tsv. Solo lee. Salida: reference/p0/runs/oracle/decision-census.tsv.
 * Correr desde packages/engine: npx vitest run -c ../../reference/tools/vitest.tools.config.ts decision-census
 * RUNS=p3-t50:50,p3-t133:133 para elegir corridas.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { it } from 'vitest';
import * as C from '../../packages/engine/src/caiani';
import { dumpExists, idMaps, readDump, stateFromDump } from '../../packages/engine/test/support/jmab-dump';

const ORACLE = fileURLToPath(new URL('../p0/runs/oracle/', import.meta.url));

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
  ...C.UPDATE_EXPECTATIONS_BLOCKS.map((run, k) => ({ e: 75 + (k + 1) / 10, run: (s: C.CaianiState) => run(s) })),
];

const DEFAULT = 'p3-t1:1,p3-t50:50,p3-t81:81,p3-t133:133,p3-s102-t292:292,p3-s102-t300:300';
const RUNS = (process.env.RUNS ?? DEFAULT).split(',').map((x) => {
  const [run, tick] = x.split(':');
  return { run: run!, tick: Number(tick) };
});

it('censo de decisiones', () => {
  const rows: string[] = ['corrida\ttick\tevento\tlugar\tclase\tcomparaciones\tfrágiles'];
  const perTick: string[] = [];
  for (const { run, tick } of RUNS) {
    const dir = `${ORACLE}${run}/state/`;
    if (!dumpExists(`${dir}tick-${tick}.jsonl`)) {
      perTick.push(`${run}: sin volcados`);
      continue;
    }
    const draws = C.parseDraws(readFileSync(`${ORACLE}${run}/draws.tsv`, 'utf8')).filter((r) => r.tick === tick);
    let total = 0;
    let prevName = `${dir}tick-${tick}.jsonl`;
    const errors: string[] = [];
    for (const ev of EVENTS) {
      const after = Number.isInteger(ev.e) ? `${dir}tick-${tick}-ev-${ev.e}.jsonl` : undefined;
      const before = prevName;
      // Bloques del 75: el volcado de antes de cada bloque (los de adentro del 75) no se reconstruye acá; se corren los
      // bloques encadenados desde el volcado del 74 (solo importa qué lugares registran).
      if (after && !dumpExists(after)) {
        errors.push(`evento ${ev.e}: sin volcado`);
        continue;
      }
      if (after) prevName = after;
      if (!Number.isInteger(ev.e)) continue;
      const d = readDump(before);
      const { toJ } = idMaps(d.meta);
      const s = stateFromDump(d);
      const rng = new C.OracleCaianiRng(draws.filter((r) => r.event === ev.e), { agentId: toJ });
      rng.tick = tick;
      const rec = new C.DecisionRecorder();
      try {
        C.withDecisions(rec, ev.e, () => ev.run(s, rng));
      } catch (err) {
        errors.push(`evento ${ev.e}: ${(err as Error).message.slice(0, 160)}`);
      }
      for (const [site, x] of Object.entries(rec.log[ev.e] ?? {})) {
        rows.push(`${run}\t${tick}\t${ev.e}\t${site}\t${x.tolerance}\t${x.comparisons}\t${x.fragile}`);
        total += x.comparisons;
      }
    }
    // El 75 entero, desde el volcado del 74 (los bloques en orden).
    const d74 = `${dir}tick-${tick}-ev-74.jsonl`;
    if (dumpExists(d74)) {
      const d = readDump(d74);
      const s = stateFromDump(d);
      const rec = new C.DecisionRecorder();
      try {
        C.withDecisions(rec, 75, () => {
          for (const ev of EVENTS) if (!Number.isInteger(ev.e)) ev.run(s, undefined as unknown as C.CaianiRng);
        });
      } catch (err) {
        errors.push(`evento 75: ${(err as Error).message.slice(0, 160)}`);
      }
      for (const [site, x] of Object.entries(rec.log[75] ?? {})) {
        rows.push(`${run}\t${tick}\t75\t${site}\t${x.tolerance}\t${x.comparisons}\t${x.fragile}`);
        total += x.comparisons;
      }
    }
    perTick.push(`${run} (tick ${tick}): ${total} decisiones${errors.length ? `; ${errors.join('; ')}` : ''}`);
  }
  writeFileSync(`${ORACLE}decision-census.tsv`, rows.join('\n') + '\n');
  console.log(perTick.join('\n'));
}, 3_600_000);
