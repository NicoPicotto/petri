/**
 * Paso 6b de P6 (pedido de Nico, 2026-12-02): memoria VIVA de una cápsula del port en Node (V8, el motor de Chrome), con
 * recolección forzada (`--expose-gc`), separada por tipo de objeto. Desde el estado precalentado (semilla 1, tick 200), A:
 * 1. estado cargado (sin flowLog): heap vivo después de recolectar, menos el de antes de cargar;
 * 2. tick 201 sin forzar recolección: heap usado después de cada evento (incluye basura; es lo que mide Chrome);
 * 3. tick 202 con recolección forzada después de cada evento: heap vivo por evento (pico y en qué evento);
 * 4. al final del tick 202 (con el flowLog del tick), reparto por tipo: se saca cada parte del estado, se recolecta y la
 *    caída del heap es lo que esa parte retiene (no hay objetos compartidos entre partes: lo controla serializeCaianiState).
 *    flowLog (con el arreglo de objetos de antes: arreglos `contracts` y `deltas`, y los registros; con las columnas de
 *    `FlowLog`, desde el 2026-12-03: las columnas, con su capacidad), ledger (contratos, cuentas de los agentes, resto),
 *    agentes (hogares: rezagos, expectativas, bienes, resto; empresas de consumo; de capital; bancos; gobierno y BC) y otros
 *    (lo que queda del estado: parámetros, mercados, poblaciones, rezagos agregados).
 * **Memoria viva = heap de V8 + `arrayBuffers`** (corrección del 2026-12-03: el contenido de los arreglos tipados, como las
 * columnas de `FlowLog`, vive fuera del heap y `heapUsed` no lo cuenta); se informan también por separado.
 * ENGINE=<carpeta src> mide otro motor (el "antes": el de HEAD extraído con `git archive`).
 * Todo en MiB (2²⁰ bytes) salvo donde dice otra cosa. Salida: reference/p0/runs/p6/memory-node-<TAG>.txt (TAG, por
 * defecto `despues`; la medición con el arreglo de objetos es memory-node-antes.txt).
 * Correr desde packages/engine:
 *   node --expose-gc node_modules/vitest/vitest.mjs run -c ../../reference/tools/vitest.tools.config.ts p6-memory
 */
import { expect, it } from 'vitest';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { pathToFileURL } from 'node:url';

// ENGINE=<carpeta src de otro motor> mide ese motor (p. ej. el de HEAD extraído con `git archive`, para el "antes").
const ENGINE = process.env.ENGINE ?? fileURLToPath(new URL('../../packages/engine/src/', import.meta.url));
const C: typeof import('../../packages/engine/src/caiani') = await import(pathToFileURL(`${ENGINE}/caiani/index.ts`).href);
const { Rng }: typeof import('../../packages/engine/src/rng') = await import(pathToFileURL(`${ENGINE}/rng.ts`).href);
type C = typeof C;
declare namespace C {
  type FlowRecord = import('../../packages/engine/src/caiani').FlowRecord;
  type CaianiWarmFile = import('../../packages/engine/src/caiani').CaianiWarmFile;
  type LedgerStats = import('../../packages/engine/src/caiani').LedgerStats;
  type GovernmentState = import('../../packages/engine/src/caiani').GovernmentState;
  type CentralBankState = import('../../packages/engine/src/caiani').CentralBankState;
}

const FILE = fileURLToPath(new URL('../../packages/app/public/warm/caiani-s1-t200.json.gz', import.meta.url));
const OUT = fileURLToPath(new URL(`../p0/runs/p6/memory-node-${process.env.TAG ?? 'despues'}.txt`, import.meta.url));
const gc = (globalThis as { gc?: () => void }).gc;
const MiB = 2 ** 20;
const yieldMacrotask = () => new Promise<void>((resolve) => setImmediate(resolve));

