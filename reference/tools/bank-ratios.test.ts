/**
 * Ratio de capital de cada banco por tick en el port, modo PRNG (P4, pedido de Nico del 2026-11-17: rachas de bancos zombi).
 * Corre una semilla con `caianiTick` y escribe, después del evento 0 de cada tick (el ratio que leen los eventos 6 y 28), el
 * `capitalRatio` de los 10 bancos (en el orden de creación, como las columnas de banksCapitalRatio1.csv del .jar). NaN e
 * ±Infinity se escriben como texto. Si un evento tira error, lo anota y para. Análisis: bank-streaks.py.
 * Correr desde packages/engine: SEED=1 TICKS=400 npx vitest run -c ../../reference/tools/vitest.tools.config.ts bank-ratios
 * Salida: reference/p0/runs/oracle/bank-ratios-s<SEED>.tsv
 */
import { it } from 'vitest';
import { appendFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import * as C from '../../packages/engine/src/caiani';
import { Rng } from '../../packages/engine/src/rng';

const ORACLE = fileURLToPath(new URL('../p0/runs/oracle/', import.meta.url));
const SEED = Number(process.env.SEED ?? 1);
const TICKS = Number(process.env.TICKS ?? 400);

it('ratio de capital de los bancos por tick', async () => {
  const out = `${ORACLE}bank-ratios-s${SEED}.tsv`;
  const rng = new C.PrngCaianiRng(Rng.fromSeed(SEED));
  const s = C.initialize(rng);
  writeFileSync(out, ['tick', ...s.banks.map((b) => `b${b.id}`), 'error'].join('\t') + '\n');
  for (let t = 1; t <= TICKS; t++) {
    let row: string[] = [];
    try {
      C.caianiTick(s, rng, { afterEvent: (id) => (id === 0 ? (row = s.banks.map((b) => String(b.capitalRatio))) : undefined) });
      appendFileSync(out, [t, ...row, ''].join('\t') + '\n');
    } catch (err) {
      appendFileSync(out, [t, ...row, `ERROR ${(err as Error).message.slice(0, 200)}`].join('\t') + '\n');
      break;
    }
    await new Promise<void>((resolve) => setImmediate(resolve));
  }
}, 86_400_000);
