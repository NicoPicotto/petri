/**
 * Verificación de la instrumentación del oráculo (d1, paso 2; docs/inventario-decisiones.md y reglas-caiani.md, sec. 40):
 * corre cada evento suelto del port desde el volcado de JMAB y empareja su secuencia de decisiones con el `decisions.tsv`
 * del oráculo, evento por evento: mismo lugar, en el mismo orden, mismo agente (donde el port lo pasa), mismo resultado
 * (salvo frágiles) y operandos dentro de la tolerancia de su clase. Un operando muy lejos indica que la línea de JMAB no es
 * la misma comparación. Solo lee; no fuerza nada.
 *
 * Mientras el port no tenga los cambios del paso 3, se descuentan del lado de JMAB los registros nuevos (B1–B5, y B6 en los
 * eventos 18 y 35) y se traducen los dos nombres de F2. Salida: reference/p0/runs/oracle/decisions-align.txt.
 * Correr desde packages/engine:
 *   RUN=p3-t133-d1 DUMPS=p3-t133 TICK=133 npx vitest run -c ../../reference/tools/vitest.tools.config.ts decisions-align
 */
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { it } from 'vitest';
import * as C from '../../packages/engine/src/caiani';
import { InputCarry } from '../../packages/engine/test/support/input-carry';
import { dumpExists, idMaps, readDump, stateFromDump } from '../../packages/engine/test/support/jmab-dump';

const ORACLE = fileURLToPath(new URL('../p0/runs/oracle/', import.meta.url));
const RUN = process.env.RUN ?? 'p3-t133-d1';
const DUMPS = process.env.DUMPS ?? RUN;
const TICK = Number(process.env.TICK ?? 133);
const MICRO = 1_000_000;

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
];

/**
 * Con PORT_SIN_PASO3=1 se descuentan del lado de JMAB los registros nuevos (B1–B5, y B6 en el 18 y el 35) y se traducen
 * los nombres de F2, como antes del paso 3. Sin eso (por defecto), el port ya los tiene.
 */
const OLD_PORT = process.env.PORT_SIN_PASO3 === '1';
const NEW_SITES = new Set(
  OLD_PORT
    ? [
        'ConsumptionFirm/CapitalFirm.computeCreditDemand pedido > 0',
        'ConsumptionFirm.computeCreditDemand (int) inventario',
        'ConsumptionFirm.produce inventario > 0',
        'FirmBankruptcyFireSales.bankrupt deuda ≠ 0',
        'Households.updateExpectations (int)(qty + cantidad)',
      ]
    : [],
);
const REALLOCATE = 'AbstractMechanism.reallocateLiquidity reunido < monto';
/** F2: nombres del port → nombre único por línea de JMAB. */
const RENAME: Record<string, string> = {
  'ConsumptionFirm.getPriceLowerBound Math.round(trabajadores)': 'ConsumptionFirm.getRequiredWorkers Math.round(trabajadores)',
  'FixedShareOfProfitsToPopulationAsShareOfWealthDividends.payDividends ganancia > 0 (banco)': 'FixedShareOfProfitsToPopulationAsShareOfWealthDividends.payDividends ganancia > 0',
};

interface PortDecision {
  site: string;
  outcome: number;
  a: number;
  b: number;
  /** Error de entrada anotado de cada operando (µ), si el lugar pasa términos (operandos agregados). */
  ea: number;
  eb: number;
  distance: number;
  tolerance: C.Tolerance;
  agent?: number;
}

class SequenceRecorder extends C.DecisionRecorder {
  readonly seq: PortDecision[] = [];
  private pending: [number, number] = [0, 0];
  constructor(private readonly carry: InputCarry) {
    super();
  }
  override decide(
    site: string,
    outcome: number,
    a: number,
    b: number,
    tolerance: C.Tolerance,
    scale: number | undefined,
    agent: number | undefined,
    integer: boolean,
    opts: C.DecisionOptions | undefined,
  ): number {
    this.pending = [
      opts?.inputs?.a ? this.carry.inputError(opts.inputs.a) : 0,
      opts?.inputs?.b ? this.carry.inputError(opts.inputs.b) : 0,
    ];
    return super.decide(site, outcome, a, b, tolerance, scale, agent, integer, opts);
  }
  override record(site: string, outcome: number, a: number, b: number, distance: number, tolerance: C.Tolerance, agent?: number): void {
    super.record(site, outcome, a, b, distance, tolerance, agent);
    this.seq.push({ site: RENAME[site] ?? site, outcome, a, b, ea: this.pending[0], eb: this.pending[1], distance, tolerance, agent });
    this.pending = [0, 0];
  }
}

interface JLine {
  seq: number;
  event: number;
  site: string;
  agent: number;
  outcome: number;
  a: number;
  b: number;
}

function readDecisions(): JLine[] {
  const base = `${ORACLE}${RUN}/decisions.tsv`;
  const text = existsSync(base) ? readFileSync(base, 'utf8') : gunzipSync(readFileSync(base + '.gz')).toString('utf8');
  const out: JLine[] = [];
  for (const l of text.split('\n')) {
    if (!l) continue;
    const f = l.split('\t');
    if (Number(f[1]) !== TICK) continue;
    out.push({ seq: Number(f[0]), event: Number(f[2]), site: f[3]!, agent: Number(f[4]), outcome: Number(f[5]), a: Number(f[6]), b: Number(f[7]) });
  }
  return out;
}

/** Desvío de un operando del port respecto del de JMAB, en la escala de su clase (µ en montos; relativo en double). */
function deviation(p: number, j: number, tol: C.Tolerance): number {
  if (p === j) return 0;
  if (!Number.isFinite(p) || !Number.isFinite(j)) return Number.isNaN(p) && Number.isNaN(j) ? 0 : Infinity;
  if (tol === 'amount') return Math.abs(p - j);
  const s = Math.max(Math.abs(p), Math.abs(j));
  return s === 0 ? 0 : Math.abs(p - j) / s;
}

