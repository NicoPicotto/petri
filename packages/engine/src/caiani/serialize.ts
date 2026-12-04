/**
 * Guardar y cargar el estado del port entre trimestres (P6: cápsulas precalentadas; aprobado por Nico el 2026-12-02).
 *
 * El estado guardado es el de **después** de un tick, con el estado del generador, en un sobre JSON:
 * - **sin `ledger.flowLog`** (se guarda vacío): el tick siguiente lo vacía en `beginPeriod` antes de leer nada, así que no
 *   cambia la dinámica. Sí cambia el hash: el estado cargado no da el hash del estado entero (el de P5, `state-hash-200`),
 *   sino el de lo guardado (`hashCaianiState` del estado cargado). Que la corrida siga igual lo verifica la herramienta del
 *   paso 2 de P6 (`reference/tools/p6-warm-replay.test.ts`: hash final idéntico al de las réplicas de P5);
 * - **los números que JSON no conserva** (Infinity, −Infinity, NaN y −0) van en `special`, con su ruta, y en el estado
 *   quedan como `null`; al cargar se reponen. Hoy, en el tick 200 de la semilla 1: 90 Infinity (`totalLoanSupply` y los
 *   rezagos 8 y 17 de los 10 bancos; `reference/p0/runs/p6/state-size-s1-t200.txt`).
 *
 * Lo que JSON rompería sin cambiar el hash da **error explícito** al guardar: claves con `undefined`, arreglos con huecos,
 * objetos que no son planos (clases, `Map`, `Set`, arreglos tipados) y objetos alcanzables por dos caminos (al cargar
 * quedarían dos copias, y cambiar una ya no cambiaría la otra).
 */
import type { RngState } from '../rng';
import { FlowLog } from './ledger';
import type { CaianiState } from './state';

export const CAIANI_STATE_FORMAT = 'petri-caiani-state';
export const CAIANI_STATE_VERSION = 1;

export type SpecialValue = 'Infinity' | '-Infinity' | 'NaN' | '-0';

export interface SpecialNumber {
  path: (string | number)[];
  value: SpecialValue;
}

export interface SerializedCaianiState {
  format: typeof CAIANI_STATE_FORMAT;
  version: typeof CAIANI_STATE_VERSION;
  /** `state.round` (el tick que terminó). */
  round: number;
  /** Estado del xoshiro128** (`Rng.toState()`) después de ese tick. */
  rng: RngState;
  special: SpecialNumber[];
  /** El estado sin `flowLog`, con `null` en lugar de los números de `special`. */
  state: unknown;
}

function specialOf(v: number): SpecialValue | null {
  if (Number.isNaN(v)) return 'NaN';
  if (v === Infinity) return 'Infinity';
  if (v === -Infinity) return '-Infinity';
  if (v === 0 && 1 / v < 0) return '-0';
  return null;
}

/** Copia plana del estado para JSON (ver el encabezado). No cambia `s`. */
export function serializeCaianiState(s: CaianiState, rng: RngState): SerializedCaianiState {
  const special: SpecialNumber[] = [];
  const seen = new WeakSet<object>();
  const path: (string | number)[] = [];
  const where = () => path.map((p) => (typeof p === 'number' ? `[${p}]` : `.${p}`)).join('');
  const copy = (v: unknown): unknown => {
    if (typeof v === 'number') {
      const sp = specialOf(v);
      if (sp === null) return v;
      special.push({ path: [...path], value: sp });
      return null;
    }
    if (v === null || typeof v === 'string' || typeof v === 'boolean') return v;
    if (typeof v !== 'object') throw new Error(`estado: valor no serializable (${typeof v}) en $${where()}`);
    if (seen.has(v)) throw new Error(`estado: objeto alcanzable por dos caminos en $${where()}`);
    seen.add(v);
    if (Array.isArray(v)) {
      if (Object.getPrototypeOf(v) !== Array.prototype) throw new Error(`estado: arreglo no plano en $${where()}`);
      const out = new Array<unknown>(v.length);
      for (let i = 0; i < v.length; i++) {
        if (!(i in v)) throw new Error(`estado: arreglo con hueco en $${where()}[${i}]`);
        path.push(i);
        out[i] = copy(v[i]);
        path.pop();
      }
      return out;
    }
    const proto = Object.getPrototypeOf(v);
    if (proto !== Object.prototype && proto !== null) throw new Error(`estado: objeto no plano en $${where()}`);
    const out: Record<string, unknown> = {};
    for (const k of Object.keys(v)) {
      const x = (v as Record<string, unknown>)[k];
      if (x === undefined) throw new Error(`estado: clave con undefined en $${where()}.${k}`);
      path.push(k);
      out[k] = copy(x);
      path.pop();
    }
    return out;
  };
  const stripped = { ...s, ledger: { ...s.ledger, flowLog: [] } };
  // El objeto del ledger y su `flowLog` son nuevos: el recorrido ve igual todo lo demás del estado original.
  const state = copy(stripped);
  return { format: CAIANI_STATE_FORMAT, version: CAIANI_STATE_VERSION, round: s.round, rng: [...rng], special, state };
}

const SPECIAL_NUMBER: Record<SpecialValue, number> = { Infinity: Infinity, '-Infinity': -Infinity, NaN: NaN, '-0': -0 };

/**
 * Estado y generador a partir del sobre (ya leído con `JSON.parse`). Usa el objeto `state` del sobre (no lo copia). Repone
 * los números de `special`; cada ruta tiene que llevar a un `null`.
 */
export function deserializeCaianiState(x: SerializedCaianiState): { state: CaianiState; rng: RngState } {
  if (x.format !== CAIANI_STATE_FORMAT) throw new Error(`no es un estado del port (format = ${String(x.format)})`);
  if (x.version !== CAIANI_STATE_VERSION) throw new Error(`versión del estado no soportada: ${String(x.version)}`);
  const state = x.state as CaianiState;
  for (const { path, value } of x.special) {
    if (path.length === 0) throw new Error('special: ruta vacía');
    let parent: unknown = state;
    for (const p of path.slice(0, -1)) parent = (parent as Record<string | number, unknown>)[p];
    const last = path[path.length - 1]!;
    const holder = parent as Record<string | number, unknown>;
    if (holder?.[last] !== null) throw new Error(`special: la ruta ${JSON.stringify(path)} no lleva a un null`);
    const n = SPECIAL_NUMBER[value];
    if (n === undefined) throw new Error(`special: valor desconocido ${String(value)}`);
    holder[last] = n;
  }
  if (state.round !== x.round) throw new Error(`el estado dice ronda ${state.round} y el sobre ${x.round}`);
  // El registro de flujos se guarda vacío (`[]`): al cargar es un `FlowLog` vacío (mismo hash: `[]`).
  const log = (state.ledger as unknown as { flowLog: unknown }).flowLog;
  if (!Array.isArray(log) || log.length !== 0) throw new Error('el estado guardado tiene que traer flowLog vacío');
  state.ledger.flowLog = new FlowLog();
  if (!Array.isArray(x.rng) || x.rng.length !== 4) throw new Error('rng: se esperaban 4 enteros');
  return { state, rng: [x.rng[0], x.rng[1], x.rng[2], x.rng[3]] };
}
