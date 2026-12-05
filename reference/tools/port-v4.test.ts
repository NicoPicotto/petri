/**
 * Una réplica de V4 del port (plan aprobado por Nico el 2026-11-17; plan-port-caiani.md, sec. 4; reglas-caiani.md, sec. 41).
 * Inicializa con SEED y corre TICKS trimestres con `caianiTick` en modo PRNG (sin registrador ni oráculo). Después del evento
 * 37 de cada tick calcula los 8 reportes (`caianiReports`) y además el ratio de capital de cada banco (el del evento 0;
 * para las rachas de bancos zombi, bank-streaks.py). Escribe en OUT/run-XX/data/ los CSV con el formato del .jar
 * (`<serie>1.csv`, sin encabezado, el tick en la primera columna), así analyze_baseline.py los lee igual que las réplicas
 * del .jar. En OUT/run-XX/run.log: semilla, commit, hash del código del motor (src/), tiempos y el error si lo hubo. Si
 * termina sin error, crea OUT/run-XX/DONE (el lanzador saltea las que lo tienen).
 * Correr desde packages/engine: SEED=1 TICKS=400 OUT=<carpeta> npx vitest run -c ../../reference/tools/vitest.tools.config.ts port-v4
 *
 * V5 (2026-11-21): con V5_SCENARIO=<escenario>, las reglas son {...RULES, ...cambios del escenario} (`v5_scenario.py
 * --port`, la misma tabla que el `.jar`; verificado en v5-port-scenario.test.ts) y run.log lo registra. Sin V5_SCENARIO,
 * todo queda como en V4.
 *
 * Enmienda 3 de V5 (2026-11-24): run.log anota "primer rescate con ratios no finitos en el tick T" la primera vez que el
 * contador `bailoutNonFiniteRatios` deja de ser 0 (después del evento 28 de ese tick). Solo lectura.
 *
 * Corte del criterio en γ1 = 0 (propuesta aprobada por Nico el 2026-11-29; plan-port-caiani.md, sec. 4): con
 * STOP_AT_EVENT=1, la réplica termina en el trimestre del evento T. El tick T corre completo (reportes escritos), run.log
 * anota "corte del criterio (enmienda 3): la réplica termina en el trimestre del evento (T)" y la réplica cierra normal
 * (hash del estado en T, contadores, DONE). No es un error. Sin evento corre los TICKS trimestres. No toca el motor.
 *
 * P5 (decisiones de Nico, 2026-11-30; plan-port-caiani.md, sec. 7): con P5_SCENARIO=A|B|Bp|G0, las perillas se mueven
 * desde acá **antes de cada tick**, como un log de perillas (`p5Knobs`), y cada movimiento queda en run.log y en
 * knobs.tsv (tick, perilla, anterior, nuevo):
 * - A: el base, sin movimientos;
 * - B: antes del tick 201, empleo público 1.360 → 1.632 (+20%) y adelanto del BC al Tesoro por el gasto extra
 *   (extensión F-b, `treasuryAdvanceLaborThreshold` = 1.360);
 * - Bp (B′): el mismo empleo público, financiado con la regla de Caiani (sin F-b);
 * - G0: antes del tick t, 201 ≤ t ≤ 220, con k = 220 − t: empleo público 68·k, seguro de desempleo 0,4·k/20, impuesto a
 *   los ingresos de los hogares 0,18·k/20 e impuesto a las ganancias (empresas y bancos) 0,18·k/20 (la recta del 200,
 *   donde valen los del base, al 220, donde valen 0).
 * Con P5_SCENARIO: el hash del estado al final del tick 200 va a `state-hash-200` (idéntico en A, B, Bp y G0 de cada
 * semilla), y por tick a data/p5.csv (solo lectura): empleo público, masa salarial pública y seguro de desempleo (µ),
 * cuenta del gobierno en el BC antes del evento 29 (µ), bonos emitidos (evento 29), compra del BC (evento 34, S − B),
 * bonos de los bancos y del BC (µ), adelanto del BC al Tesoro (µ), salario medio de los ocupados, bancos en la rama 1 del
 * evento 31 (empleables ≥ oferta, con la D de cada banco, como JMAB), el máximo de empleables / oferta, intereses de los
 * bonos pagados (evento 22, µ), quiebras del tick (empresas de consumo, de capital y bancos con `defaulted`) y depósitos de
 * hogares que pasaron a negativos (acumulado) y el impuesto negativo que paga el gobierno en el evento 24 (Σ de los
 * depósitos de hogares negativos después del 23, µ). Cada columna dice su unidad en el encabezado (`P5_COLUMNS`), y las
 * claves de `vigilancias` y `adaptaciones` en run.log también (`COUNTER_UNITS`; norma de Nico, 2026-12-02). Al final,
 * run.log resume los contadores de las ramas de riesgo: superávit (emisión 0), rama 1 del evento 31, demanda de los bancos
 * mayor que la emisión (S − B < 0: racionamiento en el 35). NO_SERIES=1 no escribe las series ni el desempleo en run.log
 * (control de contadores y errores sin mirar resultados).
 *
 * Experimento R3.15 (decisiones de Nico, 2026-12-05; plan-port-caiani.md, sec. 7, "Experimento R3.15"): P5_SCENARIO=Ac|G0c
 * son A y G0 con la extensión R3.15 (salario de reserva según la ec. 3.15 del paper, `reservationWageRule` = 'paper';
 * reglas-caiani.md, sec. 43) prendida antes del tick 201, como perilla del log; run.log lo anota en el encabezado como
 * fuera de lo verificado. En todos los escenarios de P5, data/p5.csv suma (solo lectura): empleo privado (al cierre del
 * tick); hogares por rama del salario en el evento 11 (baja, sube, igual), ocupados y desocupados por separado, con la
 * regla vigente en ese tick (`eq315WageBranch` o la de JMAB); desocupados con S > 2 (trimestres desocupado en t−1..t−4,
 * la medida de la ec. 3.15, con cualquier regla); y el salario pedido medio de los desocupados sobre el salario medio de
 * los ocupados después del evento 11. Vigilancia (punto 5a de Nico): desocupados del evento 11 con LAG_EMPLOYED(t−1) = 1
 * (se espera 0: el empleador solo cambia en los eventos 12–14; reglas-caiani.md, sec. 43); total y primer tick en run.log.
 */
