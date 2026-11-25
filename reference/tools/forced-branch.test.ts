/**
 * Medición de la opción (d) para las decisiones frágiles dadas vuelta respecto de JMAB (2026-11-16, pedido de Nico; no
 * toca el motor). En modo oráculo, cuando una decisión frágil (distancia ≤ tolerancia, regla de reglas-caiani.md, sec. 1)
 * del port sale distinta que la de JMAB, el arnés fuerza la rama de JMAB, la cuenta y la informa, y todo lo demás se
 * compara con el rigor normal: **acá no se excusa ninguna diferencia** (ni sobre el agente de la decisión).
 *
 * Cómo se fuerza sin tocar el motor: `vi.mock` reemplaza los helpers de `decisions.ts` (los eventos los importan de ahí)
 * por unos que, si una regla de la tabla `CASES` coincide (tick, evento, lugar, empresa de JMAB), devuelven la rama de JMAB
 * en vez de la del port; si la decisión no es frágil, tiran un error (nunca se fuerza una decisión clara). La rama de JMAB
 * de cada caso sale de los volcados (análisis de reglas-caiani.md, sec. 22, 27, 37 y 39); el mecanismo de inyección
 * general (de dónde saca el arnés la rama de JMAB) es parte de la propuesta, no de esta medición.
 *
 * Lo que no pasa por un helper y hace falta emular (falta en el motor para que (d) funcione):
 * - evento 9: `if (creditDemanded > 0) activa en crédito` es una comparación de un monto en µ con 0 que no se registra;
 *   con la rama de JMAB forzada en `requerimiento > liquidez`, el pedido en µ sigue siendo 0 y la empresa no se activaría.
 *   Se emula activándola después del evento (lo que haría forzar esa comparación si estuviera registrada).
 *
 * Casos (variable CASES, por defecto todos): 103 (semilla 104), 133, 292 (+ 293 y 294 encadenados desde el 292; el 294 hasta
 * el evento 37, el último con volcado), 293, 300. P_TOL: tolerancia de la p de las Bernoulli (por defecto 10⁻⁶, la del V3).
 * Correr desde packages/engine: npx vitest run -c ../../reference/tools/vitest.tools.config.ts forced-branch
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, it, vi } from 'vitest';

/** Control compartido con el mock (vi.mock se iza: la tabla va por vi.hoisted). */
const ctl = vi.hoisted(() => ({
  tick: -1,
  event: -1,
  toJ: (id: number) => id,
  rules: [] as { tick: number; event: number; site: string; agent: number; jmab: number; index?: number }[],
  counter: new Map<string, number>(),
  lastAgent: undefined as number | undefined,
  forced: [] as { tick: number; event: number; site: string; agent: number; index: number; port: number; jmab: number; a: number; b: number; distance: number }[],
  /** Coincidencias con la regla en que el port ya tomó la rama de JMAB (no hizo falta forzar). */
  same: [] as string[],
}));

