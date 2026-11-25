/**
 * Diagnóstico del "Timeout calling onTaskUpdate" de vitest (pedido de Nico, 2026-11-17: el código de salida 1 con todos los
 * tests en verde). Archivo de configuración de vitest (`--setupFiles`) que anota, en el worker, el principio y el fin de cada
 * test y cada vez que el bucle de eventos estuvo trabado más de 2 s (un temporizador de 1 s que llega tarde). Salida en el
 * archivo de LOOP_LAG_FILE. No toca los tests.
 * Uso (desde packages/engine):
 *   LOOP_LAG_FILE=<archivo> PETRI_V3=full V3_TICKS=300 npx vitest run test/caiani-v3.test.ts --setupFiles ../../reference/tools/loop-lag.setup.ts
 */
import { appendFileSync } from 'node:fs';
import { afterEach, beforeEach } from 'vitest';

const out = process.env.LOOP_LAG_FILE;
const stamp = () => new Date().toISOString().slice(11, 23);
const log = (s: string) => {
  if (out) appendFileSync(out, `${stamp()} ${s}\n`);
};
let current = '(fuera de un test)';
beforeEach((ctx) => {
  current = ctx.task.name;
  log(`empieza: ${current}`);
});
afterEach((ctx) => {
  log(`termina: ${ctx.task.name}`);
  current = '(entre tests)';
});
let last = Date.now();
const timer = setInterval(() => {
  const now = Date.now();
  const lag = now - last - 1000;
  if (lag > 2000) log(`bucle trabado ${lag} ms; en: ${current}`);
  last = now;
}, 1000);
timer.unref();