import { it } from 'vitest';
import { createHash } from 'node:crypto';
import { execFileSync, execSync } from 'node:child_process';
import { appendFileSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { performance } from 'node:perf_hooks';
import * as C from '../../packages/engine/src/caiani';
import { Rng } from '../../packages/engine/src/rng';
import { hashState } from '../../packages/engine/test/support/state-hash';

const SEED = Number(process.env.SEED ?? 1);
const TICKS = Number(process.env.TICKS ?? 400);
const OUT = process.env.OUT ?? fileURLToPath(new URL('../p0/runs/port-v4/', import.meta.url));
const SRC = fileURLToPath(new URL('../../packages/engine/src/', import.meta.url));
const V5_SCENARIO = process.env.V5_SCENARIO;
const STOP_AT_EVENT = process.env.STOP_AT_EVENT === '1';
const P5_SCENARIO = process.env.P5_SCENARIO;
const NO_SERIES = process.env.NO_SERIES === '1';
if (P5_SCENARIO !== undefined && !['A', 'B', 'Bp', 'G0', 'Ac', 'G0c'].includes(P5_SCENARIO)) throw new Error(`P5_SCENARIO desconocido: ${P5_SCENARIO}`);
if (P5_SCENARIO !== undefined && process.env.V5_SCENARIO) throw new Error('P5_SCENARIO y V5_SCENARIO no van juntos');

/**
 * Unidades de cada salida (norma de Nico, 2026-12-02: toda salida de vigilancia y todo informe dice la unidad en el
 * encabezado de cada columna). µ = millonésimas de unidad de Caiani (la unidad del ledger); "u. Caiani" = unidades de
 * Caiani (los `double` del modelo); "cantidad" = agentes, casos o veces; "bonos" = cantidad de bonos.
 */
export const P5_COLUMNS: readonly (readonly [string, string])[] = [
  ['tick', 'trimestre'], ['publicEmployees', 'cantidad'], ['publicWageBill', 'µ'], ['dole', 'µ'], ['govAccountBefore29', 'µ'],
  ['bondIssue', 'bonos'], ['cbBondPurchase', 'bonos'], ['bankBonds', 'µ'], ['cbBonds', 'µ'], ['treasuryAdvance', 'µ'],
  ['avgEmployedWage', 'u. Caiani'], ['rama1Banks', 'cantidad'], ['maxEmployableOverOffer', 'cociente'], ['bondInterest', 'µ'],
  ['cDefaults', 'cantidad'], ['kDefaults', 'cantidad'], ['bankDefaults', 'cantidad'], ['negHHDepositsCum', 'cantidad acumulada'],
  ['negTaxAmount', 'µ'],
  // Experimento R3.15 (2026-12-05).
  ['privateEmployees', 'cantidad'],
  ['wageDownEmployed', 'cantidad'], ['wageUpEmployed', 'cantidad'], ['wageSameEmployed', 'cantidad'],
  ['wageDownUnemployed', 'cantidad'], ['wageUpUnemployed', 'cantidad'], ['wageSameUnemployed', 'cantidad'],
  ['unemployedSOver2', 'cantidad'], ['unemployedOverEmployedWage', 'cociente'],
];
/** Unidad de cada contador de `watch` y `adaptations` del motor (en `run.log`, la clave lleva la unidad entre paréntesis). */
export const COUNTER_UNITS: Record<string, string> = {
  negativeHouseholdDeposits: 'cantidad',
  minHouseholdDeposit: 'µ',
  negativeHouseholdDepositsAtClose: 'cantidad',
  negativeTaxes: 'cantidad',
  bailoutNonFiniteRatios: 'cantidad',
  bailoutRatiosExcluded: 'cantidad',
};
/** Unidad de cada perilla de P5 (knobs.tsv y run.log). */
export const KNOB_UNITS: Record<string, string> = {
  governmentLaborDemand: 'puestos',
  treasuryAdvanceLaborThreshold: 'puestos',
  unemploymentBenefit: 'cociente del salario medio',
  householdIncomeTaxRate: 'tasa (cociente)',
  profitTaxRate: 'tasa (cociente)',
  reservationWageRule: 'regla (texto)',
};
const withUnits = (o: object | undefined): string =>
  JSON.stringify(Object.fromEntries(Object.entries(o ?? {}).map(([k, v]) => [`${k} (${COUNTER_UNITS[k] ?? 'SIN UNIDAD: agregarla'})`, v])));

/** Perillas de P5 que se aplican antes del tick t (log de perillas; decisiones de Nico, 2026-11-30). */
function p5Knobs(scenario: string, t: number): Partial<C.RuleParams> | null {
  if ((scenario === 'B' || scenario === 'Bp') && t === 201) {
    return scenario === 'B' ? { governmentLaborDemand: 1632, treasuryAdvanceLaborThreshold: 1360 } : { governmentLaborDemand: 1632 };
  }
  const r315: Partial<C.RuleParams> = (scenario === 'Ac' || scenario === 'G0c') && t === 201 ? { reservationWageRule: 'paper' } : {};
  if ((scenario === 'G0' || scenario === 'G0c') && t >= 201 && t <= 220) {
    const k = 220 - t;
    return { governmentLaborDemand: 68 * k, unemploymentBenefit: (0.4 * k) / 20, householdIncomeTaxRate: (0.18 * k) / 20, profitTaxRate: (0.18 * k) / 20, ...r315 };
  }
  return Object.keys(r315).length ? r315 : null;
}

/** Rama del salario de reserva que va a tomar el hogar en el evento 11, con la regla vigente (solo lectura). */
function wageBranch(s: C.CaianiState, h: C.HouseholdState): C.WageBranch {
  if (s.rules.reservationWageRule === 'paper') return C.eq315WageBranch(s, h);
  if (C.wageMicroReference(s, h) > s.rules.wageMicroThreshold) return 'down';
  return C.wageMacroReference(s, h) <= s.rules.wageMacroThreshold ? 'up' : 'same';
}
const V5_CHANGES: Record<string, number> | undefined = V5_SCENARIO
  ? JSON.parse(execFileSync('python3', ['-I', fileURLToPath(new URL('./v5_scenario.py', import.meta.url)), '--port', V5_SCENARIO], { encoding: 'utf8' }))
  : undefined;

/** Hash del código del motor (todos los archivos de src/, en orden de ruta). */
function engineHash(): string {
  const h = createHash('sha256');
  const walk = (dir: string) => {
    for (const name of readdirSync(dir).sort()) {
      const p = join(dir, name);
      if (statSync(p).isDirectory()) walk(p);
      else h.update(p.slice(SRC.length) + '\0').update(readFileSync(p));
    }
  };
  walk(SRC);
  return h.digest('hex').slice(0, 16);
}

it('réplica de V4 del port', async () => {
  const dir = join(OUT, `run-${String(SEED).padStart(2, '0')}`);
  const data = join(dir, 'data');
  mkdirSync(data, { recursive: true });
  const log = join(dir, 'run.log');
  const git = (cmd: string) => {
    try {
      return execSync(cmd, { cwd: SRC, encoding: 'utf8' }).trim();
    } catch {
      return '?';
    }
  };
  writeFileSync(
    log,
    `semilla ${SEED}, ${TICKS} trimestres, inicio ${new Date().toISOString()}\ncommit ${git('git rev-parse HEAD')}` +
      `${git('git status --porcelain .') ? ' (con cambios sin commitear en src/)' : ''}\nhash del motor ${engineHash()}\n` +
      (V5_SCENARIO ? `escenario V5 ${V5_SCENARIO}: ${JSON.stringify(V5_CHANGES)}\n` : '') +
      (STOP_AT_EVENT ? 'corte del criterio en el trimestre del evento (STOP_AT_EVENT)\n' : '') +
      (P5_SCENARIO ? `escenario P5 ${P5_SCENARIO}${NO_SERIES ? ' (sin series: solo contadores y errores)' : ''}\n` : '') +
      (P5_SCENARIO === 'Ac' || P5_SCENARIO === 'G0c' ? 'extensión R3.15 activa desde el 201: fuera de lo verificado por V3, V4 y V5\n' : ''),
  );
  const series = ['unemployment', 'cAvPrice', 'kAvPrice', 'hhAvNetIncome', 'cFirmsRealSales', 'cFirmsRealInvestment', 'aggCFBS', 'aggBBS', 'banksCapitalRatio'];
  if (!NO_SERIES) for (const name of series) writeFileSync(join(data, `${name}1.csv`), '');
  if (P5_SCENARIO) {
    writeFileSync(join(dir, 'knobs.tsv'), 'tick (trimestre)\tperilla\tunidad\tanterior\tnuevo\n');
    if (!NO_SERIES) {
      writeFileSync(
        join(data, 'p5.csv'),
        P5_COLUMNS.map(([n, u]) => `${n} (${u})`).join(',') + '\n',
      );
    }
  }
  // Contadores de P5 (solo lectura): ramas de riesgo de los eventos 29, 31 y 34.
  const p5 = { surplusTicks: [] as number[], rama1Ticks: [] as number[], overDemandTicks: [] as number[], minIssueAfter200: Infinity, minIssueTick: 0, minCbShareAfter200: Infinity, minCbShareTick: 0, maxEOverS: 0, maxEOverSTick: 0 };
  const t0 = performance.now();
  const rng = new C.PrngCaianiRng(Rng.fromSeed(SEED));
  const s = C.initialize(rng, V5_CHANGES ? { rules: { ...C.RULES, ...V5_CHANGES } as C.RuleParams } : {});
  const banks = [...s.banks].sort((a, b) => a.id - b.id);
  // Enmienda 3 de V5 (Nico, 2026-11-24): trimestre del evento numérico = el primero en que el contador
  // `bailoutNonFiniteRatios` (rescate de un banco con algún ratio no finito entre los demás, evento 28) deja de ser 0.
  // Solo lectura: no cambia el estado.
  let nonFiniteBailoutTick: number | null = null;
  // Vigilancia R3.15, punto 5a (solo lectura): desocupados del evento 11 con LAG_EMPLOYED(t−1) = 1 (se espera 0).
  const lagWatch = { count: 0, firstTick: 0 };
  const L = s.ledger;
  const sumOf = (agent: number, side: 'assets' | 'liabilities', kind: C.ContractKind) => {
    let v = 0;
    for (const id of C.contractIds(L, agent, side, kind)) v += C.contractOf(L, id).amount;
    return v;
  };
  const govAccount = () => C.contractOf(L, C.contractIds(L, s.government.id, 'assets', 'reserves')[0]!).amount;
  for (let t = 1; t <= TICKS; t++) {
    const knobs = P5_SCENARIO ? p5Knobs(P5_SCENARIO, t) : null;
    if (knobs) {
      const before = s.rules as unknown as Record<string, unknown>;
      for (const [k, v] of Object.entries(knobs)) {
        const unit = KNOB_UNITS[k] ?? 'SIN UNIDAD: agregarla';
        const old = before[k] === undefined ? '(ausente)' : String(before[k]);
        appendFileSync(join(dir, 'knobs.tsv'), `${t}\t${k}\t${unit}\t${old}\t${String(v)}\n`);
        appendFileSync(log, `perilla antes del tick ${t}: ${k} ${old} → ${String(v)} (${unit})\n`);
      }
      s.rules = { ...s.rules, ...knobs };
    }
    let account28 = 0;
    let negTax = 0;
    let issue = 0;
    let rama1 = 0;
    let maxES = 0;
    let ratios: number[] = [];
    const branches = { down: [0, 0], up: [0, 0], same: [0, 0] } as Record<C.WageBranch, [number, number]>; // [ocupados, desocupados]
    let sOver2 = 0;
    let wageRatio = NaN;
    let rep: C.CaianiReports | null = null;
    const a = performance.now();
    try {
      C.caianiTick(s, rng, {
        afterEvent: (id) => {
          if (id === 0) ratios = banks.map((b) => b.capitalRatio);
          if (id === 28 && nonFiniteBailoutTick === null && (s.adaptations?.bailoutNonFiniteRatios ?? 0) > 0) {
            nonFiniteBailoutTick = t;
            appendFileSync(log, `primer rescate con ratios no finitos en el tick ${t}\n`);
          }
          if (id === 37) rep = C.caianiReports(s);
          if (!P5_SCENARIO) return;
          if (id === 28) account28 = govAccount();
          if (id === 10) {
            // Antes del evento 11: rama de cada hogar con la regla vigente, S > 2 y la vigilancia del punto 5a.
            for (const h of s.households) {
              const unemployed = h.employer === null;
              branches[wageBranch(s, h)][unemployed ? 1 : 0] += 1;
              if (!unemployed) continue;
              if (C.eq315UnemployedQuarters(s, h) > C.EQ315_MAX_UNEMPLOYED_QUARTERS) sOver2 += 1;
              if (C.getLag(h.lags, C.LAG.EMPLOYED, s.round, 1) !== 0) {
                if (lagWatch.count === 0) lagWatch.firstTick = t;
                lagWatch.count += 1;
              }
            }
          }
          if (id === 11) {
            let wu = 0, nu = 0, we = 0, ne = 0;
            for (const h of s.households) {
              if (h.employer === null) [wu, nu] = [wu + h.wage, nu + 1];
              else [we, ne] = [we + h.wage, ne + 1];
            }
            wageRatio = nu && ne ? wu / nu / (we / ne) : NaN;
          }
          if (id === 23) {
            // Lo que el gobierno va a pagar como impuesto negativo en el evento 24: Σ de los depósitos de hogares negativos (µ).
            negTax = 0;
            for (const h of s.households) for (const d of C.contractIds(L, h.id, 'assets', 'deposit')) negTax += Math.max(0, -C.contractOf(L, d).amount);
          }
          if (id === 29) {
            issue = s.government.bondOffer?.quantity ?? 0;
            if (issue === 0) p5.surplusTicks.push(t);
            if (t > 200 && issue < p5.minIssueAfter200) [p5.minIssueAfter200, p5.minIssueTick] = [issue, t];
          }
          if (id === 30 && issue > 0) {
            // Evento 31 recalculado (solo lectura): E con la D del banco que calcula (error de JMAB, como el motor).
            const l = s.rules.bankBondLiquidityRatio;
            const R = s.populations.banks.map((b) => C.toUnits(sumOf(b, 'assets', 'reserves')));
            for (const b of s.banks) {
              const D = C.toUnits(sumOf(b.id, 'liabilities', 'deposit'));
              let E = 0;
              for (const r of R) E += Math.max(0, r - l * D);
              const ratio = E / s.rules.governmentBondPrice / issue;
              if (ratio >= 1) rama1 += 1;
              maxES = Math.max(maxES, ratio);
            }
            if (rama1 > 0) p5.rama1Ticks.push(t);
            if (maxES > p5.maxEOverS) [p5.maxEOverS, p5.maxEOverSTick] = [maxES, t];
          }
          if (id === 34) {
            if (s.centralBank.bondDemand < 0) p5.overDemandTicks.push(t);
            const share = issue > 0 ? s.centralBank.bondDemand / issue : NaN;
            if (t > 200 && share < p5.minCbShareAfter200) [p5.minCbShareAfter200, p5.minCbShareTick] = [share, t];
          }
        },
      });
    } catch (err) {
      appendFileSync(log, `ERROR en el tick ${t}: ${(err as Error).message}\nadaptaciones ${withUnits(s.adaptations)}\nvigilancias ${withUnits(s.watch)}\n`);
      if (P5_SCENARIO) appendFileSync(log, p5Summary());
      // El ratio del evento 0 del tick que cortó (si llegó a correr): sin él, la racha cortada se contaría un tick más corta.
      if (ratios.length) appendFileSync(log, `ratios del evento 0 del tick ${t} (cociente): ${ratios.map(String).join(',')}\n`);
      return;
    }
    const r = rep as C.CaianiReports | null;
    if (!r) throw new Error(`tick ${t}: no se calcularon los reportes`);
    const row = (xs: readonly number[]) => [t, ...xs.map(String)].join(',') + '\n';
    if (P5_SCENARIO && t === 200) writeFileSync(join(dir, 'state-hash-200'), hashState(s) + '\n');
    if (P5_SCENARIO && !NO_SERIES) {
      const employed = s.households.filter((h) => h.employer !== null);
      const avgWage = employed.length ? employed.reduce((x, h) => x + h.wage, 0) / employed.length : 0;
      const g = s.government;
      appendFileSync(
        join(data, 'p5.csv'),
        row([g.employees.length, g.wageBill, g.doleExpenditure, account28, issue, s.centralBank.bondDemand, sumOf(g.id, 'liabilities', 'bond') - sumOf(s.centralBank.id, 'assets', 'bond'), sumOf(s.centralBank.id, 'assets', 'bond'), sumOf(s.centralBank.id, 'assets', 'treasuryAdvance'), avgWage, rama1, maxES, g.totInterestsBonds,
          s.consumptionFirms.filter((f) => f.defaulted).length, s.capitalFirms.filter((f) => f.defaulted).length, s.banks.filter((b) => b.defaulted).length, L.stats.negativeHouseholdDeposits ?? 0, negTax,
          employed.filter((h) => h.employer !== g.id).length, branches.down[0], branches.up[0], branches.same[0], branches.down[1], branches.up[1], branches.same[1], sOver2, wageRatio]),
      );
    }
    if (NO_SERIES) {
      if (t % 25 === 0 || t === TICKS) appendFileSync(log, `tick ${t}: ${((performance.now() - a) / 1000).toFixed(1)} s, acumulado ${((performance.now() - t0) / 60000).toFixed(1)} min\n`);
      await new Promise<void>((resolve) => setImmediate(resolve));
      continue;
    }
    appendFileSync(join(data, 'unemployment1.csv'), row([r.unemployment]));
    appendFileSync(join(data, 'cAvPrice1.csv'), row([r.cAvPrice]));
    appendFileSync(join(data, 'kAvPrice1.csv'), row([r.kAvPrice]));
    appendFileSync(join(data, 'hhAvNetIncome1.csv'), row([r.hhAvNetIncome]));
    appendFileSync(join(data, 'cFirmsRealSales1.csv'), row(r.cFirmsRealSales));
    appendFileSync(join(data, 'cFirmsRealInvestment1.csv'), row(r.cFirmsRealInvestment));
    appendFileSync(join(data, 'aggCFBS1.csv'), row(r.aggCFBS));
    appendFileSync(join(data, 'aggBBS1.csv'), row(r.aggBBS));
    appendFileSync(join(data, 'banksCapitalRatio1.csv'), row(ratios));
    if (t % 25 === 0 || t === TICKS) {
      appendFileSync(log, `tick ${t}: ${((performance.now() - a) / 1000).toFixed(1)} s, acumulado ${((performance.now() - t0) / 60000).toFixed(1)} min, desempleo ${(100 * r.unemployment).toFixed(2)}%\n`);
    }
    if (STOP_AT_EVENT && nonFiniteBailoutTick === t) {
      appendFileSync(log, `corte del criterio (enmienda 3): la réplica termina en el trimestre del evento (${t})\n`);
      break;
    }
    // Cede una macrotarea por tick (evita el "Timeout calling onTaskUpdate" de vitest; reglas-caiani.md, sec. 1).
    await new Promise<void>((resolve) => setImmediate(resolve));
  }
  appendFileSync(log, `fin ${new Date().toISOString()}, ${((performance.now() - t0) / 60000).toFixed(1)} min\n`);
  // Hash del estado final (pedido de Nico, 2026-11-18: control para reusar réplicas después de un cambio del motor) y
  // contadores de adaptaciones (reglas-caiani.md, sec. 1; ausentes si no pasaron).
  if (P5_SCENARIO) appendFileSync(log, p5Summary());
  const finalHash = hashState(s);
  appendFileSync(log, `hash del estado final ${finalHash}\nadaptaciones ${withUnits(s.adaptations)}\nvigilancias ${withUnits(s.watch)}\n`);
  writeFileSync(join(dir, 'state-hash'), finalHash + '\n');
  writeFileSync(join(dir, 'DONE'), '');

  function p5Summary(): string {
    const first = (xs: number[]) => (xs.length ? `${xs.length} (primero en el tick ${xs[0]})` : '0');
    return (
      `contadores P5: superávit (emisión 0 en el evento 29; ticks) ${first(p5.surplusTicks)}; ticks con algún banco en la rama 1 del evento 31 ` +
      `${first(p5.rama1Ticks)}; máximo empleables / oferta (cociente) ${p5.maxEOverS.toFixed(4)} (tick ${p5.maxEOverSTick}); ticks con demanda de ` +
      `los bancos > emisión (S − B < 0, racionamiento en el 35) ${first(p5.overDemandTicks)}; desde el 201: emisión mínima ` +
      `${p5.minIssueAfter200} bonos (tick ${p5.minIssueTick}), parte mínima del BC (cociente de la emisión) ${p5.minCbShareAfter200.toFixed(4)} (tick ${p5.minCbShareTick}); ` +
      `empleo público al final ${s.government.employees.length} puestos; adelanto del BC al Tesoro ${sumOf(s.centralBank.id, 'assets', 'treasuryAdvance')} µ\n` +
      `vigilancia R3.15 (punto 5a): desocupados del evento 11 con LAG_EMPLOYED(t−1) = 1 (cantidad, se espera 0) ${lagWatch.count}` +
      (lagWatch.count ? ` (primero en el tick ${lagWatch.firstTick}; se consulta)` : '') + '\n'
    );
  }
}, 86_400_000);