vi.mock('../../packages/engine/src/caiani/decisions', async (importOriginal) => {
  const A = await importOriginal<typeof import('../../packages/engine/src/caiani/decisions')>();
  type Tol = import('../../packages/engine/src/caiani/decisions').Tolerance;
  const force = (site: string, port: number, a: number, b: number, tol: Tol, scale: number | undefined, agent: number | undefined): number => {
    const index = ctl.counter.get(site) ?? 0;
    ctl.counter.set(site, index + 1);
    if (agent !== undefined) ctl.lastAgent = agent;
    const ag = agent ?? ctl.lastAgent;
    if (ag === undefined) return port;
    const j = ctl.toJ(ag);
    const rule = ctl.rules.find((r) => r.tick === ctl.tick && r.event === ctl.event && site.endsWith(r.site) && r.agent === j && (r.index === undefined || r.index === index));
    if (!rule) return port;
    const distance = A.decisionDistance(a, b, tol, scale);
    const where = `tick ${ctl.tick}, evento ${ctl.event}, ${site} #${index}, empresa ${j}`;
    // BELOW (−1): piso de un x que en JMAB queda apenas debajo del entero más cercano (el port lo tiene en el entero o arriba).
    const jmab = rule.jmab === -1 ? Math.round(a) - 1 : rule.jmab;
    if (jmab === port) {
      ctl.same.push(`${where}: el port ya da ${port}`);
      return port;
    }
    if (!(distance <= A.DECISION_TOLERANCE[tol])) throw new Error(`(d) no fuerza una decisión clara: ${where}, distancia ${distance}`);
    ctl.forced.push({ tick: ctl.tick, event: ctl.event, site, agent: j, index, port, jmab, a, b, distance });
    return jmab;
  };
  const bool = (site: string, port: boolean, a: number, b: number, tol: Tol, scale?: number, agent?: number): boolean => {
    const out = force(site, port ? 1 : 0, a, b, tol, scale, agent) === 1;
    return A.record(site, out, a, b, tol, scale, agent);
  };
  return {
    ...A,
    withDecisions: <T>(rec: InstanceType<typeof A.DecisionRecorder>, event: number, fn: () => T): T => {
      const prev = ctl.event;
      ctl.event = event;
      ctl.counter = new Map();
      ctl.lastAgent = undefined;
      try {
        return A.withDecisions(rec, event, fn);
      } finally {
        ctl.event = prev;
      }
    },
    record: (site: string, outcome: boolean, a: number, b: number, tol: Tol, scale?: number, agent?: number) => bool(site, outcome, a, b, tol, scale, agent),
    gt: (site: string, a: number, b: number, tol: Tol, scale?: number, agent?: number) => bool(site, a > b, a, b, tol, scale, agent),
    ge: (site: string, a: number, b: number, tol: Tol, scale?: number, agent?: number) => bool(site, a >= b, a, b, tol, scale, agent),
    lt: (site: string, a: number, b: number, tol: Tol, scale?: number, agent?: number) => bool(site, a < b, a, b, tol, scale, agent),
    flooring: (site: string, x: number, tol: Tol) => {
      A.flooring(site, x, tol);
      return force(site, Math.floor(x), x, Math.round(x), tol, undefined, undefined);
    },
  };
});

import * as C from '../../packages/engine/src/caiani';
import { ChainScales } from '../../packages/engine/test/support/chain-scale';
import { InputCarry } from '../../packages/engine/test/support/input-carry';
import { V3_CHAIN_RHO, chainedAmountTol, compareState, dumpExists, idMaps, readDump, stateFromDump, type Dump } from '../../packages/engine/test/support/jmab-dump';

const ORACLE = fileURLToPath(new URL('../p0/runs/oracle/', import.meta.url));

type Ev = { e: number; run: (s: C.CaianiState, rng: C.CaianiRng) => unknown };
const EVENTS: Ev[] = [
  { e: 0, run: (s) => C.computeExpectationsEvent(s) },
  { e: 1, run: C.capitalPriceEvent },
  { e: 2, run: C.consumptionPriceEvent },
  { e: 3, run: C.capitalMarketFirstStepEvent },
  { e: 4, run: (s) => C.rdDecisionEvent(s) },
  { e: 5, run: C.investmentDemandEvent },
  { e: 6, run: C.creditSupplyEvent },
  { e: 7, run: C.depositSupplyEvent },
  { e: 8, run: (s) => C.depositInterestEvent(s) },
  { e: 9, run: (s) => C.creditDemandEvent(s) },
  { e: 10, run: C.creditMarketEvent },
  { e: 11, run: C.laborSupplyEvent },
  { e: 12, run: C.laborDemandEvent },
  { e: 13, run: C.governmentLaborEvent },
  { e: 14, run: C.laborMarketEvent },
  { e: 15, run: (s) => C.productionEvent(s) },
  { e: 16, run: (s) => C.rdOutcomeEvent(s) },
  { e: 17, run: (s) => C.consumptionDemandEvent(s) },
  { e: 18, run: C.consumptionMarketEvent },
  { e: 19, run: C.capitalMarketSecondStepEvent },
  { e: 20, run: (s) => C.creditInterestsEvent(s) },
  { e: 21, run: C.wagePaymentEvent },
  { e: 22, run: (s) => C.bondInterestEvent(s) },
  { e: 23, run: (s) => C.advanceInterestEvent(s) },
  { e: 24, run: (s) => C.taxesEvent(s) },
  { e: 25, run: (s) => C.dividendsEvent(s) },
  { e: 26, run: (s) => C.depositDemandEvent(s) },
  { e: 27, run: C.depositMarketEvent },
  { e: 28, run: C.bankBankruptcyEvent },
  { e: 29, run: (s) => C.bondSupplyEvent(s) },
  { e: 30, run: C.bondMarketFirstStepEvent },
  { e: 31, run: (s) => C.bondDemandEvent(s) },
  { e: 32, run: (s) => C.reservesDemandBondEvent(s) },
  { e: 33, run: C.reservesMarketBondEvent },
  { e: 34, run: (s) => C.cbBondsPurchasesEvent(s) },
  { e: 35, run: C.bondMarketSecondStepEvent },
  { e: 36, run: (s) => C.reservesDemandBaselEvent(s) },
  { e: 37, run: C.reservesMarketBaselEvent },
  { e: 74, run: (s) => C.populationHandlerEvent(s) },
  ...C.UPDATE_EXPECTATIONS_BLOCKS.map((run, k) => ({ e: 75 + (k + 1) / 10, run: (s: C.CaianiState) => run(s) })),
];
const END: Record<number, string> = {
  75.1: '75-in-1-CopyOfCapitalFirm2WagesEnd',
  75.2: '75-in-2-Bank',
  75.3: '75-in-3-GovernmentAntiCyclical',
  75.4: '75-in-4-HouseholdsWithDole',
  75.5: '75-in-5-CentralBank',
  75.6: '75',
};
const prevOf = (e: number) => EVENTS[EVENTS.findIndex((x) => x.e === e) - 1]!.e;

