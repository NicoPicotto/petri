/** Envuelve el worker de una cápsula del port: cada pedido devuelve una promesa con su respuesta final. */
import type { CaianiIndicators } from '@petri/engine/caiani';
import type { BatchMessage, CaianiMainToWorker, CaianiWorkerToMain, ReadyMessage, RunMessage } from '../worker/caianiProtocol';

type Request = CaianiMainToWorker extends infer M ? (M extends { requestId: number } ? Omit<M, 'requestId'> : never) : never;
type Final = Exclude<CaianiWorkerToMain, { type: 'progress' }>;

export class CaianiClient {
  private readonly worker: Worker;
  private nextId = 1;
  private readonly pending = new Map<
    number,
    { resolve: (m: Final) => void; reject: (e: Error) => void; onProgress?: (ind: CaianiIndicators, ms: number) => void }
  >();

  constructor(name: string) {
    this.worker = new Worker(new URL('../worker/caiani.worker.ts', import.meta.url), { type: 'module', name });
    this.worker.onmessage = (event: MessageEvent<CaianiWorkerToMain>) => {
      const msg = event.data;
      const entry = this.pending.get(msg.requestId);
      if (!entry) return;
      if (msg.type === 'progress') {
        entry.onProgress?.(msg.indicators, msg.tickMs);
        return;
      }
      this.pending.delete(msg.requestId);
      if (msg.type === 'error') entry.reject(new Error(msg.message));
      else entry.resolve(msg);
    };
    this.worker.onerror = (e) => {
      for (const { reject } of this.pending.values()) reject(new Error(`Error en el worker: ${e.message}`));
      this.pending.clear();
    };
  }

  private request(msg: Request, onProgress?: (ind: CaianiIndicators, ms: number) => void): Promise<Final> {
    const requestId = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(requestId, { resolve, reject, onProgress });
      this.worker.postMessage({ ...msg, requestId } as CaianiMainToWorker);
    });
  }

  private static expect<T extends Final['type']>(res: Final, type: T): Extract<Final, { type: T }> {
    if (res.type !== type) throw new Error(`Respuesta inesperada del worker: ${res.type} (se esperaba ${type})`);
    return res as Extract<Final, { type: T }>;
  }

  async init(warmUrl: string): Promise<ReadyMessage> {
    return CaianiClient.expect(await this.request({ type: 'init', warmUrl }), 'ready');
  }

  async advance(): Promise<BatchMessage> {
    return CaianiClient.expect(await this.request({ type: 'advance' }), 'batch');
  }

  async setKnob(knob: 'phase0Stimulus', value: boolean): Promise<BatchMessage> {
    return CaianiClient.expect(await this.request({ type: 'setKnob', knob, value }), 'batch');
  }

  async replay(
    warmUrl: string,
    log: Extract<Request, { type: 'replay' }>['log'],
    untilTick: number,
    onProgress: (ind: CaianiIndicators, ms: number) => void,
  ): Promise<BatchMessage> {
    return CaianiClient.expect(await this.request({ type: 'replay', warmUrl, log, untilTick }, onProgress), 'batch');
  }

  async getRun(): Promise<RunMessage> {
    return CaianiClient.expect(await this.request({ type: 'getRun' }), 'run');
  }

  terminate(): void {
    this.worker.terminate();
    for (const { reject } of this.pending.values()) reject(new Error('Worker terminado'));
    this.pending.clear();
  }
}
