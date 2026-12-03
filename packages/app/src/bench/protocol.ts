/** Mensajes del arnés de medición de P6 (paso 3). */

export type BenchCapsule = 'A' | 'B';

export interface BenchRequest {
  capsule: BenchCapsule;
  /** URL del estado precalentado. */
  url: string;
  /** Trimestres a correr desde el 200. */
  ticks: number;
  /** Pausa entre trimestres, ms (paso 6b: deja que DevTools fuerce la recolección y lea el heap entre trimestres). */
  pauseMs?: number;
}

export interface BenchProgress {
  type: 'progress';
  capsule: BenchCapsule;
  tick: number;
  ms: number;
}

export interface BenchDone {
  type: 'done';
  capsule: BenchCapsule;
  storedHash: string;
  /** Tiempos de la carga, con la unidad en la clave. */
  timings: Record<string, number>;
  /** Ids de los eventos del tick (`CAIANI_TICK_EVENTS`), en orden. */
  eventIds: number[];
  /** ms de cada trimestre. */
  tickMs: number[];
  /** ms de cada evento de cada trimestre (mismo orden que `eventIds`). */
  eventMs: number[][];
  /** Hash del estado entero por tick. */
  hashes: Record<string, string>;
  /** ms de cada hash. */
  hashMs: Record<string, number>;
  /** Ventanas [inicio, fin] de cada trimestre y de cada hash (ms desde 1970: `performance.timeOrigin + now()`). */
  tickWindows: [number, number][];
  hashWindows: [number, number][];
}

export interface BenchError {
  type: 'error';
  capsule: BenchCapsule;
  message: string;
}

export type BenchToMain = BenchProgress | BenchDone | BenchError;