it('emparejamiento de las decisiones del port con el registro del oráculo', () => {
  const all = readDecisions();
  const draws = C.parseDraws(readFileSync(`${ORACLE}${DUMPS}/draws.tsv`, 'utf8')).filter((r) => r.tick === TICK);
  const dir = `${ORACLE}${DUMPS}/state/`;
  const out: string[] = [`Emparejamiento port ↔ oráculo, ${RUN}, tick ${TICK} (volcados de ${DUMPS})`, ''];
  const devBySite = new Map<string, { tol: C.Tolerance; maxA: number; maxB: number; n: number; corrA: number; corrB: number; eps: number }>();
  let totalPort = 0;
  let totalJ = 0;
  let totalDropped = 0;
  let badEvents = 0;
  let before = `${dir}tick-${TICK}.jsonl`;
  for (const ev of EVENTS) {
    const after = `${dir}tick-${TICK}-ev-${ev.e}.jsonl`;
    if (!dumpExists(after)) {
      out.push(`evento ${ev.e}: sin volcado`);
      continue;
    }
    const d = readDump(before);
    before = after;
    const { toJ } = idMaps(d.meta);
    const s = stateFromDump(d);
    const rng = new C.OracleCaianiRng(draws.filter((r) => r.event === ev.e), { agentId: toJ });
    rng.tick = TICK;
    const rec = new SequenceRecorder(new InputCarry(s));
    let err = '';
    try {
      C.withDecisions(rec, ev.e, () => ev.run(s, rng));
    } catch (e) {
      err = ` (el port tiró: ${(e as Error).message.slice(0, 100)})`;
    }
    const jAll = all.filter((x) => x.event === ev.e);
    const j = jAll.filter((x) => !NEW_SITES.has(x.site) && !(OLD_PORT && x.site === REALLOCATE && (ev.e === 18 || ev.e === 35)));
    const dropped = jAll.length - j.length;
    totalDropped += dropped;
    const p = rec.seq;
    totalPort += p.length;
    totalJ += j.length;
    let firstBad = -1;
    let why = '';
    let outcomeDiff = 0;
    const n = Math.min(p.length, j.length);
    for (let i = 0; i < n; i++) {
      const x = p[i]!;
      const y = j[i]!;
      if (x.site !== y.site) {
        firstBad = i;
        why = `lugar: port "${x.site}" contra JMAB "${y.site}"`;
        break;
      }
      if (x.agent !== undefined && y.agent >= 0 && toJ(x.agent) !== y.agent) {
        firstBad = i;
        why = `agente: port ${toJ(x.agent)} contra JMAB ${y.agent} en "${x.site}"`;
        break;
      }
      const f = x.tolerance === 'amount' ? MICRO : 1;
      const da = deviation(x.a, y.a * f, x.tolerance);
      const db = deviation(x.b, y.b * f, x.tolerance);
      const k = devBySite.get(x.site) ?? { tol: x.tolerance, maxA: 0, maxB: 0, n: 0, corrA: 0, corrB: 0, eps: 0 };
      // Con el error de entrada anotado descontado (operandos agregados, punto 3 de Nico): lo que el registrador compara.
      k.corrA = Math.max(k.corrA, deviation(x.a - x.ea, y.a * f, x.tolerance));
      k.corrB = Math.max(k.corrB, deviation(x.b - x.eb, y.b * f, x.tolerance));
      k.eps = Math.max(k.eps, Math.abs(x.ea), Math.abs(x.eb));
      k.maxA = Math.max(k.maxA, da);
      k.maxB = Math.max(k.maxB, db);
      k.n++;
      devBySite.set(x.site, k);
      if (x.outcome !== y.outcome) {
        outcomeDiff++;
        if (outcomeDiff <= 3) out.push(`  evento ${ev.e} #${i}: resultado distinto en "${x.site}" (port ${x.outcome}, JMAB ${y.outcome}; a ${x.a} / ${y.a * f}, b ${x.b} / ${y.b * f}; distancia del port ${x.distance.toExponential(2)})`);
      }
    }
    if (firstBad < 0 && p.length !== j.length) {
      firstBad = n;
      why = `largo: port ${p.length}, JMAB ${j.length} (sigue ${p.length > j.length ? `el port con "${p[n]!.site}"` : `JMAB con "${j[n]!.site}"`})`;
    }
    if (firstBad >= 0) badEvents++;
    out.push(
      `evento ${ev.e}: port ${p.length}, JMAB ${j.length} (+${dropped} registros nuevos sin par todavía)` +
        (firstBad >= 0 ? `; DESALINEADO en la posición ${firstBad}: ${why}` : '; alineado') +
        (outcomeDiff ? `; ${outcomeDiff} resultados distintos` : '') +
        err,
    );
  }
  out.push('', `Total: port ${totalPort}, JMAB ${totalJ} (+${totalDropped} nuevos); eventos desalineados: ${badEvents}`, '');
  out.push('Desvío máximo de los operandos por lugar (µ en montos; relativo en double):');
  for (const [site, k] of [...devBySite].sort())
    out.push(
      `  ${site} [${k.tol}]: n ${k.n}, a ${k.maxA.toExponential(2)}, b ${k.maxB.toExponential(2)}` +
        (k.eps > 0 ? `; |ε| máx ${k.eps.toExponential(2)}, corregidos: a ${k.corrA.toExponential(2)}, b ${k.corrB.toExponential(2)}` : ''),
    );
  writeFileSync(`${ORACLE}decisions-align.txt`, out.join('\n') + '\n');
}, 3_600_000);
