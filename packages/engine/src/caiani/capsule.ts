/**
 * Una cápsula del port en la app (P6, paso 4; plan aprobado por Nico el 2026-12-02): el estado, el generador, las perillas y
 * su log. La usa el worker de cada cápsula (packages/app/src/worker/caiani.worker.ts); vive en el motor para poder
 * testearla en Node (`test/caiani-capsule.test.ts`). Sin reglas nuevas: avanzar es `advanceCaiani` con el log.
 * - El log es la fuente de verdad: un cambio pedido cuando la cápsula terminó el tick t queda con `tick = t + 1` (se aplica
 *   antes del tick t + 1; semántica de knobs.ts).
 * - Reproducir una corrida: cápsula nueva desde el mismo estado de partida, `loadLog(log)` y avanzar hasta el tick final.
 */
import { Rng, type RngState } from '../rng';
import { hashCaianiState } from './hash';
import { caianiIndicators, householdStatus, type CaianiIndicators } from './indicators';
import {
  CAIANI_DEFAULT_KNOBS,
  advanceCaiani,
  validateCaianiKnobLog,
  type CaianiKnobChange,
  type CaianiKnobName,
  type CaianiKnobs,
} from './knobs';
import { caianiReports } from './reports';
import { PrngCaianiRng } from './rng';
import type { CaianiState } from './state';
import type { TickHooks } from './tick';
import { loadCaianiWarm, type CaianiWarmFile } from './warm';

export class CaianiCapsule {
  /** Tick del estado de partida (200 con el archivo precalentado). */
  readonly startTick: number;
  private readonly rng: PrngCaianiRng;
  private entries: CaianiKnobChange[] = [];
  private current: CaianiKnobs = { ...CAIANI_DEFAULT_KNOBS };

  constructor(
    readonly state: CaianiState,
    rng: RngState,
  ) {
    this.startTick = state.round;
    this.rng = new PrngCaianiRng(new Rng(rng));
  }

  /** Desde el archivo precalentado (ya leído con `JSON.parse`): controla `storedHash` al cargar. */
  static fromWarm(file: CaianiWarmFile): CaianiCapsule {
    const { state, rng } = loadCaianiWarm(file);
    return new CaianiCapsule(state, rng);
  }

  /** Último tick terminado. */
  get tick(): number {
    return this.state.round;
  }

  get knobs(): CaianiKnobs {
    return { ...this.current };
  }

  get log(): CaianiKnobChange[] {
    return this.entries.map((c) => ({ ...c }));
  }

  /**
   * Mueve una perilla: queda en el log con el tick siguiente. Devuelve el cambio, o `null` si la perilla ya tenía ese valor.
   * Error explícito si el cambio no es válido (p. ej. apagar `phase0Stimulus`, que es solo de ida en la v1).
   */
  setKnob(knob: CaianiKnobName, value: boolean): CaianiKnobChange | null {
    if (this.current[knob] === value) return null;
    const change: CaianiKnobChange = { tick: this.tick + 1, knob, from: this.current[knob], to: value };
    this.current = validateCaianiKnobLog([...this.entries, change], this.startTick);
    this.entries.push(change);
    return { ...change };
  }

  /** Carga el log de una corrida para reproducirla. Solo antes de avanzar. */
  loadLog(log: readonly CaianiKnobChange[]): void {
    if (this.tick !== this.startTick || this.entries.length > 0) throw new Error('loadLog: la cápsula ya avanzó o tiene log');
    validateCaianiKnobLog(log, this.startTick);
    this.entries = log.map((c) => ({ ...c }));
    // Las perillas vigentes se actualizan a medida que se avanza (ver `advance`).
  }

  /** Corre el tick siguiente y devuelve sus indicadores (calculados después del evento 37, como las réplicas). */
  advance(hooks: TickHooks = {}): CaianiIndicators {
    let indicators: CaianiIndicators | null = null;
    const t = advanceCaiani(this.state, this.rng, this.entries, {
      afterEvent: (id, s) => {
        if (id === 37) indicators = caianiIndicators(s, caianiReports(s));
        hooks.afterEvent?.(id, s);
      },
    });
    for (const c of this.entries) if (c.tick === t) this.current = { ...this.current, [c.knob]: c.to };
    if (!indicators) throw new Error(`tick ${t}: no se calcularon los indicadores`);
    return indicators;
  }

  /** Hash del estado entero (el de las réplicas de P5). */
  hash(): string {
    return hashCaianiState(this.state);
  }

  /** Estado de cada hogar para la grilla (un byte por hogar; `HOUSEHOLD_STATUS`). */
  householdStatus(): Uint8Array {
    return householdStatus(this.state, new Uint8Array(this.state.households.length));
  }
}
