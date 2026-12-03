/**
 * Perillas del port en la app y su log (P6, aprobado por Nico el 2026-12-02). Sin reglas nuevas: la única perilla es la
 * del criterio de la Fase 0 sobre el port (escenario B de P5; plan-port-caiani.md, sec. 7):
 * - **`phase0Stimulus`** (G1 + F-b): empleo público 1.360 → 1.632 (+20%) financiado con el adelanto del BC al Tesoro por
 *   el gasto extra (extensión F-b, `treasuryAdvanceLaborThreshold` = 1.360; reglas-caiani.md, sec. 42). Son los mismos
 *   cambios, en el mismo orden, que `p5Knobs` de `reference/tools/port-v4.test.ts` en el escenario B.
 * - **Solo de ida en la v1** (Nico, 2026-12-02): se enciende una vez y no se apaga (apagarla no está validado).
 *
 * Semántica del log (la de `knobs.tsv` de P5): un cambio con `tick = t` se aplica **antes del tick t**, es decir, sobre el
 * estado que terminó el tick t − 1 (`state.round = t − 1`).
 */
import type { CaianiRng } from './rng';
import type { RuleParams } from './params';
import type { CaianiState } from './state';
import { caianiTick, type TickHooks } from './tick';

export type CaianiKnobName = 'phase0Stimulus';

export interface CaianiKnobs {
  phase0Stimulus: boolean;
}

export const CAIANI_DEFAULT_KNOBS: Readonly<CaianiKnobs> = { phase0Stimulus: false };

/** Un movimiento de perilla: tick (se aplica antes de ese tick), perilla, valor anterior y nuevo. */
export interface CaianiKnobChange {
  tick: number;
  knob: CaianiKnobName;
  from: boolean;
  to: boolean;
}

/** Cambios de reglas de `phase0Stimulus` (escenario B de P5). */
export const PHASE0_STIMULUS_RULES: Readonly<Pick<RuleParams, 'governmentLaborDemand' | 'treasuryAdvanceLaborThreshold'>> = {
  governmentLaborDemand: 1632,
  treasuryAdvanceLaborThreshold: 1360,
};

/**
 * Controla un log: ordenado por tick, cada `from` igual al valor vigente, solo perillas conocidas, `phase0Stimulus` solo de
 * apagada a encendida (una vez) y cada tick posterior a `afterRound` (la ronda del estado de partida).
 */
export function validateCaianiKnobLog(log: readonly CaianiKnobChange[], afterRound: number, initial: CaianiKnobs = CAIANI_DEFAULT_KNOBS): CaianiKnobs {
  const knobs = { ...initial };
  let last = afterRound + 1;
  for (const [i, c] of log.entries()) {
    if (!Number.isInteger(c.tick) || c.tick < last) throw new Error(`log ${i}: tick ${c.tick} fuera de orden (mínimo ${last})`);
    last = c.tick;
    if (c.knob !== 'phase0Stimulus') throw new Error(`log ${i}: perilla desconocida ${String(c.knob)}`);
    if (c.from !== knobs.phase0Stimulus) throw new Error(`log ${i}: from = ${c.from}, pero la perilla vale ${knobs.phase0Stimulus}`);
    if (!(c.from === false && c.to === true)) throw new Error(`log ${i}: phase0Stimulus es solo de ida (false → true)`);
    knobs.phase0Stimulus = c.to;
  }
  return knobs;
}

/** Aplica un cambio al estado (reemplaza `s.rules` por una copia, como la herramienta de P5). */
export function applyCaianiKnobChange(s: CaianiState, c: CaianiKnobChange): void {
  if (c.knob !== 'phase0Stimulus' || c.to !== true) throw new Error(`cambio no soportado: ${JSON.stringify(c)}`);
  s.rules = { ...s.rules, ...PHASE0_STIMULUS_RULES };
}

/**
 * Corre el tick `s.round + 1`: antes, aplica los cambios del log con ese tick. El log tiene que estar validado
 * (`validateCaianiKnobLog`). Devuelve el tick que corrió.
 */
export function advanceCaiani(s: CaianiState, rng: CaianiRng, log: readonly CaianiKnobChange[], hooks: TickHooks = {}): number {
  const t = s.round + 1;
  for (const c of log) if (c.tick === t) applyCaianiKnobChange(s, c);
  caianiTick(s, rng, hooks);
  return t;
}
