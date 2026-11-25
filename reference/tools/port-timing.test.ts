/**
 * Tiempo de una corrida completa del port en modo PRNG (P4, pedido de Nico del 2026-11-17: medir antes de planificar las
 * 100 réplicas de V4). Inicializa con una semilla y corre TICKS trimestres enteros (eventos 0–37, 74 y los bloques del 75)
 * con `PrngCaianiRng` y `caianiTick`, sin registrador ni oráculo, como correría una réplica de V4. Mide el tiempo de cada evento
 * (`performance.now`), la memoria del proceso cada 10 ticks y, para ver que la corrida es sana, el desempleo de cada tick.
 * Si un evento tira error, lo anota y para.
 * Correr desde packages/engine:
 *   TAG=s1 SEED=1 TICKS=400 npx vitest run -c ../../reference/tools/vitest.tools.config.ts port-timing
 * Salidas (reference/p0/runs/oracle/): port-timing-<TAG>.tsv (por tick: ms de cada evento, total, desempleo, heap) y
 * port-timing-<TAG>.progress (una línea por tick, para seguir la corrida mientras anda).
 */
import { it } from 'vitest';
import { appendFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { performance } from 'node:perf_hooks';

// ENGINE=<carpeta src de otro motor> (2026-11-19, P5): mide ese motor (p. ej. el de HEAD extraído con `git archive`, para el
// "antes" de una optimización), como en prng-hash.test.ts.
const ENGINE = process.env.ENGINE ?? fileURLToPath(new URL('../../packages/engine/src/', import.meta.url));
const C: typeof import('../../packages/engine/src/caiani') = await import(pathToFileURL(`${ENGINE}/caiani/index.ts`).href);
const { Rng }: typeof import('../../packages/engine/src/rng') = await import(pathToFileURL(`${ENGINE}/rng.ts`).href);

const ORACLE = fileURLToPath(new URL('../p0/runs/oracle/', import.meta.url));
const TAG = process.env.TAG ?? 'sin-etiqueta';
const SEED = Number(process.env.SEED ?? 1);
const TICKS = Number(process.env.TICKS ?? 400);

// Desde el 2026-11-17 la lista de eventos y el tick salen del motor (`CAIANI_TICK_EVENTS`, `caianiTick`); el tiempo de cada
// evento se mide con el gancho `afterEvent`. Columna `S`: la oferta de bonos del gobierno después del evento 29 (0 = trimestre
// sin déficit, la situación del R3 de la rama 1 del evento 31; pedido de Nico, 2026-11-17).
const EVENTS = C.CAIANI_TICK_EVENTS.map((ev) => ({ e: String(ev.id) }));

it('tiempo de una corrida completa del port en modo PRNG', async () => {
  const out = `${ORACLE}port-timing-${TAG}.tsv`;
  const progress = `${ORACLE}port-timing-${TAG}.progress`;
  writeFileSync(out, ['tick', ...EVENTS.map((ev) => `e${ev.e}`), 'total_ms', 'desempleo', 'S', 'heap_mb', 'error'].join('\t') + '\n');
  writeFileSync(progress, `semilla ${SEED}, ${TICKS} ticks\n`);
  const t0 = performance.now();
  const rng = new C.PrngCaianiRng(Rng.fromSeed(SEED));
  const s = C.initialize(rng);
  appendFileSync(progress, `init ${(performance.now() - t0).toFixed(0)} ms\n`);
  for (let t = 1; t <= TICKS; t++) {
    const ms: number[] = [];
    let error = '';
    let S = '';
    let last = performance.now();
    try {
      C.caianiTick(s, rng, {
        afterEvent: (id, st) => {
          const now = performance.now();
          ms.push(now - last);
          last = now;
          if (id === 29) S = String(st.government.bondOffer?.quantity ?? 'null');
        },
      });
    } catch (err) {
      error = `evento ${EVENTS[ms.length]?.e}: ${(err as Error).message.slice(0, 300)}`;
    }
    // Cede una macrotarea por tick (evita el "Timeout calling onTaskUpdate" de vitest; reglas-caiani.md, sec. 1).
    await new Promise<void>((resolve) => setImmediate(resolve));
    const total = ms.reduce((x, y) => x + y, 0);
    const unemployment = s.households.filter((h) => h.employer === null).length / s.households.length;
    const heap = t % 10 === 0 || error ? (process.memoryUsage().heapUsed / 1048576).toFixed(0) : '';
    writeFileSync(out, [t, ...EVENTS.map((_, k) => (k < ms.length ? ms[k]!.toFixed(1) : '')), total.toFixed(0), unemployment.toFixed(4), S, heap, error].join('\t') + '\n', { flag: 'a' });
    appendFileSync(progress, `tick ${t}: ${(total / 1000).toFixed(1)} s, desempleo ${(100 * unemployment).toFixed(2)}%, S ${S}, acumulado ${((performance.now() - t0) / 60000).toFixed(1)} min${error ? `, ERROR ${error}` : ''}\n`);
    if (error) break;
  }
  appendFileSync(progress, `fin: ${((performance.now() - t0) / 60000).toFixed(1)} min\n`);
}, 86_400_000);
