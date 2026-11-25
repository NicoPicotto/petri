/**
 * V5, lado del port (pedido de Nico, 2026-11-21): el escenario del port cambia lo mismo que el del `.jar`.
 *
 * Los escenarios salen de la misma tabla que usa el `.jar` (`v5_scenario.py --port`: el parámetro del port de cada
 * línea del XML). Para cada escenario del criterio (`--list`):
 *  1. las reglas del escenario ({...RULES, ...cambios}) difieren de `RULES` exactamente en los parámetros del escenario,
 *     con su valor, y esos nombres existen en `RULES` (sin erratas);
 *  2. el estado inicial (`initialize` con `rules`) guarda esas reglas en `s.rules`, y el resto del estado inicial es el
 *     mismo que en el base con la misma semilla (el escenario no cambia los stocks de partida, como el inicializador de
 *     JMAB, que no lee estos parámetros; caiani-referencia.md);
 *  3. σ (sc05, sc15): se corren los eventos 0–8 del tick 1 con la misma semilla en el base y en el escenario (σ no se
 *     usa antes de la demanda de crédito, evento 9: el estado después del 8 tiene que ser el mismo) y, en ese estado, el
 *     requerimiento financiero de las 100 empresas de consumo cambia en cada una (el término σ·N·wᵉ,
 *     `consumptionFinancialRequirement`) y el de las 20 de capital queda idéntico (`capitalFinancialRequirement`).
 *     En los otros escenarios esta comparación no aplica: su parámetro ya cambia eventos anteriores (γ1 y γ2, el 5;
 *     ςc y ςk, la oferta de crédito).
 *
 * Uso (desde packages/engine): npx vitest run -c ../../reference/tools/vitest.tools.config.ts v5-port-scenario
 */
import { expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import * as C from '../../packages/engine/src/caiani';
import { Rng } from '../../packages/engine/src/rng';
import { hashState } from '../../packages/engine/test/support/state-hash';

const TOOL = fileURLToPath(new URL('./v5_scenario.py', import.meta.url));
const py = (...args: string[]) => execFileSync('python3', ['-I', TOOL, ...args], { encoding: 'utf8' }).trim();

function init(rules: C.RuleParams): C.CaianiState {
  return C.initialize(new C.PrngCaianiRng(Rng.fromSeed(1)), { rules });
}

/** Estado e rng después de los eventos 0–8 del tick 1 (antes de la demanda de crédito). */
function beforeCreditDemand(rules: C.RuleParams): C.CaianiState {
  const rng = new C.PrngCaianiRng(Rng.fromSeed(1));
  const s = C.initialize(rng, { rules });
  s.round += 1;
  C.beginPeriod(s.ledger);
  for (const ev of C.CAIANI_TICK_EVENTS) {
    if (ev.id >= 9) break;
    ev.run(s, rng);
  }
  return s;
}
const withoutRules = (s: C.CaianiState) => hashState({ ...s, rules: undefined } as unknown as C.CaianiState);

it('V5: el escenario del port cambia solo su parámetro', () => {
  const baseRest = withoutRules(init(C.RULES));
  const base8 = beforeCreditDemand(C.RULES);
  const base8Rest = withoutRules(base8);
  const reqC = base8.consumptionFirms.map((c) => C.consumptionFinancialRequirement(base8, c));
  const reqK = base8.capitalFirms.map((k) => C.capitalFinancialRequirement(base8, k));
  const lines: string[] = [];
  for (const name of py('--list').split('\n')) {
    const changes = JSON.parse(py('--port', name)) as Record<string, number>;
    for (const k of Object.keys(changes)) expect(Object.hasOwn(C.RULES, k), `${name}: ${k} no está en RULES`).toBe(true);
    const rules = { ...C.RULES, ...changes } as C.RuleParams;
    const differ = (Object.keys(C.RULES) as (keyof C.RuleParams)[]).filter((k) => !Object.is(rules[k], C.RULES[k]));
    expect(differ.sort(), name).toEqual(Object.keys(changes).sort());
    const s = init(rules);
    for (const [k, v] of Object.entries(changes)) expect(s.rules[k as keyof C.RuleParams], `${name}: s.rules.${k}`).toBe(v);
    expect(withoutRules(s), `${name}: estado inicial sin las reglas`).toBe(baseRest);
    if (!('shareOfExpIncomeAsDepositConsumption' in changes)) {
      lines.push(`${name}: ${JSON.stringify(changes)}; estado inicial igual al del base`);
      continue;
    }
    const s8 = beforeCreditDemand(rules);
    expect(withoutRules(s8), `${name}: estado después del evento 8 sin las reglas`).toBe(base8Rest);
    const nC = s8.consumptionFirms.filter((c, i) => C.consumptionFinancialRequirement(s8, c) !== reqC[i]).length;
    const nK = s8.capitalFirms.filter((k, i) => C.capitalFinancialRequirement(s8, k) !== reqK[i]).length;
    expect(nC, `${name}: empresas de consumo con otro requerimiento`).toBe(s8.consumptionFirms.length);
    expect(nK, `${name}: empresas de capital con otro requerimiento`).toBe(0);
    lines.push(`${name}: ${JSON.stringify(changes)}; estado inicial y después del evento 8 iguales al base; requerimiento distinto en ${nC} de ${s8.consumptionFirms.length} de consumo y ${nK} de ${s8.capitalFirms.length} de capital`);
  }
  console.log(lines.join('\n'));
});
