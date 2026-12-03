/**
 * Worker del arnés de medición de P6 (paso 3; plan aprobado por Nico el 2026-12-02). No es la app: corre el port desde el
 * estado precalentado y mide. Una cápsula por worker, como en la app:
 * - A: sin perillas; B: `phase0Stimulus` antes del 201 (G1 + F-b).
 * - Mide (ms, `performance.now()`, fuera del motor): descarga, descompresión, `JSON.parse`, carga con el control de
 *   `storedHash`, cada trimestre y cada evento del trimestre, y cada hash.
 * - Hash del estado entero (SHA-256 en JS puro) en los ticks 201, 202, 210 y 220 (los mismos que la herramienta de Node,
 *   reference/tools/p6-warm-replay.test.ts).
 */
import { Rng } from '@petri/engine';
import * as C from '@petri/engine/caiani';
import type { BenchDone, BenchProgress, BenchRequest, BenchToMain } from './protocol';

interface WorkerScope {
  postMessage(message: BenchToMain): void;
  onmessage: ((event: MessageEvent<BenchRequest>) => void) | null;
}
const scope = self as unknown as WorkerScope;
const HASH_TICKS = new Set([201, 202, 210, 220]);

async function readWarm(url: string, timings: Record<string, number>): Promise<C.CaianiWarmFile> {
  let a = performance.now();
  const buf = new Uint8Array(await (await fetch(url)).arrayBuffer());
  timings['descarga (ms)'] = performance.now() - a;
  a = performance.now();
  // Si el servidor ya lo descomprimió (Content-Encoding), llega sin la firma de gzip (1f 8b).
  const text =
    buf[0] === 0x1f && buf[1] === 0x8b
      ? await new Response(new Blob([buf]).stream().pipeThrough(new DecompressionStream('gzip'))).text()
      : new TextDecoder().decode(buf);
  timings['descompresión (ms)'] = performance.now() - a;
  a = performance.now();
  const file = JSON.parse(text) as C.CaianiWarmFile;
  timings['JSON.parse (ms)'] = performance.now() - a;
  return file;
}

async function run(req: BenchRequest): Promise<BenchDone> {
  const timings: Record<string, number> = {};
  const file = await readWarm(req.url, timings);
  let a = performance.now();
  const { state: s, rng: rs, storedHash } = C.loadCaianiWarm(file);
  timings['carga y control de storedHash (ms)'] = performance.now() - a;
  const rng = new C.PrngCaianiRng(new Rng(rs));
  const log: C.CaianiKnobChange[] = req.capsule === 'B' ? [{ tick: 201, knob: 'phase0Stimulus', from: false, to: true }] : [];
  C.validateCaianiKnobLog(log, s.round);
  const eventIds = C.CAIANI_TICK_EVENTS.map((e) => e.id);
  const tickMs: number[] = [];
  const eventMs: number[][] = [];
  const hashes: Record<string, string> = {};
  const hashMs: Record<string, number> = {};
  const epoch = () => performance.timeOrigin + performance.now();
  const tickWindows: [number, number][] = [];
  const hashWindows: [number, number][] = [];
  const until = s.round + req.ticks;
  while (s.round < until) {
    const ev: number[] = [];
    let last = performance.now();
    const start = last;
    const startEpoch = epoch();
    const t = C.advanceCaiani(s, rng, log, {
      afterEvent: () => {
        const now = performance.now();
        ev.push(now - last);
        last = now;
      },
    });
    tickMs.push(performance.now() - start);
    tickWindows.push([startEpoch, epoch()]);
    eventMs.push(ev);
    if (HASH_TICKS.has(t)) {
      a = performance.now();
      const hashStart = epoch();
      hashes[t] = C.hashCaianiState(s);
      hashMs[t] = performance.now() - a;
      hashWindows.push([hashStart, epoch()]);
    }
    const progress: BenchProgress = { type: 'progress', capsule: req.capsule, tick: t, ms: tickMs[tickMs.length - 1]! };
    scope.postMessage(progress);
    if (req.pauseMs) await new Promise<void>((resolve) => setTimeout(resolve, req.pauseMs));
  }
  return { type: 'done', capsule: req.capsule, storedHash, timings, eventIds, tickMs, eventMs, hashes, hashMs, tickWindows, hashWindows };
}

scope.onmessage = (event) => {
  run(event.data).then(
    (done) => scope.postMessage(done),
    (err: unknown) => scope.postMessage({ type: 'error', capsule: event.data.capsule, message: err instanceof Error ? `${err.message}\n${err.stack ?? ''}` : String(err) }),
  );
};
