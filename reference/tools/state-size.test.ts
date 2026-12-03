/**
 * Tamaño del estado del port para el estado precalentado de P6 (propuesta del 2026-12-02; no toca el motor).
 * Inicializa con SEED y corre TICKS trimestres en modo PRNG, como port-v4.test.ts sin perillas (el base: A, B, B′ y G = 0
 * son idénticos hasta el tick 200). Al final mide, con unidades en cada valor:
 * - hash del estado (`hashState`, el de las réplicas de P5) y, si se pasa EXPECT, si coincide;
 * - JSON del estado entero, sin `ledger.flowLog` y sin `flowLog` ni `movements` (bytes, y bytes con gzip nivel 9);
 * - cuántos registros tiene `flowLog`;
 * - ida y vuelta por JSON: si `JSON.parse(JSON.stringify(estado))` da el mismo hash (si no, hay números no finitos, −0
 *   o campos `undefined` que el formato tiene que tratar aparte), y los contadores de esos casos;
 * - tiempos (ms) de `hashState`, `JSON.stringify`, `JSON.parse` y gzip.
 * Escribe todo en OUT (por defecto reference/p0/runs/p6/state-size-s<SEED>-t<TICKS>.txt).
 * Correr desde packages/engine: SEED=1 TICKS=200 EXPECT=<hash> npx vitest run -c ../../reference/tools/vitest.tools.config.ts state-size
 */
import { it } from 'vitest';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { performance } from 'node:perf_hooks';
import { gzipSync } from 'node:zlib';
import * as C from '../../packages/engine/src/caiani';
import { Rng } from '../../packages/engine/src/rng';
import { hashState } from '../../packages/engine/test/support/state-hash';

const SEED = Number(process.env.SEED ?? 1);
const TICKS = Number(process.env.TICKS ?? 200);
const EXPECT = process.env.EXPECT;
const OUT = process.env.OUT ?? fileURLToPath(new URL(`../p0/runs/p6/state-size-s${SEED}-t${TICKS}.txt`, import.meta.url));

/** Cuenta números no finitos, −0 y claves con valor `undefined` (lo que JSON no conserva). */
function lossy(v: unknown, acc = { nonFinite: 0, negZero: 0, undef: 0, paths: [] as string[] }, path = '$') {
  if (Array.isArray(v)) v.forEach((x, i) => lossy(x, acc, `${path}[${i}]`));
  else if (v && typeof v === 'object') {
    for (const k of Object.keys(v)) {
      const x = (v as Record<string, unknown>)[k];
      if (x === undefined) {
        acc.undef += 1;
        if (acc.paths.length < 20) acc.paths.push(`${path}.${k} (undefined)`);
      } else lossy(x, acc, `${path}.${k}`);
    }
  } else if (typeof v === 'number') {
    if (!Number.isFinite(v)) {
      acc.nonFinite += 1;
      if (acc.paths.length < 20) acc.paths.push(`${path} (${v})`);
    } else if (Object.is(v, -0)) {
      acc.negZero += 1;
      if (acc.paths.length < 20) acc.paths.push(`${path} (-0)`);
    }
  }
  return acc;
}

const time = <T>(f: () => T): [T, number] => {
  const t = performance.now();
  const r = f();
  return [r, performance.now() - t];
};

it(`tamaño del estado del port, semilla ${SEED}, tick ${TICKS}`, async () => {
  const rng = new C.PrngCaianiRng(Rng.fromSeed(SEED));
  const s = C.initialize(rng);
  const t0 = performance.now();
  for (let t = 1; t <= TICKS; t++) {
    C.caianiTick(s, rng);
    // Cede una macrotarea por trimestre: sin eso vitest informa "Timeout calling onTaskUpdate" (reglas-caiani.md, sec. 1).
    await new Promise<void>((resolve) => setImmediate(resolve));
  }
  const runMs = performance.now() - t0;

  const [hash, hashMs] = time(() => hashState(s));
  const [full, strMs] = time(() => JSON.stringify(s));
  const [gzFull, gzMs] = time(() => gzipSync(full, { level: 9 }));
  const { flowLog, movements } = s.ledger;
  const noFlow = JSON.stringify({ ...s, ledger: { ...s.ledger, flowLog: [] } });
  const noFlowMov = JSON.stringify({ ...s, ledger: { ...s.ledger, flowLog: [], movements: [] } });
  const gzNoFlow = gzipSync(noFlow, { level: 9 });
  const [parsed, parseMs] = time(() => JSON.parse(full) as unknown);
  const roundTrip = hashState(parsed) === hash;
  const l = lossy(s);
  const mb = (n: number) => `${(n / 2 ** 20).toFixed(2)} MiB`;

  const lines = [
    `semilla ${SEED}, ${TICKS} trimestres, ${new Date().toISOString()}`,
    `corrida: ${(runMs / 1000).toFixed(1)} s (${(runMs / TICKS).toFixed(0)} ms por trimestre, Node, Mac en uso)`,
    `hash del estado: ${hash}${EXPECT ? (hash === EXPECT ? ' (= EXPECT)' : ` (DISTINTO de EXPECT ${EXPECT})`) : ''}`,
    `registros de flowLog (cantidad): ${flowLog.length}; celdas de movements (cantidad): ${movements.length}`,
    `JSON entero: ${full.length} bytes (${mb(full.length)}); gzip -9: ${gzFull.length} bytes (${mb(gzFull.length)})`,
    `JSON sin flowLog: ${noFlow.length} bytes (${mb(noFlow.length)}); gzip -9: ${gzNoFlow.length} bytes (${mb(gzNoFlow.length)})`,
    `JSON sin flowLog ni movements: ${noFlowMov.length} bytes (${mb(noFlowMov.length)})`,
    `ida y vuelta por JSON, mismo hash: ${roundTrip ? 'sí' : 'NO'}`,
    `no finitos (cantidad): ${l.nonFinite}; −0 (cantidad): ${l.negZero}; claves undefined (cantidad): ${l.undef}`,
    ...l.paths.map((p) => `  ${p}`),
    `tiempos (ms): hashState ${hashMs.toFixed(0)}, JSON.stringify ${strMs.toFixed(0)}, JSON.parse ${parseMs.toFixed(0)}, gzip -9 ${gzMs.toFixed(0)}`,
  ];
  mkdirSync(dirname(OUT), { recursive: true });
  writeFileSync(OUT, lines.join('\n') + '\n');
  console.log(lines.join('\n'));
});
