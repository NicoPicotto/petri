/**
 * Coordinador de las dos cápsulas del port (P6, paso 4).
 *
 * - Lockstep: se pide un trimestre a A y a B y no se pide el siguiente hasta que respondieron las dos; así siempre están en el
 *   mismo tick. La pausa actúa al terminar el trimestre en curso (~1–1,5 s).
 * - Velocidad: espera entre trimestres (máxima = sin espera). Un trimestre tarda lo que tarda el motor.
 * - Pausa automática en un trimestre (por defecto el 400, el largo de las réplicas de Caiani y de P5).
 * - La vista nunca decide el tick de un cambio de perilla: lo registra el worker.
 * - Las respuestas de una "época" anterior (antes de un reinicio o una importación) se descartan.
 */
import type { CaianiIndicators, CaianiKnobChange, CaianiKnobs } from '@petri/engine/caiani';
import type { BatchMessage, ReadyMessage } from '../worker/caianiProtocol';
import { CAIANI_RUN_VERSION, RUN_FORMAT, WARM_FILE_ID, WARM_URL, type CaianiRunFile, type CapsuleId } from '../run/caianiRunFile';
import { CaianiClient } from './CaianiClient';

export const CAPSULE_IDS: readonly CapsuleId[] = ['A', 'B'];
export const SPEEDS = [
  { label: 'máxima', delayMs: 0 },
  { label: '1 s entre trimestres', delayMs: 1000 },
  { label: '3 s entre trimestres', delayMs: 3000 },
] as const;
export const DEFAULT_STOP_AT = 400;

export interface Series {
  tick: number[];
  cAvPrice: number[];
  /** Inflación interanual de bienes de consumo, %: 100 × (P_t / P_{t−4} − 1) (null los primeros 4 trimestres). */
  inflationYoY: (number | null)[];
  /** Desempleo, %. */
  unemployment: number[];
  /** Salario medio de los ocupados / precio medio de consumo (unidades de Caiani / `cAvPrice`). */
  realWage: number[];
  /** PBI real (unidades reales de Caiani). */
  realGDP: number[];
}

export interface CapsuleView {
  id: CapsuleId;
  tick: number;
  status: Uint8Array;
  knobs: CaianiKnobs;
  log: CaianiKnobChange[];
  series: Series;
  /** ms de cada trimestre corrido en esta sesión (o en la importación). */
  tickMs: number[];
  /** ms de la carga del estado precalentado. */
  loadMs: number;
}

export type Verification =
  | { kind: 'verified'; hashes: Record<CapsuleId, string> }
  | { kind: 'mismatch'; detail: string }
  | null;

function emptySeries(): Series {
  return { tick: [], cAvPrice: [], inflationYoY: [], unemployment: [], realWage: [], realGDP: [] };
}

function emptyView(id: CapsuleId): CapsuleView {
  return { id, tick: 0, status: new Uint8Array(0), knobs: { phase0Stimulus: false }, log: [], series: emptySeries(), tickMs: [], loadMs: 0 };
}