const SITE_CAP_LT = 'capital: depósito < monto';
const SITE_CAP_FLOOR = 'capital: cantidad con el depósito';
const SITE_PECKING = 'requerimiento > liquidez';
const SITE_GIVEN = 'se le dio todo';

/**
 * Casos: corridas (ticks seguidos de la misma semilla, para encadenar entre ticks), sueltos a correr con la rama forzada y
 * reglas (rama de JMAB). Pisos: −1 = JMAB apenas debajo del entero (23 en la primera compra de 8202 en el 103, 34 en la de 8140
 * en el 133, de los volcados).
 */
const CASES: Record<string, { ticks: { run: string; tick: number }[]; singles: number[]; rules: typeof ctl.rules }> = {
  '103': {
    ticks: [{ run: 'p3-s104-t103', tick: 103 }],
    singles: [19],
    rules: [
      { tick: 103, event: 19, site: SITE_CAP_LT, agent: 8202, jmab: 1 },
      { tick: 103, event: 19, site: SITE_CAP_FLOOR, agent: 8202, jmab: -1 },
      // Aparece después de forzar 8202 (a 8242 le queda una unidad más): JMAB compra 16 y le queda un depósito de 4,88.
      { tick: 103, event: 19, site: SITE_CAP_LT, agent: 8206, jmab: 1 },
      { tick: 103, event: 19, site: SITE_CAP_FLOOR, agent: 8206, jmab: -1 },
    ],
  },
  '133': {
    ticks: [{ run: 'p3-t133', tick: 133 }],
    singles: [19],
    rules: [
      { tick: 133, event: 19, site: SITE_CAP_LT, agent: 8140, jmab: 1, index: 37 },
      { tick: 133, event: 19, site: SITE_CAP_FLOOR, agent: 8140, jmab: -1 },
      // Segunda vuelta con el mismo proveedor: en JMAB le sobra p + ε y compra 1 (34 + 1); en el port, p − ε.
      { tick: 133, event: 19, site: SITE_CAP_LT, agent: 8140, jmab: 0, index: 38 },
    ],
  },
  '292': {
    // p3-s102-t294 tiene volcados 0–37 (sin el 74 ni el 75): la cadena llega hasta el 37 del 294. 8227 es zombi desde el 294.
    ticks: [
      { run: 'p3-s102-t292', tick: 292 },
      { run: 'p3-s102-t293', tick: 293 },
      { run: 'p3-s102-t294', tick: 294 },
    ],
    singles: [9, 10],
    rules: [292, 293, 294].flatMap((tick) =>
      (tick === 294 ? [8204, 8227] : [8204]).flatMap((agent) => [
        { tick, event: 9, site: SITE_PECKING, agent, jmab: 1 },
        { tick, event: 10, site: SITE_GIVEN, agent, jmab: 0 },
      ]),
    ),
  },
  '293': {
    ticks: [{ run: 'p3-s102-t293', tick: 293 }],
    singles: [9, 10],
    rules: [
      { tick: 293, event: 9, site: SITE_PECKING, agent: 8204, jmab: 1 },
      { tick: 293, event: 10, site: SITE_GIVEN, agent: 8204, jmab: 0 },
    ],
  },
  '300': {
    ticks: [{ run: 'p3-s102-t300', tick: 300 }],
    singles: [9, 10],
    rules: [8204, 8227].flatMap((agent) => [
      { tick: 300, event: 9, site: SITE_PECKING, agent, jmab: 1 },
      { tick: 300, event: 10, site: SITE_GIVEN, agent, jmab: 0 },
    ]),
  },
};

