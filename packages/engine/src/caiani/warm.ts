/**
 * Archivo del estado precalentado (P6; formato aprobado por Nico el 2026-12-02): el estado del port después del tick 200
 * de una corrida verificada (semilla 1 de P5), para que las cápsulas de la app arranquen ahí. Lo genera
 * `scripts/make-warm-caiani.ts`; vive en `packages/app/public/warm/` (en git, decisión de Nico) comprimido con gzip.
 *
 * Controles:
 * - `hash200`: hash del estado **entero** en el tick 200 (con `flowLog`), el de `state-hash-200` de P5. El generador falla
 *   si no coincide. No se puede recalcular desde el archivo (no guarda `flowLog`): se recalcula corriendo el generador con
 *   `--check` (~5 min);
 * - `storedHash`: hash de lo guardado (el estado cargado, sin `flowLog`). `loadCaianiWarm` lo controla al cargar;
 * - `expected`: hashes del estado entero después de los ticks 201 y 202. A, siguiendo la corrida del generador sin
 *   guardar; B (con `phase0Stimulus` antes del 201), desde una copia cargada del archivo. El test lento
 *   (`test/caiani-warm.slow.test.ts`) los compara: si el motor cambia la dinámica, el archivo quedó desactualizado.
 */
import { hashCaianiState } from './hash';
import type { CaianiIndicators } from './indicators';
import type { CaianiKnobChange } from './knobs';
import { deserializeCaianiState, type SerializedCaianiState } from './serialize';
import type { RngState } from '../rng';
import type { CaianiState } from './state';

export const CAIANI_WARM_FORMAT = 'petri-caiani-warm';
export const CAIANI_WARM_VERSION = 1;

export interface CaianiWarmFile {
  format: typeof CAIANI_WARM_FORMAT;
  version: typeof CAIANI_WARM_VERSION;
  model: 'caiani2016';
  seed: number;
  /** Tick del estado guardado (`state.round`). */
  tick: number;
  createdWith: { commit: string; uncommittedChanges: boolean };
  control: {
    hash200: string;
    hash200Source: string;
    storedHash: string;
    expected: {
      A: Record<string, string>;
      B: { log: CaianiKnobChange[]; hashes: Record<string, string> };
    };
  };
  /** Indicadores de los ticks 1 a `tick`, de la corrida del generador (solo para los gráficos; no entran al estado). */
  history: CaianiIndicators[];
  snapshot: SerializedCaianiState;
}

/**
 * Carga el archivo (ya leído con `JSON.parse`; usa sus objetos, no los copia) y controla `storedHash`. Error explícito si
 * el formato no es este o si el hash no coincide.
 */
export function loadCaianiWarm(file: CaianiWarmFile): { state: CaianiState; rng: RngState; storedHash: string } {
  if (file.format !== CAIANI_WARM_FORMAT) throw new Error(`no es un archivo precalentado del port (format = ${String(file.format)})`);
  if (file.version !== CAIANI_WARM_VERSION) throw new Error(`versión del archivo precalentado no soportada: ${String(file.version)}`);
  const { state, rng } = deserializeCaianiState(file.snapshot);
  if (state.round !== file.tick) throw new Error(`el archivo dice tick ${file.tick} y el estado ronda ${state.round}`);
  const storedHash = hashCaianiState(state);
  if (storedHash !== file.control.storedHash) {
    throw new Error(`hash del estado precalentado: ${storedHash}, se esperaba ${file.control.storedHash}`);
  }
  return { state, rng, storedHash };
}