function appendIndicators(series: Series, xs: readonly CaianiIndicators[]): void {
  for (const x of xs) {
    series.tick.push(x.tick);
    series.cAvPrice.push(x.cAvPrice);
    const n = series.cAvPrice.length;
    const yearAgo = n > 4 ? series.cAvPrice[n - 5] : undefined;
    series.inflationYoY.push(yearAgo !== undefined ? 100 * (x.cAvPrice / yearAgo - 1) : null);
    series.unemployment.push(100 * x.unemployment);
    series.realWage.push(x.realWage);
    series.realGDP.push(x.realGDP);
  }
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export class CaianiCoordinator {
  running = false;
  speed = 0;
  stopAt: number | null = DEFAULT_STOP_AT;
  error: string | null = null;
  verification: Verification = null;
  /** Durante una importación: hasta qué tick se reproduce. */
  replayUntil: number | null = null;
  loading = true;
  /** Estado de partida (lo informa el worker al cargar el archivo precalentado). */
  start: { tick: number; storedHash: string; hash200: string } | null = null;
  readonly views: Record<CapsuleId, CapsuleView> = { A: emptyView('A'), B: emptyView('B') };

  private readonly clients: Record<CapsuleId, CaianiClient> = { A: new CaianiClient('capsula-A'), B: new CaianiClient('capsula-B') };
  private readonly listeners = new Set<() => void>();
  private version = 0;
  private epoch = 0;
  private looping = false;
  /** Después de `dispose` (React en desarrollo monta dos veces): no informa errores ni avanza. */
  disposed = false;

  // --- Suscripción para React (useSyncExternalStore) ---
  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };
  getVersion = (): number => this.version;
  private notify(): void {
    this.version++;
    for (const l of this.listeners) l();
  }

  get tick(): number {
    return this.views.A.tick;
  }

  private applySnapshot(id: CapsuleId, b: Pick<BatchMessage, 'tick' | 'status' | 'knobs' | 'log'>): void {
    const v = this.views[id];
    v.tick = b.tick;
    v.status = b.status;
    v.knobs = b.knobs;
    v.log = b.log;
  }

  private applyBatch(id: CapsuleId, b: BatchMessage): void {
    this.applySnapshot(id, b);
    appendIndicators(this.views[id].series, b.indicators);
    this.views[id].tickMs.push(...b.tickMs);
  }

  private applyReady(id: CapsuleId, r: ReadyMessage): void {
    Object.assign(this.views[id], emptyView(id));
    this.applySnapshot(id, r);
    appendIndicators(this.views[id].series, r.history);
    this.views[id].loadMs = r.loadMs;
  }

  private fail(err: unknown): void {
    this.running = false;
    this.replayUntil = null;
    this.error = err instanceof Error ? err.message : String(err);
    this.notify();
  }

  // --- Controles ---
  /** Vuelve las dos cápsulas al estado precalentado (tick 200), sin perillas ni log. */
  async reset(): Promise<void> {
    this.running = false;
    const epoch = ++this.epoch;
    this.error = null;
    this.verification = null;
    this.replayUntil = null;
    this.loading = true;
    this.notify();
    try {
      const ready = await Promise.all(CAPSULE_IDS.map((id) => this.clients[id].init(WARM_URL)));
      if (epoch !== this.epoch) return;
      CAPSULE_IDS.forEach((id, i) => this.applyReady(id, ready[i]!));
      const r = ready[0]!;
      this.start = { tick: r.tick, storedHash: r.storedHash, hash200: r.hash200 };
      this.loading = false;
      this.notify();
    } catch (err) {
      // Un error de una época vieja (o de un coordinador descartado, cuyos workers se terminaron) no es de esta corrida.
      if (epoch === this.epoch && !this.disposed) this.fail(err);
    }
  }

  setRunning(running: boolean): void {
    if (this.loading || this.replayUntil !== null) return;
    this.running = running;
    this.notify();
    if (running && !this.looping) void this.loop(this.epoch);
  }

  setSpeed(index: number): void {
    this.speed = index;
    this.notify();
  }

  setStopAt(tick: number | null): void {
    this.stopAt = tick;
    this.notify();
  }

  private async loop(epoch: number): Promise<void> {
    this.looping = true;
    try {
      while (this.running && epoch === this.epoch) {
        if (this.stopAt !== null && this.tick >= this.stopAt) {
          this.running = false;
          this.notify();
          break;
        }
        const batches = await Promise.all(CAPSULE_IDS.map((id) => this.clients[id].advance()));
        if (epoch !== this.epoch) return;
        CAPSULE_IDS.forEach((id, i) => this.applyBatch(id, batches[i]!));
        if (batches[0]!.tick !== batches[1]!.tick) throw new Error(`Las cápsulas quedaron en ticks distintos (${batches[0]!.tick} y ${batches[1]!.tick})`);
        this.notify();
        const delay = SPEEDS[this.speed]?.delayMs ?? 0;
        if (delay > 0) await sleep(delay);
      }
    } catch (err) {
      if (epoch === this.epoch) this.fail(err);
    } finally {
      this.looping = false;
    }
  }

  /** Enciende `phase0Stimulus` en la cápsula (solo de ida): el worker lo registra antes del tick siguiente. */
  async setKnob(id: CapsuleId): Promise<void> {
    const epoch = this.epoch;
    try {
      const b = await this.clients[id].setKnob('phase0Stimulus', true);
      if (epoch !== this.epoch) return;
      // Solo perillas y log: los indicadores y la grilla llegan con los trimestres.
      this.views[id].knobs = b.knobs;
      this.views[id].log = b.log;
      this.notify();
    } catch (err) {
      this.fail(err);
    }
  }

  // --- Corridas ---
  /** Pausa, espera el trimestre en curso y arma el archivo con el hash del estado entero de cada cápsula. */
  async exportRun(): Promise<CaianiRunFile> {
    this.running = false;
    this.notify();
    while (this.looping) await sleep(50);
    if (!this.start) throw new Error('Las cápsulas no están cargadas');
    const runs = await Promise.all(CAPSULE_IDS.map((id) => this.clients[id].getRun()));
    if (runs[0]!.ticks !== runs[1]!.ticks) throw new Error('Las cápsulas no están en el mismo tick');
    return {
      format: RUN_FORMAT,
      version: CAIANI_RUN_VERSION,
      model: 'caiani2016',
      seed: 1,
      start: { warmFile: WARM_FILE_ID, ...this.start },
      capsules: runs.map((r, i) => ({ id: CAPSULE_IDS[i]!, log: r.log, ticks: r.ticks, finalStateHash: r.hash })),
    };
  }

  /** Reproduce la corrida desde el estado precalentado y compara el hash final de cada cápsula. */
  async importRun(run: CaianiRunFile): Promise<Verification> {
    this.running = false;
    while (this.looping) await sleep(50);
    const epoch = ++this.epoch;
    this.error = null;
    this.verification = null;
    this.replayUntil = run.capsules[0]!.ticks;
    for (const id of CAPSULE_IDS) {
      // La historia 1–200 queda; se descarta lo corrido después del 200.
      const v = this.views[id];
      const keep = v.series.tick.findIndex((t) => t > run.start.tick);
      if (keep >= 0) for (const k of Object.keys(v.series) as (keyof Series)[]) v.series[k].length = keep;
      v.tickMs = [];
      v.log = [];
      v.knobs = { phase0Stimulus: false };
    }
    this.notify();
    try {
      const batches = await Promise.all(
        run.capsules.map((c) =>
          this.clients[c.id].replay(WARM_URL, c.log, c.ticks, (ind, ms) => {
            if (epoch !== this.epoch) return;
            appendIndicators(this.views[c.id].series, [ind]);
            this.views[c.id].tickMs.push(ms);
            this.views[c.id].tick = ind.tick;
            this.notify();
          }),
        ),
      );
      if (epoch !== this.epoch) return null;
      const hashes = {} as Record<CapsuleId, string>;
      const mismatches: string[] = [];
      run.capsules.forEach((c, i) => {
        const b = batches[i]!;
        this.applySnapshot(c.id, b);
        hashes[c.id] = b.hash ?? '';
        if (b.hash !== c.finalStateHash) mismatches.push(`cápsula ${c.id}: esperado ${c.finalStateHash}, obtenido ${b.hash ?? '—'}`);
      });
      this.replayUntil = null;
      this.verification = mismatches.length === 0 ? { kind: 'verified', hashes } : { kind: 'mismatch', detail: mismatches.join('; ') };
      this.notify();
      return this.verification;
    } catch (err) {
      this.fail(err);
      return null;
    }
  }

  dispose(): void {
    this.disposed = true;
    this.epoch++;
    this.running = false;
    for (const id of CAPSULE_IDS) this.clients[id].terminate();
  }
}
