/**
 * P3: V3 por evento contra el oráculo (los casos a mano de cada evento están en caiani-events.test.ts). Registro en
 * docs/reglas-caiani.md (sec. 1: método, tolerancias y suites).
 *
 * Método: el oráculo vuelca el estado antes y después del evento e del tick t (`DUMP_TICKS`, `DUMP_EVENTS`); el port
 * arranca del estado "antes" (reconstruido con `stateFromDump`), corre el evento con el `Rng` en modo oráculo y se
 * compara con el estado "después" (evento suelto); además corre los eventos encadenados desde el principio del tick.
 *
 * Suites (decisión de Nico, 2026-11-14):
 * - `pnpm test` (día a día): `PETRI_V3` sin definir = modo rápido: solo el evento suelto, en los ticks 50 y 108.
 * - `pnpm test:v3` (para cerrar cada tanda de eventos): `PETRI_V3=full`: todas las corridas, suelto y encadenado, de a
 *   un archivo por vez. Ninguna tanda se cierra sin esta suite en verde.
 * - `V3_EVENTS=26,27`: solo el suelto de esos eventos (en modo completo, el encadenado corre hasta el último de ellos).
 *   `V3_TICKS=128`: solo esas corridas (en cualquier modo).
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import {
  OracleCaianiRng,
  creditMarketEvent,
  reservesMarketBaselEvent,
  parseDraws,
  contractIds,
  MKT,
  LAG,
  DecisionRecorder,
  compareOutcomes,
  summarizeDecisions,
  withDecisions,
  DerivedRecorder,
  withDerived,
  InputRecorder,
  withInputs,
  scaleTerms,
  type InputTerm,
  RULES,
  type CaianiRng,
  type CaianiState,
} from '../src/caiani';
import { ChainScales } from './support/chain-scale';
import { InputCarry } from './support/input-carry';
import { decisionsFile, nanFields, readOracleDecisions } from './support/jmab-decisions';
import { ALL_RUNS } from './support/v3-runs';
import { EVENTS, LAST, afterDump, checkCompare, d1Report as d1EventReport, lastEdges, newD1Totals, prevEvent, resetLastEdges } from './support/v3-steps';
import type { OracleDecision } from '../src/caiani';
import { INPUT_FIELDS, INPUT_VALUES, V3_CHAIN_RHO, chainedAmountTol, compareState, dumpExists, householdDepositBalances, idMaps, readDump, stateFromDump, type Dump, type ScaleSource } from './support/jmab-dump';

/**
 * Tiempo máximo de cada test del V3: 5 minutos. Con la máquina cargada (otras corridas, el oráculo) un evento que
 * tarda segundos puede pasar de los 2 minutos y dar un falso vencimiento (pedido de Nico, 2026-11-13).
 */
const V3_TIMEOUT = 300_000;

const ORACLE = fileURLToPath(new URL('../../../reference/p0/runs/oracle/', import.meta.url));

// Corridas de referencia: `ALL_RUNS` en test/support/v3-runs.ts (desde el 2026-11-17 la comparten el V3 y el de los reportes).

/**
 * Ramas que el V3 alcanza y que esperan una decisión de Nico: el evento tira un error explícito y el test verifica
 * que sea ese (y no otro). Se sacan de acá cuando la rama se porta. Hoy, ninguna.
 */
const PENDING: { tick: number; event: number; error: RegExp; why: string }[] = [];
const pendingOf = (tick: number, event: number) => PENDING.find((p) => p.tick === tick && p.event === event);

/**
 * Propiedad del `modelFile.xml` de cada regla que un escenario cambia (las de V5: plan-port-caiani.md, sec. 4; hoy solo la de
 * γ2, la de las corridas `p5-neg-g20-s*`). Las otras, al agregar una corrida de su escenario.
 */
const XML_PROPERTY: Record<string, string> = { investmentCapacityWeight: 'capacityWeight' };

