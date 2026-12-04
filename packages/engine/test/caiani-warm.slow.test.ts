/**
 * El estado precalentado de la app sigue al día con el motor (pedido de Nico, 2026-12-02; P6). Carga
 * packages/app/public/warm/caiani-s1-t200.json.gz y:
 * - controla `storedHash` (lo hace `loadCaianiWarm`: el estado cargado da el hash que el generador guardó);
 * - controla `hash200`: que el archivo declare el hash del tick 200 de P5 (semilla 1) y que lo haya calculado sobre el
 *   estado entero (el generador falla si no coincide). Recalcularlo de verdad pide los 200 trimestres:
 *   `pnpm --filter @petri/engine warm:caiani --check` (~5 min);
 * - avanza 2 trimestres en A (sin perillas) y en B (`phase0Stimulus` antes del 201) y compara el hash del estado entero
 *   después de cada uno con `expected` del archivo. Si el motor cambió la dinámica, falla: hay que regenerar el archivo
 *   (`warm:caiani`) y volver a verificar la app contra P5 (paso 2 de P6).
 * Suite lenta: `pnpm test:slow` (~30 s este archivo).
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { Rng } from '../src/rng';
import { PrngCaianiRng, advanceCaiani, hashCaianiState, loadCaianiWarm, type CaianiWarmFile } from '../src/caiani';

const FILE = fileURLToPath(new URL('../../app/public/warm/caiani-s1-t200.json.gz', import.meta.url));
const P5_HASH_200 = '58a8c2cb21e181c6f9f4d4cc5313ea3d7b529e0834876c126b9ae95ff7ea309e';
const read = () => JSON.parse(gunzipSync(readFileSync(FILE)).toString('utf8')) as CaianiWarmFile;
const yieldMacrotask = () => new Promise<void>((resolve) => setImmediate(resolve));

describe('estado precalentado de la app (semilla 1, tick 200)', () => {
  it('declara el hash del tick 200 de P5, tiene la historia de los indicadores y storedHash coincide al cargar', () => {
    const file = read();
    expect(file.seed).toBe(1);
    expect(file.tick).toBe(200);
    expect(file.control.hash200).toBe(P5_HASH_200);
    expect(file.history.map((h) => h.tick)).toEqual(Array.from({ length: 200 }, (_, i) => i + 1));
    const { state, storedHash } = loadCaianiWarm(file);
    expect(storedHash).toBe(file.control.storedHash);
    expect(state.round).toBe(200);
    expect(state.ledger.flowLog.toArray()).toEqual([]);
  }, 60_000);

  for (const capsule of ['A', 'B'] as const) {
    it(`${capsule}: los ticks 201 y 202 dan los hashes del archivo`, async () => {
      const file = read();
      const { state, rng } = loadCaianiWarm(file);
      const r = new PrngCaianiRng(new Rng(rng));
      const log = capsule === 'A' ? [] : file.control.expected.B.log;
      const expected = capsule === 'A' ? file.control.expected.A : file.control.expected.B.hashes;
      for (const t of [201, 202]) {
        await yieldMacrotask();
        expect(advanceCaiani(state, r, log)).toBe(t);
        await yieldMacrotask();
        expect(hashCaianiState(state), `tick ${t}`).toBe(expected[t]);
      }
    }, 120_000);
  }
});
