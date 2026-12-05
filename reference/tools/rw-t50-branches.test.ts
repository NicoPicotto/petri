/**
 * Extensión R3.15 (pedido de Nico, 2026-12-05, punto 5b): ramas del salario de reserva en el tick 50 (semilla 12345,
 * volcado de JMAB después del evento 10 = antes del evento 11), con el código de JMAB y con la ec. 3.15 del paper, para
 * ocupados y desocupados por separado. Solo lee: la rama sale del estado, sin sorteos (`wageMicroReference`,
 * `wageMacroReference` y `eq315WageBranch` del motor). También cuenta los desocupados con LAG_EMPLOYED(t−1) = 1 (punto
 * 5a: se espera 0). Salida: reference/p0/runs/oracle/rw-t50-branches.txt.
 * Correr desde packages/engine: npx vitest run -c ../../reference/tools/vitest.tools.config.ts rw-t50-branches
 */
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { it } from 'vitest';
import * as C from '../../packages/engine/src/caiani';
import { readDump, stateFromDump } from '../../packages/engine/test/support/jmab-dump';

const ORACLE = fileURLToPath(new URL('../p0/runs/oracle/', import.meta.url));

it('ramas del salario en el tick 50, código de JMAB contra ec. 3.15', () => {
  const s = stateFromDump(readDump(`${ORACLE}p3-t50/state/tick-50-ev-10.jsonl`));
  if (s.round !== 50) throw new Error(`ronda ${s.round}, se esperaba 50`);
  const paper = { ...s, rules: { ...s.rules, reservationWageRule: 'paper' as const } };
  const jmab = (h: C.HouseholdState): C.WageBranch => {
    if (C.wageMicroReference(s, h) > s.rules.wageMicroThreshold) return 'down';
    return C.wageMacroReference(s, h) <= s.rules.wageMacroThreshold ? 'up' : 'same';
  };
  const B: C.WageBranch[] = ['down', 'up', 'same'];
  const groups = { desocupados: [] as C.HouseholdState[], ocupados: [] as C.HouseholdState[] };
  let lagViolations = 0;
  for (const h of s.households) {
    if (h.employer === null) {
      groups.desocupados.push(h);
      if (C.getLag(h.lags, C.LAG.EMPLOYED, s.round, 1) !== 0) lagViolations++;
    } else groups.ocupados.push(h);
  }
  const u1 = C.getLag(s.aggregateLags, C.LAG.AGGUNEMPLOYMENT, s.round, 1);
  const lines: string[] = [
    'Ramas del salario de reserva, tick 50, semilla 12345 (volcado de JMAB antes del evento 11: p3-t50/state/tick-50-ev-10)',
    `desempleo agregado de t−1 (cociente): ${u1}`,
    `desocupados con LAG_EMPLOYED(t−1) = 1 (cantidad; se espera 0): ${lagViolations}`,
    '',
    'grupo\tregla\tbaja (hogares)\tsube (hogares)\tigual (hogares)\ttotal (hogares)',
  ];
  const cross: string[] = ['', 'grupo\tJMAB → ec. 3.15\thogares (cantidad)'];
  for (const [name, hs] of Object.entries(groups)) {
    for (const [rule, f] of [['JMAB', jmab], ['ec. 3.15', (h: C.HouseholdState) => C.eq315WageBranch(paper, h)]] as const) {
      const n = B.map((b) => hs.filter((h) => f(h) === b).length);
      lines.push(`${name}\t${rule}\t${n.join('\t')}\t${hs.length}`);
    }
    let differ = 0;
    for (const a of B)
      for (const b of B) {
        const k = hs.filter((h) => jmab(h) === a && C.eq315WageBranch(paper, h) === b).length;
        if (k > 0) cross.push(`${name}\t${a} → ${b}\t${k}`);
        if (a !== b) differ += k;
      }
    cross.push(`${name}\totra rama\t${differ}`);
  }
  const S: string[] = ['', 'desocupados por S = trimestres desocupado en t−1..t−4 (hogares, cantidad)'];
  for (let k = 0; k <= 4; k++) S.push(`S = ${k}\t${groups.desocupados.filter((h) => C.eq315UnemployedQuarters(paper, h) === k).length}`);
  const out = [...lines, ...cross, ...S].join('\n') + '\n';
  writeFileSync(`${ORACLE}rw-t50-branches.txt`, out);
  console.log(out);
  if (lagViolations > 0) throw new Error(`${lagViolations} desocupados con LAG_EMPLOYED(t−1) = 1`);
});