/** Modo de la suite (encabezado del archivo): rápido (por defecto) o completo (`PETRI_V3=full`). */
const FULL = process.env.PETRI_V3 === 'full';
/** Ticks del modo rápido (Nico, 2026-11-14): 50 (el que ejercita las ramas) y 108 (quiebras con dos depósitos). */
const QUICK_TICKS = [50, 108];
const listEnv = (name: string) => process.env[name]?.split(',').filter((x) => x.trim() !== '').map(Number);
const ONLY_TICKS = listEnv('V3_TICKS');
const ONLY_EVENTS = listEnv('V3_EVENTS');
const RUNS = ALL_RUNS.filter((r) => (ONLY_TICKS ? ONLY_TICKS.includes(r.tick) : FULL || QUICK_TICKS.includes(r.tick)));
/** Eventos del suelto y del encadenado (el encadenado necesita todos los anteriores: corre hasta el último pedido). */
const SINGLE = new Set(EVENTS.filter((x) => !ONLY_EVENTS || ONLY_EVENTS.includes(x.e)).map((x) => x.e));
const CHAIN_LAST = !FULL ? -1 : ONLY_EVENTS ? Math.max(...ONLY_EVENTS) : LAST;
/**
 * Pasos de cada corrida, intercalados: el suelto del evento e y después el encadenado hasta e. Así el volcado
 * "después de e" lo usan seguidos el suelto de e, el encadenado de e y el suelto de e + 1, y con la caché de dos
 * volcados se lee una sola vez (leer un volcado tarda ~0,8 s; reglas-caiani.md, sec. 1, "Suites").
 */
type Step = { name: string; kind: 'single' | 'chained'; k: number; e: number; run: (s: CaianiState, rng: CaianiRng) => void };
const STEPS: Step[] = [];
EVENTS.forEach((x, k) => {
  if (SINGLE.has(x.e)) STEPS.push({ name: `evento ${x.e} desde el volcado anterior`, kind: 'single', k, e: x.e, run: x.run });
  if (x.e <= CHAIN_LAST) STEPS.push({ name: `encadenado desde el principio del tick, hasta el evento ${x.e}`, kind: 'chained', k, e: x.e, run: x.run });
});
/** Volcados leídos que se guardan por corrida (~70 MB cada uno). */
const DUMP_CACHE = 2;