it('P6 paso 6b: memoria viva de una cápsula (Node)', async () => {
  if (!gc) throw new Error('falta --expose-gc (ver el encabezado)');
  const lines: string[] = [];
  const say = (x: string) => {
    lines.push(x);
    writeFileSync(OUT, lines.join('\n') + '\n');
  };
  const live = () => {
    gc();
    gc();
    const m = process.memoryUsage();
    return m.heapUsed + m.arrayBuffers;
  };
  const parts2 = () => {
    const m = process.memoryUsage();
    return `heap ${(m.heapUsed / MiB).toFixed(1)} MiB + arrayBuffers ${(m.arrayBuffers / MiB).toFixed(1)} MiB`;
  };
  const mib = (b: number) => (b / MiB).toFixed(1);
  say(`semilla 1, desde el tick 200 (estado precalentado), cápsula A, ${new Date().toISOString()}; Node ${process.version}; motor ${ENGINE}`);
  say('memoria viva = heap de V8 + arrayBuffers (MiB), con recolección forzada');

  const base = live();
  let text: string | null = gunzipSync(readFileSync(FILE)).toString('utf8');
  const { state: s, rng: rs } = C.loadCaianiWarm(JSON.parse(text) as C.CaianiWarmFile);
  text = null;
  const rng = new C.PrngCaianiRng(new Rng(rs));
  const loaded = live() - base;
  say(`1. estado cargado (tick 200, sin flowLog), vivo: ${mib(loaded)} MiB`);
  await yieldMacrotask();

  // 2. Tick 201 sin forzar recolección.
  const ids = C.CAIANI_TICK_EVENTS.map((e) => e.id);
  live();
  const used201: number[] = [];
  C.advanceCaiani(s, rng, [], {
    afterEvent: () => {
      const m = process.memoryUsage();
      used201.push(m.heapUsed + m.arrayBuffers - base);
    },
  });
  const maxUsed = Math.max(...used201);
  say(`2. tick 201 sin forzar recolección: heap usado (con basura) máximo ${mib(maxUsed)} MiB, después del evento ${ids[used201.indexOf(maxUsed)]}`);
  await yieldMacrotask();

  // 3. Tick 202 con recolección forzada después de cada evento.
  const live202: number[] = [];
  C.advanceCaiani(s, rng, [], { afterEvent: () => live202.push(live() - base) });
  const maxLive = Math.max(...live202);
  say(`3. tick 202 con recolección forzada después de cada evento: vivo máximo ${mib(maxLive)} MiB, después del evento ${ids[live202.indexOf(maxLive)]}; al terminar el tick ${mib(live202[live202.length - 1]!)} MiB`);
  say(`   vivo después de cada evento (evento: MiB): ${ids.map((id, i) => `${id}: ${mib(live202[i]!)}`).join(', ')}`);
  say(`   flowLog al final del tick 202: ${s.ledger.flowLog.length} registros, ${(s.ledger.flowLog as unknown as { legCount?: number }).legCount ?? [...s.ledger.flowLog].reduce((x, r) => x + r.contracts.length, 0)} patas (contrato y variación), ${Object.keys(s.ledger.contracts).length} contratos abiertos`);
  await yieldMacrotask();

  // 4. Reparto por tipo (destructivo: el estado no se usa después).
  const total = live() - base;
  say(`4. reparto al final del tick 202 (vivo total ${mib(total)} MiB sobre lo de antes de cargar; ahora ${parts2()}):`);
  const parts: [string, string, () => void][] = [];
  const empty: never[] = [];
  const nRecords = s.ledger.flowLog.length;
  // Sin guardar el registro en una variable: retendría las columnas y la medición no las vería liberarse.
  if (Array.isArray(s.ledger.flowLog as unknown)) {
    // Formato de antes (arreglo de objetos).
    const recs = s.ledger.flowLog as unknown as C.FlowRecord[];
    parts.push(['flowLog', 'arreglos contracts y deltas de cada registro', () => recs.forEach((r) => ((r.contracts = empty), (r.deltas = empty)))]);
    parts.push(['flowLog', 'registros (objetos)', () => recs.splice(0)]);
  } else {
    const cap = s.ledger.flowLog.capacity();
    say(`   columnas del FlowLog: capacidad ${cap.records} registros y ${cap.legs} patas, ${mib(cap.bytes)} MiB reservados`);
    parts.push(['flowLog', 'columnas (FlowLog)', () => (s.ledger.flowLog = new C.FlowLog())]);
  }
  parts.push(['ledger', 'contratos', () => (s.ledger.contracts = {})]);
  parts.push(['ledger', 'cuentas de los agentes (listas de ids)', () => (s.ledger.agents = [])]);
  parts.push(['ledger', 'resto (movements, stats)', () => ((s.ledger.movements = []), (s.ledger.stats = {} as C.LedgerStats))]);
  parts.push(['agentes', 'hogares: rezagos', () => s.households.forEach((h) => (h.lags = {}))]);
  parts.push(['agentes', 'hogares: expectativas', () => s.households.forEach((h) => (h.expectations = {}))]);
  parts.push(['agentes', 'hogares: bienes de consumo', () => s.households.forEach((h) => (h.consumptionGoods = []))]);
  parts.push(['agentes', 'hogares: resto', () => (s.households = [])]);
  parts.push(['agentes', 'empresas de consumo', () => (s.consumptionFirms = [])]);
  parts.push(['agentes', 'empresas de capital', () => (s.capitalFirms = [])]);
  parts.push(['agentes', 'bancos', () => (s.banks = [])]);
  parts.push(['agentes', 'gobierno y banco central', () => ((s.government = {} as C.GovernmentState), (s.centralBank = {} as C.CentralBankState))]);
  parts.push(['otros', 'resto del estado (parámetros, mercados, poblaciones, rezagos agregados)', () => {
    for (const k of Object.keys(s)) delete (s as unknown as Record<string, unknown>)[k];
  }]);
  const byType: Record<string, number> = {};
  let before = total;
  for (const [type, what, remove] of parts) {
    remove();
    const now = live() - base;
    const d = before - now;
    byType[type] = (byType[type] ?? 0) + d;
    say(`   ${type} — ${what}: ${mib(d)} MiB${type === 'flowLog' ? ` (${(d / nRecords).toFixed(0)} bytes por registro)` : ''}`);
    before = now;
    await yieldMacrotask();
  }
  say(`   lo que queda (no atribuido): ${mib(before)} MiB`);
  say(`   por tipo: ${Object.entries(byType).map(([k, v]) => `${k} ${mib(v)} MiB (${((100 * v) / total).toFixed(0)}%)`).join('; ')}`);
  expect(total).toBeGreaterThan(0);
}, 600_000);
