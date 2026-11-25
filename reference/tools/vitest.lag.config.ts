// Configuración de vitest para diagnosticar el "Timeout calling onTaskUpdate" (reference/tools/loop-lag.setup.ts): la del
// motor más (1) el archivo de configuración que anota, en el worker, el retraso del bucle de eventos y el principio y fin de
// cada test, y (2) un reporter que anota el retraso del bucle en el proceso principal (los reporters corren ahí). Salida en
// LOOP_LAG_FILE (worker) y LOOP_LAG_FILE.main (principal). Correr desde packages/engine:
//   LOOP_LAG_FILE=<archivo> PETRI_V3=full V3_TICKS=300 npx vitest run -c ../../reference/tools/vitest.lag.config.ts test/caiani-v3.test.ts
import { appendFileSync } from 'node:fs';
import { mergeConfig } from 'vitest/config';
import base from '../../packages/engine/vitest.config';

const out = process.env.LOOP_LAG_FILE ? `${process.env.LOOP_LAG_FILE}.main` : undefined;
const log = (s: string) => {
  if (out) appendFileSync(out, `${new Date().toISOString().slice(11, 23)} ${s}\n`);
};
let consoleBytes = 0;
let consoleLogs = 0;
const mainLag = {
  onInit() {
    let last = Date.now();
    const t = setInterval(() => {
      const now = Date.now();
      const lag = now - last - 1000;
      if (lag > 2000) log(`principal trabado ${lag} ms (logs recibidos hasta acá: ${consoleLogs}, ${(consoleBytes / 1e6).toFixed(1)} MB)`);
      last = now;
    }, 1000);
    t.unref();
  },
  onUserConsoleLog(l: { content: string }) {
    consoleLogs++;
    consoleBytes += l.content.length;
  },
  onFinished() {
    log(`fin: ${consoleLogs} logs de consola, ${(consoleBytes / 1e6).toFixed(1)} MB`);
  },
};

export default mergeConfig(base, {
  test: {
    root: `${__dirname}/../../packages/engine`,
    setupFiles: [`${__dirname}/loop-lag.setup.ts`],
    reporters: ['default', mainLag],
  },
});
