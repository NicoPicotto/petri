/**
 * Mensajes entre el hilo principal y el worker de una cápsula del port (P6, paso 4).
 *
 * Todo pedido lleva un `requestId` y recibe exactamente una respuesta final con ese id (`ready`, `batch`, `run` o
 * `error`). Durante `replay`, el worker manda además un `progress` por trimestre (no cierra el pedido).
 */
import type { CaianiIndicators, CaianiKnobChange, CaianiKnobName, CaianiKnobs } from '@petri/engine/caiani';

export type CaianiMainToWorker =
  | { type: 'init'; requestId: number; warmUrl: string }
  | { type: 'advance'; requestId: number }
  | { type: 'setKnob'; requestId: number; knob: CaianiKnobName; value: boolean }
  | { type: 'replay'; requestId: number; warmUrl: string; log: CaianiKnobChange[]; untilTick: number }
  | { type: 'getRun'; requestId: number };

/** Lo que la vista necesita de la cápsula después de un pedido. */
export interface CapsuleSnapshot {
  /** Último tick terminado (ronda de JMAB). */
  tick: number;
  /** Un byte por hogar (`HOUSEHOLD_STATUS`). Transferible. */
  status: Uint8Array;
  knobs: CaianiKnobs;
  /** Log completo de la cápsula. El tick de cada entrada lo pone el worker. */
  log: CaianiKnobChange[];
}

export interface ReadyMessage extends CapsuleSnapshot {
  type: 'ready';
  requestId: number;
  /** Indicadores de los ticks 1–200 del archivo precalentado (solo para los gráficos). */
  history: CaianiIndicators[];
  /** Hash de lo guardado en el archivo precalentado (controlado al cargar). */
  storedHash: string;
  /** Hash del tick 200 del archivo (el de P5). */
  hash200: string;
  /** ms de descarga, descompresión, `JSON.parse` y carga con el control del hash. */
  loadMs: number;
}

export interface BatchMessage extends CapsuleSnapshot {
  type: 'batch';
  requestId: number;
  /** Indicadores de cada tick avanzado en este pedido, en orden (vacío si no avanzó). */
  indicators: CaianiIndicators[];
  /** ms de cada tick avanzado. */
  tickMs: number[];
  /** Solo en la respuesta a `replay`: hash del estado entero al final. */
  hash?: string;
}

export interface ProgressMessage {
  type: 'progress';
  requestId: number;
  indicators: CaianiIndicators;
  tickMs: number;
}

export interface RunMessage {
  type: 'run';
  requestId: number;
  log: CaianiKnobChange[];
  ticks: number;
  hash: string;
}

export interface ErrorMessage {
  type: 'error';
  requestId: number;
  message: string;
}

export type CaianiWorkerToMain = ReadyMessage | BatchMessage | ProgressMessage | RunMessage | ErrorMessage;
