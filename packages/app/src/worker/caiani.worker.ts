/**
 * Una cápsula del port = un Web Worker (P6, paso 4). Tiene su propio estado, sus perillas y su log (`CaianiCapsule` del
 * motor). Arranca desde el estado precalentado (semilla 1, tick 200), que descarga y controla (`storedHash`) al iniciar.
 *
 * El worker es la fuente de verdad del log: el tick de cada cambio de perilla es el tick siguiente al último terminado en el
 * momento en que procesa el mensaje. Procesa un mensaje a la vez: un `setKnob` que llega mientras corre un trimestre queda
 * para antes del trimestre siguiente.
 */
import { CaianiCapsule, type CaianiIndicators, type CaianiWarmFile } from '@petri/engine/caiani';
import type { BatchMessage, CaianiMainToWorker, CaianiWorkerToMain, ReadyMessage } from './caianiProtocol';

interface WorkerScope {
  postMessage(message: CaianiWorkerToMain, transfer?: Transferable[]): void;
  onmessage: ((event: MessageEvent<CaianiMainToWorker>) => void) | null;
}
const scope = self as unknown as WorkerScope;

let capsule: CaianiCapsule | null = null;

function current(): CaianiCapsule {
  if (!capsule) throw new Error('La cápsula no está inicializada');
  return capsule;
}

/** Descarga y lee el archivo precalentado (gzip; si el servidor ya lo descomprimió, llega sin la firma 1f 8b). */
async function readWarm(url: string): Promise<CaianiWarmFile> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`No se pudo descargar el estado precalentado (${url}): HTTP ${res.status}`);
  const buf = new Uint8Array(await res.arrayBuffer());
  const text =
    buf[0] === 0x1f && buf[1] === 0x8b
      ? await new Response(new Blob([buf]).stream().pipeThrough(new DecompressionStream('gzip'))).text()
      : new TextDecoder().decode(buf);
  return JSON.parse(text) as CaianiWarmFile;
}

function snapshot(c: CaianiCapsule) {
  return { tick: c.tick, status: c.householdStatus(), knobs: c.knobs, log: c.log };
}

function timedAdvance(c: CaianiCapsule): [CaianiIndicators, number] {
  const a = performance.now();
  const ind = c.advance();
  return [ind, performance.now() - a];
}

async function handle(msg: CaianiMainToWorker): Promise<void> {
  switch (msg.type) {
    case 'init': {
      const a = performance.now();
      const file = await readWarm(msg.warmUrl);
      const { history, control } = file;
      capsule = CaianiCapsule.fromWarm(file);
      const snap = snapshot(capsule);
      const ready: ReadyMessage = {
        type: 'ready',
        requestId: msg.requestId,
        ...snap,
        history,
        storedHash: control.storedHash,
        hash200: control.hash200,
        loadMs: performance.now() - a,
      };
      scope.postMessage(ready, [snap.status.buffer]);
      return;
    }
    case 'advance': {
      const c = current();
      const [ind, ms] = timedAdvance(c);
      const snap = snapshot(c);
      const batch: BatchMessage = { type: 'batch', requestId: msg.requestId, ...snap, indicators: [ind], tickMs: [ms] };
      scope.postMessage(batch, [snap.status.buffer]);
      return;
    }
    case 'setKnob': {
      const c = current();
      c.setKnob(msg.knob, msg.value);
      const snap = snapshot(c);
      scope.postMessage({ type: 'batch', requestId: msg.requestId, ...snap, indicators: [], tickMs: [] }, [snap.status.buffer]);
      return;
    }
    case 'replay': {
      // Desde el estado precalentado (no rehace los 200 trimestres): carga el log y avanza hasta el tick final.
      capsule = null;
      const c = CaianiCapsule.fromWarm(await readWarm(msg.warmUrl));
      c.loadLog(msg.log);
      if (msg.untilTick < c.tick) throw new Error(`La corrida termina en el tick ${msg.untilTick}, antes del estado de partida (${c.tick})`);
      const indicators: CaianiIndicators[] = [];
      const tickMs: number[] = [];
      while (c.tick < msg.untilTick) {
        const [ind, ms] = timedAdvance(c);
        indicators.push(ind);
        tickMs.push(ms);
        scope.postMessage({ type: 'progress', requestId: msg.requestId, indicators: ind, tickMs: ms });
      }
      capsule = c;
      const snap = snapshot(c);
      const batch: BatchMessage = { type: 'batch', requestId: msg.requestId, ...snap, indicators: [], tickMs: [], hash: c.hash() };
      scope.postMessage(batch, [snap.status.buffer]);
      return;
    }
    case 'getRun': {
      const c = current();
      scope.postMessage({ type: 'run', requestId: msg.requestId, log: c.log, ticks: c.tick, hash: c.hash() });
      return;
    }
  }
}

// Un mensaje a la vez, en orden (los pedidos asíncronos —descargas— no se intercalan con los siguientes).
let queue = Promise.resolve();
scope.onmessage = (event) => {
  const msg = event.data;
  queue = queue.then(() =>
    handle(msg).catch((err: unknown) => {
      scope.postMessage({ type: 'error', requestId: msg.requestId, message: err instanceof Error ? err.message : String(err) });
    }),
  );
};
