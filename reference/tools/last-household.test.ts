/**
 * Posición en el orden de la población (`populations.households`, sorteado en la inicialización) de los hogares con
 * depósito negativo de las réplicas de V4 (P4, 2026-11-19): ¿son los últimos del reparto del aporte de los dueños?
 * Solo inicializa. Correr desde packages/engine:
 *   npx vitest run -c ../../reference/tools/vitest.tools.config.ts last-household
 */
import { it } from 'vitest';
import * as C from '../../packages/engine/src/caiani';
import { Rng } from '../../packages/engine/src/rng';

const CASES: [number, number][] = [[12, 1264], [50, 3107], [31, 7860], [96, 5923], [41, 7355], [82, 2395]];

it('posición de los hogares en la población', () => {
  for (const [seed, hh] of CASES) {
    const s = C.initialize(new C.PrngCaianiRng(Rng.fromSeed(seed)));
    const pop = s.populations.households;
    console.log(`semilla ${seed}: hogar ${hh} en la posición ${pop.indexOf(hh) + 1} de ${pop.length}; último ${pop[pop.length - 1]}`);
  }
});
