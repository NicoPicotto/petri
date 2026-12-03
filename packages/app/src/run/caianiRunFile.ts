/**
 * Archivo de corrida del port, versión 3 (P6): semilla + estado de partida + log, por cápsula.
 *
 * ```json
 * { "format": "petri-run", "version": 3, "model": "caiani2016", "seed": 1,
 *   "start": { "warmFile": "caiani-s1-t200", "tick": 200, "storedHash": "7a9d…", "hash200": "58a8…" },
 *   "capsules": [ { "id": "A", "log": [], "ticks": 400, "finalStateHash": "3757…" },
 *                 { "id": "B", "log": [{ "tick": 201, "knob": "phase0Stimulus", "from": false, "to": true }],
 *                   "ticks": 400, "finalStateHash": "5183…" } ] }
 * ```
 * - `ticks`: último tick terminado (ronda de JMAB, absoluta: la corrida arranca en el 200).
 * - Un cambio del log con `tick = t` se aplica antes del tick t.
 * - `finalStateHash`: hash del estado entero (el de las réplicas de P5, `state-hash`).
 * - Al importar, cada cápsula arranca del estado precalentado (no rehace los 200 trimestres), aplica el log hasta `ticks` y
 *   compara el hash. `start.storedHash` tiene que ser el del archivo precalentado que tiene la app.
 * - Las corridas de la Fase 0 (versiones 1 y 2) se rechazan: se abren con la versión etiquetada `fase0-app`.
 */
import { validateCaianiKnobLog, type CaianiKnobChange } from '@petri/engine/caiani';

export const RUN_FORMAT = 'petri-run';
export const CAIANI_RUN_VERSION = 3;
export const WARM_FILE_ID = 'caiani-s1-t200';
export const WARM_URL = `/warm/${WARM_FILE_ID}.json.gz`;

export type CapsuleId = 'A' | 'B';

export interface CaianiCapsuleRun {
  id: CapsuleId;
  log: CaianiKnobChange[];
  ticks: number;
  finalStateHash: string;
}

export interface CaianiRunFile {
  format: typeof RUN_FORMAT;
  version: typeof CAIANI_RUN_VERSION;
  model: 'caiani2016';
  seed: number;
  start: { warmFile: string; tick: number; storedHash: string; hash200: string };
  capsules: CaianiCapsuleRun[];
}

function fail(msg: string): never {
  throw new Error(`Archivo de corrida inválido: ${msg}`);
}

/** Valida un archivo leído con `JSON.parse` contra el estado de partida que tiene la app. */
export function parseCaianiRunFile(raw: unknown, start: { storedHash: string; tick: number }): CaianiRunFile {
  if (!raw || typeof raw !== 'object') fail('no es un objeto');
  const r = raw as Record<string, unknown>;
  if (r.format !== RUN_FORMAT) fail(`format = ${String(r.format)}`);
  if (r.version === 1 || r.version === 2 || r.phase === 0) {
    throw new Error('Es una corrida de la Fase 0 (versión 1 o 2): se abre con la versión de la app etiquetada fase0-app.');
  }
  if (r.version !== CAIANI_RUN_VERSION) fail(`versión ${String(r.version)} no soportada`);
  if (r.model !== 'caiani2016') fail(`modelo ${String(r.model)}`);
  if (r.seed !== 1) fail(`semilla ${String(r.seed)}: la v1 solo tiene el estado precalentado de la semilla 1`);
  const s = r.start as CaianiRunFile['start'] | undefined;
  if (!s || s.warmFile !== WARM_FILE_ID || s.tick !== start.tick) fail('estado de partida desconocido');
  if (s.storedHash !== start.storedHash) {
    fail(`el estado de partida de la corrida (${s.storedHash}) no es el que tiene la app (${start.storedHash})`);
  }
  const caps = r.capsules as CaianiCapsuleRun[] | undefined;
  if (!Array.isArray(caps) || caps.length !== 2 || caps[0]?.id !== 'A' || caps[1]?.id !== 'B') fail('se esperaban las cápsulas A y B');
  for (const c of caps) {
    if (!Number.isInteger(c.ticks) || c.ticks < start.tick) fail(`cápsula ${c.id}: ticks = ${String(c.ticks)}`);
    if (typeof c.finalStateHash !== 'string' || !/^[0-9a-f]{64}$/.test(c.finalStateHash)) fail(`cápsula ${c.id}: hash inválido`);
    if (!Array.isArray(c.log)) fail(`cápsula ${c.id}: log inválido`);
    try {
      validateCaianiKnobLog(c.log, start.tick);
    } catch (err) {
      fail(`cápsula ${c.id}: ${err instanceof Error ? err.message : String(err)}`);
    }
    if (c.log.some((x) => x.tick > c.ticks)) fail(`cápsula ${c.id}: hay cambios del log después del tick final`);
  }
  if (caps[0]!.ticks !== caps[1]!.ticks) fail('las cápsulas terminan en ticks distintos');
  return raw as CaianiRunFile;
}

/** Descarga el archivo de corrida (`petri-caiani-s1-t<tick>.json`). */
export function downloadCaianiRunFile(run: CaianiRunFile): void {
  const blob = new Blob([JSON.stringify(run, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `petri-caiani-s${run.seed}-t${run.capsules[0]?.ticks ?? 0}.json`;
  a.click();
  URL.revokeObjectURL(url);
}