const only = process.env.CASES?.split(',');

/** Emulación del registro de `pedido > 0` (evento 9): la empresa con la rama de JMAB forzada queda activa en crédito. */
function afterEvent(s: C.CaianiState, e: number): void {
  if (e !== 9) return;
  for (const f of ctl.forced.filter((x) => x.tick === ctl.tick && x.event === 9)) {
    const firm = [...s.consumptionFirms, ...s.capitalFirms].find((x) => ctl.toJ(x.id) === f.agent)!;
    firm.active[C.MKT.CREDIT] = true;
  }
}

function drawsOf(run: string, tick: number, event: number, toJ: (id: number) => number, cache: Map<string, ReturnType<typeof C.parseDraws>>): C.OracleCaianiRng {
  let all = cache.get(run);
  if (!all) cache.set(run, (all = C.parseDraws(readFileSync(`${ORACLE}${run}/draws.tsv`, 'utf8'))));
  // P_TOL: tolerancia de la p de las Bernoulli (por defecto la del V3, 10⁻⁶); la peor diferencia se informa (pWorst).
  const rng = new C.OracleCaianiRng(
    all.filter((r) => r.tick === tick && r.event === Math.floor(event)),
    { agentId: toJ, pTolerance: Number(process.env.P_TOL ?? 1e-6) },
  );
  rng.tick = tick;
  return rng;
}

