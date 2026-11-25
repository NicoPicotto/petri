/**
 * Costo de los volcados en el V3 (P3, 2026-11-14; pedido de Nico: medir antes de decidir una caché de volcados en el
 * arnés). Para un tick (por defecto el 50) mide, por volcado: tamaño del archivo, tiempo de `readDump`, de
 * `stateFromDump` y de `compareState` (estado reconstruido contra el mismo volcado), y la memoria que ocupa un volcado
 * leído (heap antes y después de leer 5 y retenerlos, con `global.gc` si está).
 * Correr desde packages/engine:
 *   node --expose-gc ../../node_modules/vitest/vitest.mjs run -c ../../reference/tools/vitest.tools.config.ts dump-cost
 * (o `npx vitest run -c ... dump-cost`, sin la medición fina de memoria). TICK=108 para otro tick.
 */
import { it } from 'vitest';
import { statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { compareState, readDump, stateFromDump, type Dump } from '../../packages/engine/test/support/jmab-dump';

const ORACLE = fileURLToPath(new URL('../p0/runs/oracle/', import.meta.url));
const TICK = Number(process.env.TICK ?? 50);
const RUN = { 1: 'p3-t1', 50: 'p3-t50', 81: 'p3-t81', 108: 'p3-t108', 128: 'p3-t128', 293: 'p3-s102-t293' }[TICK]!;

const gc = (globalThis as { gc?: () => void }).gc;
const heap = () => {
  gc?.();
  return process.memoryUsage().heapUsed / 2 ** 20;
};
const ms = (f: () => unknown) => {
  const t = performance.now();
  f();
  return performance.now() - t;
};

it(`costo de los volcados, tick ${TICK}`, () => {
  const dir = `${ORACLE}${RUN}/state/`;
  const names = [`tick-${TICK}.jsonl`, ...[0, 9, 18, 25, 27].map((e) => `tick-${TICK}-ev-${e}.jsonl`)];
  const rows: string[] = [];
  for (const n of names) {
    const mb = statSync(dir + n).size / 2 ** 20;
    let d!: Dump;
    const tRead = ms(() => (d = readDump(dir + n)));
    let s!: ReturnType<typeof stateFromDump>;
    const tState = ms(() => (s = stateFromDump(d)));
    const tCompare = ms(() => compareState(s, d));
    rows.push(`${n.padEnd(22)} ${mb.toFixed(1).padStart(6)} MB  readDump ${tRead.toFixed(0).padStart(5)} ms  stateFromDump ${tState.toFixed(0).padStart(5)} ms  compareState ${tCompare.toFixed(0).padStart(5)} ms`);
  }
  const h0 = heap();
  const kept = names.slice(0, 5).map((n) => readDump(dir + n));
  const h1 = heap();
  console.log(`tick ${TICK} (${RUN}):\n${rows.join('\n')}\nmemoria: ${kept.length} volcados retenidos ocupan ${(h1 - h0).toFixed(0)} MB de heap (${((h1 - h0) / kept.length).toFixed(0)} MB cada uno; gc ${gc ? 'sí' : 'no'})`);
});
