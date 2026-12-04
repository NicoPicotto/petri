/**
 * Hash del estado del port (P6, aprobado por Nico el 2026-12-02): el mismo recorrido que `test/support/state-hash.ts` (el
 * de las réplicas de V4, V5 y P5: `state-hash`, `state-hash-200`), con el SHA-256 en JavaScript puro de `sha256.ts`, así da
 * el mismo resumen en Node, Chrome y Safari. Claves de los objetos ordenadas, `Map` y `Set` como listas, números finitos con
 * `JSON.stringify` (el algoritmo de ECMAScript, igual en todos los motores) y los no finitos como texto.
 * Que dé lo mismo que el de `node:crypto`: `test/caiani-hash.test.ts`. El registro de flujos (`FlowLog`, en columnas) escribe
 * su propio texto, el mismo que su arreglo de objetos (`test/caiani-flowlog.test.ts`).
 */
import { hasHashText } from './ledger';
import { Sha256 } from './sha256';

export function hashCaianiState(state: unknown): string {
  const h = new Sha256();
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
    if (hasHashText(v)) {
      // El registro de flujos en columnas (`FlowLog`) escribe el mismo texto que su arreglo de objetos.
      v.writeHashText(put);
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
  walk(state);
  h.update(buf.join(''));
  return h.digestHex();
}