for (const [name, cs] of Object.entries(CASES)) {
  // Hace falta el primer tick entero; los siguientes, hasta donde haya volcados (la cadena se detiene y lo informa).
  const runnable = dumpExists(`${ORACLE}${cs.ticks[0]!.run}/state/tick-${cs.ticks[0]!.tick}-ev-75.jsonl`) && cs.ticks.every((t) => dumpExists(`${ORACLE}${t.run}/state/tick-${t.tick}.jsonl`));
  it.skipIf(!runnable || (only !== undefined && !only.includes(name)))(`(d) caso ${name}`, () => {
    ctl.rules = cs.rules;
    ctl.forced = [];
    ctl.same = [];
    const drawCache = new Map<string, ReturnType<typeof C.parseDraws>>();
    const out: string[] = [];
    const dumpCache = new Map<string, Dump>();
    const dumpOf = (path: string): Dump => {
      let d = dumpCache.get(path);
      if (d) dumpCache.delete(path);
      else d = readDump(path);
      dumpCache.set(path, d);
      while (dumpCache.size > 2) dumpCache.delete(dumpCache.keys().next().value!);
      return d;
    };
    const first = cs.ticks[0]!;
    const dirOf = (t: { run: string }) => `${ORACLE}${t.run}/state/`;
    const afterName = (t: { run: string; tick: number }, e: number) => `${dirOf(t)}tick-${t.tick}-ev-${END[e] ?? e}.jsonl`;

    // 1) Sueltos con la rama forzada (rigor del suelto: error de entrada, bordes del lote; sin excusas).
    for (const e of cs.singles) {
      const t = first;
      ctl.tick = t.tick;
      const dBefore = dumpOf(e === 0 ? `${dirOf(t)}tick-${t.tick}.jsonl` : afterName(t, prevOf(e)));
      const { toJ } = idMaps(dBefore.meta);
      ctl.toJ = toJ;
      const s = stateFromDump(dBefore);
      const rng = drawsOf(t.run, t.tick, e, toJ, drawCache);
      const carry = new InputCarry(s);
      const derived = new C.DerivedRecorder();
      const inputs = new C.InputRecorder();
      const rec = new C.DecisionRecorder();
      let edges: ReadonlyMap<number, number> | undefined;
      let r: unknown;
      try {
        r = C.withDecisions(rec, e, () => C.withDerived(derived, () => C.withInputs(inputs, () => EVENTS.find((x) => x.e === e)!.run(s, rng))));
      } catch (err) {
        out.push(`SUELTO tick ${t.tick}, evento ${e}: ERROR ${(err as Error).message}`);
        for (const f of ctl.forced) out.push(`  forzada: evento ${f.event}, ${f.site} #${f.index}, empresa ${f.agent}: port ${f.port} → JMAB ${f.jmab} (a ${f.a}, b ${f.b}, distancia ${f.distance})`);
        for (const x of ctl.same) out.push(`  sin forzar: ${x}`);
        continue;
      }
      if (r && typeof r === 'object' && 'edges' in r) edges = (r as { edges: ReadonlyMap<number, number> }).edges;
      afterEvent(s, e);
      carry.fromLog(s.ledger.flowLog).fromInputs(inputs);
      const derivedTol = (agent: number, field: string) => {
        const x = derived.of(agent, field);
        if (!x) return undefined;
        let eps = 0;
        for (const c of x.contracts) eps += Math.abs(carry.carry(c));
        return x.rounded + eps;
      };
      const cmp = compareState(s, dumpOf(afterName(t, e)), { carry: carry.carry, initialCarry: carry.initialCarry, derived: derivedTol, derivedValue: carry.valueCarry, edges: edges ? (c) => edges!.get(c) : undefined });
      out.push(`SUELTO tick ${t.tick}, evento ${e}: sorteos sobrantes ${rng.remaining}, diferencias ${cmp.total}${cmp.total ? `\n    ${cmp.diffs.slice(0, 12).join('\n    ')}` : ''}`);
    }
    const forcedSingles = ctl.forced.length;

    // 2) Encadenado a través de los ticks del caso (sin recargar el estado de JMAB entre ticks).
    let s: C.CaianiState | undefined;
    let scales: ChainScales | undefined;
    let k = 0;
    let firstFail: string | undefined;
    /** Primera diferencia que no pasaría ni con la clase "de montos" (10⁻⁶) en los `double`. */
    let firstReal: string | undefined;
    let pWorst = { rel: 0, where: '', n: 0, abs: 0, p: 0 };
    for (const [ti, t] of cs.ticks.entries()) {
      ctl.tick = t.tick;
      const start = dumpOf(`${dirOf(t)}tick-${t.tick}.jsonl`);
      const { toJ } = idMaps(start.meta);
      ctl.toJ = toJ;
      if (ti === 0) {
        s = stateFromDump(start);
        scales = new ChainScales(s, V3_CHAIN_RHO, toJ);
        compareState(s, start, { scale: scales });
        scales.commit();
      } else {
        // Corredor de ticks: la ronda avanza; el principio del tick siguiente es igual al volcado del 75 salvo la ronda.
        s!.round += 1;
        const c0 = compareState(s!, start, { amountTol: chainedAmountTol(k), scale: scales });
        scales!.commit();
        out.push(`CADENA principio del tick ${t.tick} (k = ${k}): diferencias ${c0.total}${c0.total ? `\n    ${c0.diffs.slice(0, 12).join('\n    ')}` : ''}`);
        if (c0.total && !firstFail) firstFail = `principio del tick ${t.tick}`;
      }
      const lines: string[] = [];
      for (const ev of EVENTS) {
        if (!dumpExists(afterName(t, ev.e))) {
          lines.push(`evento ${ev.e}: sin volcado de JMAB, la cadena termina acá`);
          break;
        }
        const rng = drawsOf(t.run, t.tick, ev.e, toJ, drawCache);
        const snap = scales!.snapshot();
        const inputs = new C.InputRecorder();
        const rec = new C.DecisionRecorder();
        let r: unknown;
        try {
          r = C.withDecisions(rec, ev.e, () => C.withInputs(inputs, () => ev.run(s!, rng)));
        } catch (err) {
          lines.push(`evento ${ev.e}: ERROR ${(err as Error).message}`);
          firstFail ??= `tick ${t.tick}, evento ${ev.e} (error)`;
          break;
        }
        afterEvent(s!, ev.e);
        k++;
        scales!.propagate(snap);
        scales!.propagateInputs(inputs);
        const relaxed = r && typeof r === 'object' && 'relaxed' in r ? (r as { relaxed: boolean }).relaxed : false;
        for (const d of rng.pDiffs) {
          const rel = Math.abs(d.logged - d.port) / Math.max(Math.abs(d.logged), Math.abs(d.port));
          if (rel > pWorst.rel) pWorst = { ...pWorst, rel, where: `tick ${t.tick}, evento ${ev.e}, ${d.site}`, p: d.logged };
          pWorst.abs = Math.max(pWorst.abs, Math.abs(d.logged - d.port));
          if (rel > 1e-6) pWorst.n++;
        }
        const cmp = compareState(s!, dumpOf(afterName(t, ev.e)), { amountTol: chainedAmountTol(k), scale: scales });
        scales!.commit();
        if (cmp.total || rng.remaining || relaxed) {
          // Resumen por tipo de campo: `double` sobre su tolerancia (máx relativo; ≤ 10⁻⁶ = pasaría con la clase "de montos")
          // y montos sobre la tolerancia del encadenado; además, las diferencias que no son de un campo con tipo (estructura).
          const kinds = [
            ...Object.entries(cmp.doubleFieldsOver).map(([kd, v]) => `${kd}: ${v.over}, máx rel ${v.max.toExponential(2)}${v.max <= 1e-6 ? ' (≤ 10⁻⁶)' : ''}`),
            ...Object.entries(cmp.amountFields).filter(([, v]) => v.over > 0).map(([kd, v]) => `${kd}: ${v.over} de ${v.n}, máx ${v.max} µ`),
          ];
          const typed = Object.values(cmp.doubleFieldsOver).reduce((a, v) => a + v.over, 0) + Object.values(cmp.amountFields).reduce((a, v) => a + v.over, 0);
          const other = cmp.total - typed;
          const real = Object.values(cmp.doubleFieldsOver).some((v) => v.max > 1e-6) || Object.values(cmp.amountFields).some((v) => v.over > 0) || other > 0;
          lines.push(`evento ${ev.e}: diferencias ${cmp.total}${other ? ` (${other} sin tipo)` : ''}, sorteos sobrantes ${rng.remaining}${relaxed ? ', lote relajado' : ''}\n    ${kinds.join('\n    ')}${other || process.env.SHOW ? `\n    ${cmp.diffs.filter((x) => !process.env.SHOW || x.includes(process.env.SHOW)).slice(0, 8).join('\n    ')}` : ''}`);
          firstFail ??= `tick ${t.tick}, evento ${ev.e}`;
          if (real) firstReal ??= `tick ${t.tick}, evento ${ev.e}`;
        }
      }
      out.push(`CADENA tick ${t.tick} (k acumulado = ${k}): ${lines.length === 0 ? 'todo igual a JMAB dentro de la regla del encadenado' : `\n  ${lines.join('\n  ')}`}`);
      if (lines.some((l) => l.includes('ERROR'))) break;
    }
    out.push(`Bernoulli: peor diferencia relativa de p ${pWorst.rel.toExponential(2)} (${pWorst.where}, p = ${pWorst.p}); peor absoluta ${pWorst.abs.toExponential(2)}; ${pWorst.n} sobre 10⁻⁶`);
    out.push(`Forzadas en los sueltos: ${forcedSingles}; en la cadena: ${ctl.forced.length - forcedSingles}`);
    for (const f of ctl.forced) out.push(`  forzada: tick ${f.tick}, evento ${f.event}, ${f.site} #${f.index}, empresa ${f.agent}: port ${f.port} → JMAB ${f.jmab} (a ${f.a}, b ${f.b}, distancia ${f.distance})`);
    for (const x of ctl.same) out.push(`  sin forzar: ${x}`);
    out.push(`Resultado: ${firstFail ? `primera diferencia en ${firstFail}; primera que no es de clase (> 10⁻⁶ o montos): ${firstReal ?? 'ninguna'}` : 'cadena completa sin diferencias'}`);
    console.log(`=== (d) caso ${name}\n${out.join('\n')}`);
    expect(true).toBe(true);
  });
}
