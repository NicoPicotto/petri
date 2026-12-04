/**
 * Control de regresión del estado del port (P3, 2026-11-14; pedido de Nico: en los ticks sin quiebras el resultado tiene
 * que quedar bit a bit igual). Para cada tick pedido corre los eventos 0–28 sueltos (desde el volcado anterior) y
 * encadenados (desde el principio del tick), con los sorteos del oráculo, y guarda un hash SHA-256 del estado del port
 * después de cada uno: contratos (saldos, tasas, edades, listas), registro de flujos, agentes (todos sus campos) y
 * poblaciones y mercados. Solo lee; no toca el motor.
 * Correr desde packages/engine: TAG=antes npx vitest run -c ../../reference/tools/vitest.tools.config.ts state-hash
 * (TICKS=1,50 por defecto). Salida: reference/p0/runs/oracle/state-hash-<TAG>.tsv; comparar dos con `diff`.
 */
import { it } from 'vitest';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import * as C from '../../packages/engine/src/caiani';
import { idMaps, readDump, stateFromDump } from '../../packages/engine/test/support/jmab-dump';

const ORACLE = fileURLToPath(new URL('../p0/runs/oracle/', import.meta.url));
const RUN: Record<number, string> = { 1: 'p3-t1', 50: 'p3-t50', 81: 'p3-t81', 108: 'p3-t108', 128: 'p3-t128', 161: 'p3-t161' };
const TICKS = (process.env.TICKS ?? '1,50').split(',').map(Number);
const TAG = process.env.TAG ?? 'sin-etiqueta';
const EVENTS: ((s: C.CaianiState, r: C.CaianiRng) => unknown)[] = [
  (s) => C.computeExpectationsEvent(s), C.capitalPriceEvent, C.consumptionPriceEvent, C.capitalMarketFirstStepEvent,
  (s) => C.rdDecisionEvent(s), C.investmentDemandEvent, C.creditSupplyEvent, C.depositSupplyEvent,
  (s) => C.depositInterestEvent(s), (s) => C.creditDemandEvent(s), C.creditMarketEvent, C.laborSupplyEvent,
  C.laborDemandEvent, C.governmentLaborEvent, C.laborMarketEvent, (s) => C.productionEvent(s), (s) => C.rdOutcomeEvent(s),
  (s) => C.consumptionDemandEvent(s), C.consumptionMarketEvent, C.capitalMarketSecondStepEvent, (s) => C.creditInterestsEvent(s),
  C.wagePaymentEvent, (s) => C.bondInterestEvent(s), (s) => C.advanceInterestEvent(s), (s) => C.taxesEvent(s),
  (s) => C.dividendsEvent(s), (s) => C.depositDemandEvent(s), C.depositMarketEvent, C.bankBankruptcyEvent,
];

/** Hash del estado: JSON con las claves en orden (los `Map` como listas de pares). */
function hashState(s: C.CaianiState): string {
  const seen = new WeakSet<object>();
  const norm = (v: unknown): unknown => {
    // Registro de flujos en columnas (`FlowLog`, P6 6b): como su arreglo de objetos.
    if (typeof (v as { toArray?: unknown } | null)?.toArray === 'function' && typeof (v as { writeHashText?: unknown }).writeHashText === 'function') return norm((v as { toArray: () => unknown[] }).toArray());
    if (v instanceof Map) return [...v.entries()].map(([k, x]) => [k, norm(x)]);
    if (v instanceof Set) return [...v.values()].map(norm);
    if (Array.isArray(v)) return v.map(norm);
    if (v && typeof v === 'object') {
      if (seen.has(v)) return '<ciclo>';
      seen.add(v);
      const o: Record<string, unknown> = {};
      for (const k of Object.keys(v).sort()) o[k] = norm((v as Record<string, unknown>)[k]);
      seen.delete(v);
      return o;
    }
    if (typeof v === 'number' && !Number.isFinite(v)) return String(v);
    return v;
  };
  return createHash('sha256').update(JSON.stringify(norm(s))).digest('hex').slice(0, 16);
}

it('hash del estado del port por evento', () => {
  const rows: string[] = ['tick\tmodo\tevento\thash'];
  for (const tick of TICKS) {
    const dir = `${ORACLE}${RUN[tick]}/state/`;
    const draws = C.parseDraws(readFileSync(`${ORACLE}${RUN[tick]}/draws.tsv`, 'utf8'));
    const start = readDump(`${dir}tick-${tick}.jsonl`);
    const { toJ } = idMaps(start.meta);
    const rngOf = (e: number) => {
      const r = new C.OracleCaianiRng(draws.filter((x) => x.tick === tick && x.event === e), { agentId: toJ });
      r.tick = tick;
      return r;
    };
    EVENTS.forEach((ev, e) => {
      const s = stateFromDump(e === 0 ? start : readDump(`${dir}tick-${tick}-ev-${e - 1}.jsonl`));
      ev(s, rngOf(e));
      rows.push(`${tick}\tsuelto\t${e}\t${hashState(s)}`);
    });
    const s = stateFromDump(start);
    EVENTS.forEach((ev, e) => {
      ev(s, rngOf(e));
      rows.push(`${tick}\tencadenado\t${e}\t${hashState(s)}`);
    });
  }
  const out = fileURLToPath(new URL(`../p0/runs/oracle/state-hash-${TAG}.tsv`, import.meta.url));
  writeFileSync(out, rows.join('\n') + '\n');
  console.log(`${rows.length - 1} hashes en ${out}`);
});