describe.each(RUNS)('V3 por evento contra el oráculo, $run, tick $tick (reference/, fuera de git)', ({ run, tick, only, range, rules, excluded }) => {
  // Una corrida con `only`: solo el suelto de esos eventos. Con `range`: el suelto de esos eventos y el encadenado desde el
  // principio del tick hasta el último (corridas `p5-neg-g20-s*`, pedido de Nico, 2026-11-25). Con `excluded`: sin el suelto
  // de esos eventos ni el encadenado desde el primero (limitación documentada; se informa).
  const chainEnd = Math.min(range ? range.to : Infinity, excluded ? Math.min(...excluded.events) - 1 : Infinity);
  const steps = (
    only
      ? STEPS.filter((x) => x.kind === 'single' && only.includes(x.e))
      : range
        ? STEPS.filter((x) => (x.kind === 'single' ? x.e >= range.from && x.e <= range.to : x.e <= chainEnd))
        : STEPS
  ).filter((x) => !excluded || (x.kind === 'single' ? !excluded.events.includes(x.e) : x.e <= chainEnd));
  if (excluded) console.log(`V3 ${run}, tick ${tick}: fuera de la comparación los eventos ${excluded.events.join(', ')} (${excluded.why})`);
  /** Reglas de la corrida: las del base, con las del escenario (V5) encima. */
  const runRules = rules ? { ...RULES, ...rules } : RULES;
  const dir = `${ORACLE}${run}/state/`;
  // Caché de los últimos volcados leídos (`stateFromDump` y `compareState` no los modifican: copian lo que toman).
  const cache = new Map<string, Dump>();
  const dumpOf = (name: string): Dump => {
    let d = cache.get(name);
    if (d) cache.delete(name);
    else d = readDump(dir + name);
    cache.set(name, d);
    while (cache.size > DUMP_CACHE) cache.delete(cache.keys().next().value!);
    return d;
  };
  afterAll(() => {
    // Memoria: lo que la corrida ya no usa (volcados, sorteos, estado del encadenado, registros de decisiones).
    cache.clear();
    drawsCache = null;
    chainedState = undefined;
    scales = undefined;
    single = new DecisionRecorder();
    chained = new DecisionRecorder();
    oracleCache = null;
  });
  /**
   * Registro de decisiones del oráculo (d1, paso 4; inventario-decisiones, sec. I–J): si la corrida lo tiene, los dos
   * registradores van en modo oráculo (se toma la rama de JMAB solo en las frágiles de los dos lados, R2 sobre residuos;
   * una decisión sin par es falla) y cada evento informa las forzadas, las líneas consumidas sin evaluar y los NaN (R4).
   */
  const decFile = decisionsFile(`${ORACLE}${run}`);
  let oracleCache: Map<number, OracleDecision[]> | null = null;
  const oracleLines = () => (oracleCache ??= readOracleDecisions(decFile!, tick));
  /** Totales del modo oráculo, para el resumen de la corrida. */
  const d1Totals = { single: newD1Totals(), chained: newD1Totals() };
  const d1Report = (mode: 'single' | 'chained', label: string, e: number, rec: DecisionRecorder, from: number) => {
    if (!decFile) return;
    d1EventReport(d1Totals[mode], tick, label, e, rec, from, toJ!);
  };
  const before = `tick-${tick}.jsonl`;
  const after = (e: number) => afterDump(tick, e);
  const available = dumpExists(dir + after(LAST));
  // Registro de sorteos: se lee al primer uso y se suelta al terminar la corrida (con 10 corridas, leerlos todos al
  // recolectar los tests llenaba el heap de 4 GB; 2026-11-14).
  let drawsCache: ReturnType<typeof parseDraws> | null = null;
  const draws = () => (drawsCache ??= available ? parseDraws(readFileSync(`${ORACLE}${run}/draws.tsv`, 'utf8')) : []);
  let toJ: ((id: number) => number) | undefined;
  const drawsOf = (event: number) => {
    toJ ??= idMaps(dumpOf(before).meta).toJ;
    const rng = new OracleCaianiRng(
      draws().filter((r) => r.tick === tick && r.event === event),
      { agentId: toJ },
    );
    rng.tick = tick;
    return rng;
  };
  /**
   * Compara contra el volcado y falla con las diferencias que superan la tolerancia. Los campos de
   * `REPORTED_FIELDS` (en su modalidad) que la superan se informan aparte y no hacen fallar el test
   * (reglas-caiani.md, sec. 1, "Tolerancias": campos reportados). Sin `amountTol`, es el evento suelto.
   */
  /**
   * Toda diferencia de estado que no sea un campo reportado es falla. La excusa de las decisiones frágiles dadas vuelta
   * (decisión de Nico, 2026-11-13) se sacó en el paso 6 de d1 (2026-11-17): con el registro de decisiones del oráculo, una
   * frágil distinta se resuelve tomando la rama de JMAB (reglas-caiani.md, sec. 1 y 40; docs/inventario-decisiones.md).
   */
  const check = (s: CaianiState, name: string, label: string, event: number, amountTol?: number, scale?: ScaleSource, carry?: InputCarry, derived?: DerivedRecorder): void => {
    const chained = amountTol !== undefined;
    // Agregados derivados (evento suelto): k µ + el error de entrada de los contratos anotados por el motor.
    const derivedTol =
      derived && carry
        ? (agent: number, field: string) => {
            const t = derived.of(agent, field);
            if (!t) return undefined;
            let e = 0;
            for (const c of t.contracts) e += Math.abs(carry.carry(c));
            return t.rounded + e;
          }
        : undefined;
    const edges = !chained && lastEdges() ? (c: number) => lastEdges()!.get(c) : undefined;
    const r = compareState(s, dumpOf(name), { amountTol, scale, carry: carry?.carry, initialCarry: carry?.initialCarry, derived: derivedTol, derivedValue: carry?.valueCarry, edges });
    checkCompare(r, tick, label, event, chained);
  };
  /** Registro de decisiones de cada modalidad (lo llenan los dos tests de abajo; vitest los corre en orden). */
  let single = new DecisionRecorder();
  let chained = new DecisionRecorder();

  it.skipIf(!available)('el estado reconstruido desde un volcado coincide con el volcado', () => {
    const d = dumpOf(before);
    const r = compareState(stateFromDump(d, runRules), d);
    expect(r.diffs).toEqual([]);
    expect(r.counts.maxAmountDiff).toBe(0);
  }, V3_TIMEOUT);

  // Las reglas del escenario son las del XML de la corrida del oráculo (`Model/modelFile.xml`), propiedad por propiedad.
  it.skipIf(!available || !rules)('las reglas del escenario coinciden con el XML de la corrida del oráculo', () => {
    const xml = readFileSync(`${ORACLE}${run}/Model/modelFile.xml`, 'utf8');
    for (const [key, value] of Object.entries(rules ?? {})) {
      const property = XML_PROPERTY[key];
      if (!property) throw new Error(`${run}: la regla ${key} no tiene propiedad del XML en XML_PROPERTY`);
      const found = [...xml.matchAll(new RegExp(`<property name="${property}" value="([^"]+)"`, 'g'))].map((m) => Number(m[1]));
      expect(found, `${run}: ${property}`).toEqual([value]);
    }
  });

  // Entre test y test vitest solo espera microtareas: sin ceder una macrotarea, el worker no atiende los
  // mensajes de su RPC durante todo el archivo y, pasado el minuto (con los eventos 11–14), vence el
  // temporizador de una llamada ("Timeout calling onTaskUpdate") aunque los tests pasen.
  afterEach(() => new Promise<void>((resolve) => setImmediate(resolve)));

  /** Estado del encadenado: arranca del volcado del principio del tick y lo avanza cada test de abajo. */
  let chainedState: CaianiState | undefined;
  /** Escalas de los flujos del encadenado (reglas-caiani.md, sec. 1). */
  let scales: ChainScales | undefined;
  /**
   * El registro de decisiones del oráculo es obligatorio (paso 6 de d1, 2026-11-17): una corrida de referencia sin
   * `decisions.tsv` es error, no un V3 sin modo oráculo. Se genera con `run-oracle.sh` (o `reference/tools/rerun-decisions.sh`
   * para una corrida que ya existe).
   */
  const requireDecisions = () => {
    if (!decFile) throw new Error(`${run}: falta decisions.tsv(.gz); el V3 corre siempre en modo oráculo (inventario-decisiones, sec. L–M)`);
  };
  /** Suelto (`single`) del evento e. */
  const runSingle = (e: number, ev: Step['run']) => {
    requireDecisions();
    const s = stateFromDump(dumpOf(e === 0 ? before : after(prevEvent(e))), runRules);
    const rng = drawsOf(e);
    const pending = pendingOf(tick, e);
    if (pending) {
      expect(() => ev(s, rng)).toThrow(pending.error);
      console.log(`V3 tick ${tick}, evento ${e}: pendiente de decisión (${pending.why})`);
      return;
    }
    const carry = new InputCarry(s);
    const derived = new DerivedRecorder();
    const inputs = new InputRecorder();
    resetLastEdges();
    const forcedFrom = single.forced.length;
    single.oracle = oracleLines();
    single.toJmab = toJ!;
    // Rama de JMAB del techo del lote de un depósito de hogar: su saldo al cerrar el evento (inventario-decisiones, sec. H).
    single.closeBalance = householdDepositBalances(s, () => dumpOf(after(e)));
    // Operandos agregados: la fragilidad se mide con el operando corregido por su error de entrada (punto 3 de Nico).
    single.inputError = (t) => carry.inputError(t);
    withDecisions(single, e, () => withDerived(derived, () => withInputs(inputs, () => ev(s, rng))));
    expect(rng.remaining).toBe(0);
    // Los bloques del 75 comparten la secuencia de JMAB: se cierra con el último.
    if (Number.isInteger(e) || e === LAST) single.finishEvent(Math.floor(e));
    d1Report('single', `evento ${e}`, e, single, forcedFrom);
    expect(nanFields(s, toJ!)).toEqual([]);
    carry.fromLog(s.ledger.flowLog).fromInputs(inputs);
    const cs = carry.summary();
    if (cs.contracts > 0) console.log(`V3 tick ${tick}, evento ${e}: error de entrada descontado en ${cs.contracts} contratos, máx ${cs.max.toFixed(3)} µ`);
    check(s, after(e), `evento ${e}`, e, undefined, undefined, carry, derived);
  };
  /** Encadenado hasta el evento e (el k-ésimo de la tabla). */
  const runChained = (k: number, e: number, ev: Step['run']) => {
    requireDecisions();
    if (k === 0) {
      const d = dumpOf(before);
      chainedState = stateFromDump(d, runRules);
      scales = new ChainScales(chainedState, V3_CHAIN_RHO, idMaps(d.meta).toJ);
      // Valores al empezar la cadena: S = |v₀|.
      compareState(chainedState, d, { scale: scales });
      scales.commit();
    }
    const s = chainedState;
    const sc = scales;
    if (!s || !sc) throw new Error('falta el estado del encadenado (falló un evento anterior)');
    const rng = drawsOf(e);
    const pending = pendingOf(tick, e);
    if (pending) {
      expect(() => ev(s, rng)).toThrow(pending.error);
      chainedState = undefined; // la cadena se corta acá
      return;
    }
    const snap = sc.snapshot();
    const inputs = new InputRecorder();
    const forcedFrom = chained.forced.length;
    chained.oracle = oracleLines();
    chained.toJmab = toJ!;
    chained.closeBalance = householdDepositBalances(s, () => dumpOf(after(e)));
    // En el encadenado la fragilidad de los montos es 2k µ (aprobado por Nico, 2026-11-16), sin corrección de entrada.
    chained.inputError = null;
    chained.amountTolerance = chainedAmountTol(k + 1);
    withDecisions(chained, e, () => withInputs(inputs, () => ev(s, rng)));
    expect(rng.remaining).toBe(0);
    if (Number.isInteger(e) || e === LAST) chained.finishEvent(Math.floor(e));
    d1Report('chained', `encadenado 0–${e}`, e, chained, forcedFrom);
    expect(nanFields(s, toJ!)).toEqual([]);
    const created = sc.propagate(snap);
    sc.propagateInputs(inputs);
    if (created > 0) console.log(`Escala propagada, tick ${tick}, evento ${e}: ${created} bienes de consumo nuevos`);
    // Después de cada evento, con la tolerancia de la cadena (k + 1 eventos corridos) y la escala de los flujos. Sin corte
    // (paso 6 de d1): una diferencia es falla.
    try {
      check(s, after(e), `encadenado 0–${e}`, e, chainedAmountTol(k + 1), sc);
    } finally {
      sc.commit();
    }
  };
  // Un test por paso, en orden (vitest los corre en orden dentro del describe): suelto y encadenado intercalados.
  it.skipIf(!available).each(steps.map((x) => [x.name, x] as const))('%s', (_name, { kind, k, e, run: ev }) => (kind === 'single' ? runSingle(e, ev) : runChained(k, e, ev)), V3_TIMEOUT);

  it.skipIf(!available)('decisiones: frágiles por evento y dadas vuelta entre el suelto y el encadenado', () => {
    console.log(`Decisiones, tick ${tick}, cada evento suelto:\n  ${summarizeDecisions(single.log).join('\n  ')}`);
    console.log(`Decisiones, tick ${tick}, encadenados:\n  ${summarizeDecisions(chained.log).join('\n  ')}`);
    // Decisiones que se dan vuelta entre el encadenado y el evento suelto (que arranca del estado de JMAB). Con `range`, solo
    // los eventos del suelto (el encadenado corre también los anteriores).
    // Con `excluded`, solo los eventos que corren en los dos.
    const both = (ev: string) => (!range || Number(ev) >= range.from) && Number(ev) <= chainEnd;
    const chainedLog = range ? Object.fromEntries(Object.entries(chained.log).filter(([ev]) => both(ev))) : chained.log;
    const singleLog = range ? Object.fromEntries(Object.entries(single.log).filter(([ev]) => both(ev))) : single.log;
    const { flips, lengthMismatch } = compareOutcomes(singleLog, chainedLog);
    console.log(`Decisiones dadas vuelta, tick ${tick}: ${flips.length}`, JSON.stringify(flips.slice(0, 10)), lengthMismatch);
    console.log(`d1, tick ${tick}: suelto ${JSON.stringify(d1Totals.single)}, encadenado ${JSON.stringify(d1Totals.chained)}`);
    if (FULL && !ONLY_EVENTS && !only) expect(lengthMismatch).toEqual([]);
  });
});

