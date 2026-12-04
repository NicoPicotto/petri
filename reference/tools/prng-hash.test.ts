/**
 * Hash del estado del port en modo PRNG (pedido de Nico, 2026-11-16: obligatorio antes y después de los cambios del paso 3
 * de d1). Inicializa con una semilla, corre ticks enteros (eventos 0–37, 74 y los bloques del 75) con el generador del
 * port (`PrngCaianiRng`, sin registrador de decisiones ni oráculo) y guarda un hash SHA-256 del estado entero después de
 * cada evento en los primeros EVENT_TICKS ticks y al final de cada tick en los demás. Si un evento tira error, lo anota y para. Solo lee el motor.
 * Correr desde packages/engine:
 *   TAG=antes SEED=1 TICKS=20 EVENT_TICKS=2 npx vitest run -c ../../reference/tools/vitest.tools.config.ts prng-hash
 * Salida: reference/p0/runs/oracle/prng-hash-<TAG>.tsv; comparar dos con `diff`.
 * ENGINE=<carpeta src de otro motor> carga el motor desde ahí (p. ej. el de HEAD extraído con `git archive`, para la línea
 * de base "antes" cuando el árbol de trabajo ya cambió). Cada tick abre un período (`beginPeriod`), como el bucle real:
 * sin eso el registro de flujos crece sin límite.
 */
import { it } from 'vitest';
import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ENGINE = process.env.ENGINE ?? fileURLToPath(new URL('../../packages/engine/src/', import.meta.url));
const C: typeof import('../../packages/engine/src/caiani') = await import(pathToFileURL(`${ENGINE}/caiani/index.ts`).href);
const { Rng }: typeof import('../../packages/engine/src/rng') = await import(pathToFileURL(`${ENGINE}/rng.ts`).href);
type C = typeof C;
declare namespace C {
  type CaianiState = import('../../packages/engine/src/caiani').CaianiState;
  type CaianiRng = import('../../packages/engine/src/caiani').CaianiRng;
}

const ORACLE = fileURLToPath(new URL('../p0/runs/oracle/', import.meta.url));
const TAG = process.env.TAG ?? 'sin-etiqueta';
const SEEDS = (process.env.SEED ?? '1').split(',').map(Number);
const TICKS = Number(process.env.TICKS ?? 20);
/** Ticks con hash después de cada evento; en los demás, uno al final del tick (hashear el estado entero tarda ~2 s). */
const EVENT_TICKS = Number(process.env.EVENT_TICKS ?? 2);

// Desde el 2026-11-17 (P4) la lista de eventos sale del motor (`CAIANI_TICK_EVENTS`, `caianiTick`; antes era una copia acá).
// Los ticks con hash por evento recorren la lista; los demás corren con `caianiTick` (así se prueban los dos caminos).
// Un motor anterior (ENGINE) sin `caiani/tick.ts` ya no corre con esta versión.

/**
 * Hash del estado: recorrido en orden (claves de objetos ordenadas, `Map` y `Set` como listas), alimentando el hash de a
 * pedazos (el JSON entero del estado supera el largo máximo de un string después de algunos ticks: el registro de flujos
 * crece). Los números no finitos se escriben como texto.
 */
function hashState(s: C.CaianiState): string {
  const h = createHash('sha256');
  const seen = new WeakSet<object>();
  let buf: string[] = [];
  let len = 0;
  const put = (x: string) => {
    buf.push(x);
    len += x.length;
    if (len > 1 << 20) {
      h.update(buf.join(''));
      buf = [];
      len = 0;
    }
  };
  const walk = (v: unknown): void => {
    if (typeof (v as { writeHashText?: unknown } | null)?.writeHashText === 'function') {
      // Registro de flujos en columnas (`FlowLog`, P6 6b): escribe el mismo texto que su arreglo de objetos.
      (v as { writeHashText: (put: (x: string) => void) => void }).writeHashText(put);
    } else if (v instanceof Map) {
      put('M[');
      for (const [k, x] of v) {
        walk(k);
        put(':');
        walk(x);
        put(',');
      }
      put(']');
    } else if (v instanceof Set) {
      put('S[');
      for (const x of v) {
        walk(x);
        put(',');
      }
      put(']');
    } else if (Array.isArray(v)) {
      put('[');
      for (const x of v) {
        walk(x);
        put(',');
      }
      put(']');
    } else if (v && typeof v === 'object') {
      if (seen.has(v)) {
        put('<ciclo>');
        return;
      }
      seen.add(v);
      put('{');
      for (const k of Object.keys(v).sort()) {
        put(JSON.stringify(k));
        put(':');
        walk((v as Record<string, unknown>)[k]);
        put(',');
      }
      put('}');
      seen.delete(v);
    } else if (typeof v === 'number') {
      put(Number.isFinite(v) ? JSON.stringify(v) : String(v));
    } else {
      put(JSON.stringify(v) ?? 'undefined');
    }
  };
  walk(s);
  h.update(buf.join(''));
  return h.digest('hex').slice(0, 16);
}

it('hash del estado del port en modo PRNG, por evento', async () => {
  const rows: string[] = ['semilla\ttick\tevento\thash'];
  for (const seed of SEEDS) {
    const rng = new C.PrngCaianiRng(Rng.fromSeed(seed));
    const s = C.initialize(rng);
    rows.push(`${seed}\t0\tinit\t${hashState(s)}`);
    let stop = false;
    for (let t = 1; t <= TICKS && !stop; t++) {
      if (t <= EVENT_TICKS) {
        s.round = t;
        C.beginPeriod(s.ledger);
        for (const ev of C.CAIANI_TICK_EVENTS) {
          try {
            ev.run(s, rng);
          } catch (err) {
            rows.push(`${seed}\t${t}\t${ev.id}\tERROR ${(err as Error).message.slice(0, 160)}`);
            stop = true;
            break;
          }
          rows.push(`${seed}\t${t}\t${ev.id}\t${hashState(s)}`);
          // Cede una macrotarea por evento: un test que corre minutos sin ceder deja sin respuesta las llamadas de vitest al
          // proceso principal ("Timeout calling onTaskUpdate", código de salida 1; diagnóstico del 2026-11-17).
          await new Promise<void>((resolve) => setImmediate(resolve));
        }
      } else {
        try {
          C.caianiTick(s, rng);
        } catch (err) {
          rows.push(`${seed}\t${t}\t?\tERROR ${(err as Error).message.slice(0, 160)}`);
          stop = true;
        }
        if (s.round !== t) throw new Error(`caianiTick dejó la ronda en ${s.round}, se esperaba ${t}`);
        await new Promise<void>((resolve) => setImmediate(resolve));
      }
      if (!stop && t > EVENT_TICKS) rows.push(`${seed}\t${t}\tfin\t${hashState(s)}`);
    }
  }
  writeFileSync(`${ORACLE}prng-hash-${TAG}.tsv`, rows.join('\n') + '\n');
}, 3_600_000);
