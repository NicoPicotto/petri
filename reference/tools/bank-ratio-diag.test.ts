/**
 * Diagnóstico del corte de la semilla 2 en la prueba de humo de P4 (2026-11-17): tick 384, evento 28, "banco 120 con ratio
 * objetivo NaN": el promedio del ratio de capital (evento 0) de los otros bancos no es finito. Corre la semilla con
 * `caianiTick` y anota, después del evento 0 de cada tick, los bancos con ratio no finito (id, patrimonio rezagado, préstamos);
 * al cortar, el estado de los 10 bancos. Las réplicas del .jar: reference/tools/bailout-nonfinite.py (38 ticks con algún ratio
 * no finito en 100 réplicas, ninguno con otro banco rescatado).
 * Correr desde packages/engine: SEED=2 TICKS=384 npx vitest run -c ../../reference/tools/vitest.tools.config.ts bank-ratio-diag
 * Salida: reference/p0/runs/oracle/bank-ratio-diag-s<SEED>.txt
 */
import { it } from 'vitest';
import { appendFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import * as C from '../../packages/engine/src/caiani';
import { Rng } from '../../packages/engine/src/rng';

const ORACLE = fileURLToPath(new URL('../p0/runs/oracle/', import.meta.url));
const SEED = Number(process.env.SEED ?? 2);
const TICKS = Number(process.env.TICKS ?? 384);

it('diagnóstico del ratio de capital de los bancos', async () => {
  const out = `${ORACLE}bank-ratio-diag-s${SEED}.txt`;
  writeFileSync(out, `semilla ${SEED}, ${TICKS} ticks\n`);
  const rng = new C.PrngCaianiRng(Rng.fromSeed(SEED));
  const s = C.initialize(rng);
  const bankLine = (b: C.BankState) => {
    const loans = C.contractIds(s.ledger, b.id, 'assets', 'loan').reduce((a, id) => a + C.contractOf(s.ledger, id).amount, 0);
    return `banco ${b.id}: ratio ${b.capitalRatio}, patrimonio rezagado ${C.getLag(b.lags, C.LAG.NETWEALTH, s.round, 1)}, préstamos ${loans} µ (${C.contractIds(s.ledger, b.id, 'assets', 'loan').length} contratos)`;
  };
  let nonFiniteTicks = 0;
  for (let t = 1; t <= TICKS; t++) {
    try {
      C.caianiTick(s, rng, {
        afterEvent: (id) => {
          if (id !== 0) return;
          const bad = s.banks.filter((b) => !Number.isFinite(b.capitalRatio));
          if (bad.length > 0) {
            nonFiniteTicks++;
            appendFileSync(out, `tick ${s.round}: ${bad.map(bankLine).join('; ')}\n`);
          }
        },
      });
    } catch (err) {
      appendFileSync(out, `CORTE tick ${s.round}: ${(err as Error).message}\n${s.banks.map(bankLine).join('\n')}\n`);
      break;
    }
    await new Promise<void>((resolve) => setImmediate(resolve));
  }
  appendFileSync(out, `ticks con algún ratio no finito: ${nonFiniteTicks}\n`);
}, 86_400_000);