describe('arnés del V3: términos de grupo del error de entrada (derived.ts)', () => {
  const dump = `${ORACLE}p3-t50/state/tick-50.jsonl`;
  it.skipIf(!dumpExists(dump))('un grupo da el mismo ε que expandirlo con los coeficientes multiplicados (también anidado)', () => {
    const s = stateFromDump(readDump(dump));
    const flat: InputTerm[] = Object.values(s.ledger.contracts)
      .slice(0, 2000)
      .map((c, k) => ({ contract: c.id, coef: (k % 7) - 3 }));
    const rec = new InputRecorder();
    rec.values.set('1:a', [
      { group: flat, coef: 0.37 },
      { group: flat, coef: -1.2 },
      { group: [{ group: flat, coef: 2 }], coef: 0.5 },
    ]);
    rec.values.set('1:b', scaleTerms(flat, 0.37 - 1.2 + 1));
    const carry = new InputCarry(s).fromInputs(rec);
    const a = carry.valueCarry(1, 'a')!;
    const b = carry.valueCarry(1, 'b')!;
    expect(b).not.toBe(0);
    expect(Math.abs(a - b)).toBeLessThan(1e-12 * Math.max(1, Math.abs(b)));
  });
});

describe('arnés del V3: error de entrada de una operación fuera de un lote (derivedContract, evento 37)', () => {
  const run = `${ORACLE}p3-s102-t292/`;
  const dump = `${run}state/tick-292-ev-36.jsonl`;
  it.skipIf(!dumpExists(dump))('el adelanto del banco 8256 (tick 292, semilla 102) lleva el δ de advancesDemand a su saldo, su monto inicial y las reservas', () => {
    const d = readDump(dump);
    const { toJ } = idMaps(d.meta);
    const s = stateFromDump(d);
    const bank = s.banks.find((b) => toJ(b.id) === 8256)!;
    // δ = advancesDemand en µ (port) − el de JMAB en µ: 994,90… unidades, redondeado a µ en el volcado.
    const delta = INPUT_FIELDS.get(s)!.get(`${bank.id}:advancesDemand`)!;
    expect(Math.abs(delta)).toBeGreaterThan(0);
    expect(Math.abs(delta)).toBeLessThanOrEqual(0.5);
    const reserves = contractIds(s.ledger, bank.id, 'assets', 'reserves')[0]!;
    const ownReserves = s.ledger.contracts[reserves]!.amount - INPUT_VALUES.get(s)!.get(reserves)!;
    const draws = parseDraws(readFileSync(`${run}draws.tsv`, 'utf8')).filter((x) => x.tick === 292 && x.event === 37);
    const rng = new OracleCaianiRng(draws, { agentId: toJ });
    rng.tick = 292;
    const carry = new InputCarry(s);
    const rec = new InputRecorder();
    withInputs(rec, () => reservesMarketBaselEvent(s, rng));
    carry.fromLog(s.ledger.flowLog).fromInputs(rec);
    const advances = contractIds(s.ledger, bank.id, 'liabilities', 'advance');
    const advance = advances[advances.length - 1]!;
    expect(s.ledger.contracts[advance]!.amount).toBe(bank.advancesDemand);
    expect(rec.contracts.map((f) => [f.contract, f.field ?? 'saldo'])).toEqual([
      [advance, 'saldo'],
      [advance, 'initialAmount'],
      [reserves, 'saldo'],
    ]);
    // Adelanto nuevo: sin saldo de entrada, su error es solo el del pedido.
    expect(carry.carry(advance)).toBe(delta);
    expect(carry.initialCarry(advance)).toBe(delta);
    // Reservas: el redondeo de su saldo inicial más el del pedido.
    expect(carry.carry(reserves)).toBeCloseTo(ownReserves + delta, 12);
  });
});

