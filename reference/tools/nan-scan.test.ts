/**
 * Escaneo de NaN en el estado del port (pedido de Nico, 2026-11-16, regla R4 de docs/inventario-decisiones.md, sec. H): corre
 * cada evento suelto desde el volcado de JMAB y, después, busca NaN en los campos de los agentes (hogares, empresas, bancos,
 * gobierno, BC; con rezagos, expectativas y bienes). Informa por evento y campo cuántos agentes quedan con NaN y si el
 * volcado de JMAB de después del evento también lo tiene en ese agente (`stateFromDump` del volcado, mismo recorrido). Solo lee.
 * Salida: reference/p0/runs/oracle/nan-scan.tsv. Correr desde packages/engine:
 *   npx vitest run -c ../../reference/tools/vitest.tools.config.ts nan-scan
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

/** Campos con NaN de un agente: rutas sin índices numéricos (lags.5, consumptionGoods[].price…). */
function nanPaths(x: unknown, path: string, out: Set<string>, depth = 0): void {
  if (depth > 6 || x === null || x === undefined) return;
  if (typeof x === 'number') {
    if (Number.isNaN(x)) out.add(path);
    return;
  }
  if (typeof x !== 'object') return;
  if (Array.isArray(x)) {
    for (const v of x) nanPaths(v, path + '[]', out, depth + 1);
    return;
  }
  if (x instanceof Map) {
    for (const [k, v] of x) nanPaths(v, `${path}.${String(k)}`, out, depth + 1);
    return;
  }
  for (const [k, v] of Object.entries(x as Record<string, unknown>)) nanPaths(v, path ? `${path}.${k}` : k, out, depth + 1);
}

function agentsOf(s: C.CaianiState): [string, { id: number }[]][] {
  return [
    ['hogar', s.households],
    ['consumo', s.consumptionFirms],
    ['capital', s.capitalFirms],
    ['banco', s.banks],
    ['gobierno', [s.government]],
    ['BC', [s.centralBank]],
  ] as [string, { id: number }[]][];
}

function scan(s: C.CaianiState): Map<string, Set<number>> {
  const res = new Map<string, Set<number>>();
  for (const [kind, list] of agentsOf(s)) {
    for (const a of list) {
      const paths = new Set<string>();
      nanPaths(a, '', paths);
      for (const p of paths) {
        const key = `${kind}\t${p}`;
        let set = res.get(key);
        if (!set) res.set(key, (set = new Set()));
        set.add(a.id);
      }
    }
  }
  return res;
}

it('NaN en el estado del port, evento por evento', () => {
  const rows: string[] = ['corrida\ttick\tevento\ttipo\tcampo\tagentes con NaN (port)\tde esos, con NaN en JMAB\tejemplo'];
  const notes: string[] = [];
  for (const { run, tick } of RUNS) {
    const dir = `${ORACLE}${run}/state/`;
    if (!dumpExists(`${dir}tick-${tick}.jsonl`)) continue;
    const draws = C.parseDraws(readFileSync(`${ORACLE}${run}/draws.tsv`, 'utf8')).filter((r) => r.tick === tick);
    let before = `${dir}tick-${tick}.jsonl`;
    for (const ev of EVENTS) {
      if (!Number.isInteger(ev.e)) continue;
      const after = `${dir}tick-${tick}-ev-${ev.e}.jsonl`;
      if (!dumpExists(after)) continue;
      const d = readDump(before);
      before = after;
      const { toJ } = idMaps(d.meta);
      const s = stateFromDump(d);
      const rng = new C.OracleCaianiRng(draws.filter((r) => r.event === ev.e), { agentId: toJ });
      rng.tick = tick;
      try {
        ev.run(s, rng);
      } catch (err) {
        notes.push(`${run} evento ${ev.e}: ${(err as Error).message.slice(0, 120)}`);
        continue;
      }
      const port = scan(s);
      if (port.size === 0) continue;
      const jmab = scan(stateFromDump(readDump(after)));
      for (const [key, ids] of port) {
        const j = jmab.get(key) ?? new Set<number>();
        const both = [...ids].filter((id) => j.has(id)).length;
        rows.push(`${run}\t${tick}\t${ev.e}\t${key}\t${ids.size}\t${both}\t${toJ([...ids][0]!)}`);
      }
    }
  }
  writeFileSync(`${ORACLE}nan-scan.tsv`, rows.join('\n') + '\n');
  if (notes.length) writeFileSync(`${ORACLE}nan-scan-notes.txt`, notes.join('\n') + '\n');
}, 3_600_000);