describe('pedido residual de crédito redondeado a 1 µ: qué préstamo recibe la zombi (reglas-caiani.md, sec. 37)', () => {
  const run = `${ORACLE}p3-s102-t300/`;
  const dump = `${run}state/tick-300-ev-9.jsonl`;
  it.skipIf(!dumpExists(dump))('tick 300, semilla 102: 8204 y 8227 activadas con 1 µ reciben un préstamo de 0 y el evento 10 coincide con JMAB', () => {
    const d = readDump(dump);
    const { toJ } = idMaps(d.meta);
    const s = stateFromDump(d);
    // En JMAB las dos piden un residuo (~10⁻¹⁴ y ~10⁻¹³) y quedan activas; el port las tiene en 0 e inactivas. Con un pedido
    // de JMAB entre 0,5 y 1 µ (14 casos en 7 semillas), el port tendría 1 µ y las activaría: se fuerza eso.
    const zombies = s.consumptionFirms.filter((f) => [8204, 8227].includes(toJ(f.id)));
    expect(zombies).toHaveLength(2);
    for (const f of zombies) {
      expect(f.creditDemanded).toBe(0);
      // Sin préstamos ni capital: recupero esperado = 0 / 0 = NaN, rendimiento NaN para todo monto, oferta 0.
      expect(contractIds(s.ledger, f.id, 'liabilities', 'loan')).toHaveLength(0);
      expect(f.capitalGoods).toHaveLength(0);
      f.creditDemanded = 1;
      f.active[MKT.CREDIT] = true;
    }
    const draws = parseDraws(readFileSync(`${run}draws.tsv`, 'utf8')).filter((x) => x.tick === 300 && x.event === 10);
    const rng = new OracleCaianiRng(draws, { agentId: toJ });
    rng.tick = 300;
    creditMarketEvent(s, rng);
    // Con las dos activas, el port consume exactamente los sorteos de JMAB.
    expect(rng.remaining).toBe(0);
    for (const f of zombies) {
      const loans = contractIds(s.ledger, f.id, 'liabilities', 'loan');
      expect(loans.map((c) => s.ledger.contracts[c]!.amount)).toEqual([0]); // préstamo de 0, como JMAB
      expect(f.creditDemanded).toBe(1); // le queda el pedido: sigue activa, como JMAB
      expect(f.active[MKT.CREDIT]).toBe(true);
    }
    // El resto del estado, igual que JMAB después del evento 10; las únicas diferencias son el pedido de las dos (1 µ contra
    // ~10⁻¹⁴, dentro de la tolerancia de 2 µ).
    const r = compareState(s, readDump(`${run}state/tick-300-ev-10.jsonl`));
    expect(r.diffs).toEqual([]);
  });
});

describe('arnés del V3: ratio de capital indeterminado en la comparación del estado (reglas-caiani.md, sec. 40)', () => {
  const dump = `${ORACLE}p3-s102-t300/state/tick-300.jsonl`;
  it.skipIf(!dumpExists(dump))('tick 300, semilla 102: el banco 8258 (−∞ en JMAB, rezago del patrimonio −2,9·10⁻¹¹) no se compara; con numerador > 2 µ sí', () => {
    const d = readDump(dump);
    const { toJ } = idMaps(d.meta);
    const s = stateFromDump(d);
    const b = s.banks.find((x) => toJ(x.id) === 8258)!;
    // Del volcado: −2,9·10⁻¹¹ / 0 = −∞, como JMAB. Indeterminado en los dos lados: no se compara y no es diferencia.
    expect(b.capitalRatio).toBe(-Infinity);
    let r = compareState(s, d);
    expect(r.diffs).toEqual([]);
    expect(r.indeterminate).toEqual(['banco 8258 ratio de capital']);
    // El port con 0/0 = NaN (patrimonio 0 µ, el caso del encadenado): sigue indeterminado.
    b.capitalRatio = NaN;
    b.lags[LAG.NETWEALTH]![299] = 0;
    r = compareState(s, d);
    expect(r.diffs).toEqual([]);
    expect(r.indeterminate).toHaveLength(1);
    // Numerador del port de 3 µ (> 2 µ): ya no es indeterminado, y +∞ contra −∞ de JMAB es diferencia.
    b.capitalRatio = Infinity;
    b.lags[LAG.NETWEALTH]![299] = 3e-6;
    r = compareState(s, d);
    expect(r.indeterminate).toEqual([]);
    expect(r.diffs.some((x) => x.includes('banco 8258 ratio de capital (no finito)'))).toBe(true);
  });
});
