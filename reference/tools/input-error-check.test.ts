/**
 * Control de las anotaciones del error de entrada (P3, 2026-11-14; pedido de Nico: un descuento inflado puede tapar una
 * discrepancia real). Solo lee; no toca el motor (los cambios de abajo son solo durante la corrida B, en este proceso).
 * Para cada evento suelto pedido:
 * - estado A: el de siempre (`stateFromDump`: saldos y campos en µ, redondeados);
 * - estado B: el mismo volcado con los valores de JMAB en `double` (saldos, montos iniciales, campos en µ), sin redondear;
 * - el evento corre sobre A y sobre B con los mismos sorteos del oráculo. En B se aflojan las aserciones de enteros
 *   (`Number.isSafeInteger` acepta cualquier finito) y el lote no se cierra: se leen sus pagos pendientes.
 * Error de entrada verdadero de cada pago: monto en A − monto en B (µ, `double`, antes del redondeo del lote); de cada
 * valor anotado con `derivedValue`: valor en A − valor en B. Se compara con lo que anota el motor (Σ coeficiente × δ, con
 * δ = entrada en A − entrada en B). Informa, por evento y tipo, el peor |anotado − verdadero| de lo anotado, y la magnitud
 * del error verdadero de lo que no está anotado. Si la secuencia de pagos de A y B no coincide (una decisión se dio vuelta
 * entre los dos), el evento se marca y no se compara.
 * Operaciones fuera de un lote (`open`, `credit`, `debit`, `pay` directos; 2026-11-16, con la anotación `derivedContract` del
 * adelanto del evento 37): por contrato, verdadero = Σ variaciones en A − Σ variaciones en B de los registros del `flowLog`
 * fuera de los lotes, **antes del primer cierre de un lote** (después, B sigue con saldos sin liquidar y no es comparable;
 * se informa cuántos quedan sin comparar). Esperado = Σ ε de sus `derivedContract` + el δ que le llega por traspasos de
 * saldos enteros (la regla del `InputCarry`, sobre esos mismos registros). El monto inicial anotado de un contrato abierto
 * en el evento: inicial en A − inicial en B. Mismos umbrales que los pagos.
 * Correr desde packages/engine: npx vitest run -c ../../reference/tools/vitest.tools.config.ts input-error-check
 * Cuota antes del redondeo (2026-11-16): si el motor da `exact` en una anotación (`derivedContract`, `derivedValue`), el
 * verdadero es exact en A − exact en B (B corre con su propio registrador), sin el redondeo de salida del evento (restos
 * mayores del 28, arrastre del 8); el umbral es el de los pagos (0,1 µ).
 * Variables: TICKS=1,50 EVENTS=24,25 (por defecto, las corridas de `RUN` y los eventos 8, 10, 18–37 y 75).
 */
import { expect, it } from 'vitest';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import * as C from '../../packages/engine/src/caiani';
import { INPUT_FIELDS, INPUT_VALUES, idMaps, readDump, stateFromDump } from '../../packages/engine/test/support/jmab-dump';
import { InputCarry } from '../../packages/engine/test/support/input-carry';
import { ALL_RUNS } from '../../packages/engine/test/support/v3-runs';

const ORACLE = fileURLToPath(new URL('../p0/runs/oracle/', import.meta.url));
const RUN: Record<number, string> = {
  1: 'p3-t1', 50: 'p3-t50', 81: 'p3-t81', 108: 'p3-t108', 128: 'p3-t128', 133: 'p3-t133', 146: 'p3-t146', 161: 'p3-t161',
  292: 'p3-s102-t292', 293: 'p3-s102-t293', 300: 'p3-s102-t300', 103: 'p3-s104-t103',
  // Depósito de hogar negativo (pedido de Nico, 2026-11-25): las corridas del V3 en γ2 = 0 (test/support/v3-runs.ts).
  91: 'p5-neg-g20-s2', 204: 'p5-neg-g20-s6', 207: 'p5-neg-g20-s29', 222: 'p5-neg-g20-s11', 223: 'p5-neg-g20-s11',
};
/** Reglas de cada corrida (las de `ALL_RUNS`: los escenarios de V5 encima de las del base). */
const RULES_OF = new Map(ALL_RUNS.map((r) => [r.tick, r.rules ? { ...C.RULES, ...r.rules } : C.RULES]));
/** Eventos fuera de la comparación (`excluded` de `ALL_RUNS`, limitación documentada): no se controlan (se anota en la salida). */
const EXCLUDED_OF = new Map<number, { events: readonly number[]; why: string } | undefined>(ALL_RUNS.map((r) => [r.tick, r.excluded]));
// Hasta el 2026-11-25 el tick 222, evento 19, estaba fuera del control: la anotación del segundo traspaso parcial de una
// empresa usaba el δ del saldo inicial del destino. Corregida ese día con el OK de Nico (`capitalPurchase`, events.ts).
const EV: Record<number, (s: C.CaianiState, r: C.CaianiRng) => unknown> = {
  // 2026-11-16 (pedido de Nico): también los eventos 8 (intereses de depósitos) y 10 (mercado de crédito).
  8: (s) => C.depositInterestEvent(s), 10: C.creditMarketEvent,
  18: C.consumptionMarketEvent, 19: C.capitalMarketSecondStepEvent, 20: (s) => C.creditInterestsEvent(s), 21: C.wagePaymentEvent,
  22: (s) => C.bondInterestEvent(s), 23: (s) => C.advanceInterestEvent(s), 24: (s) => C.taxesEvent(s), 25: (s) => C.dividendsEvent(s),
  26: (s) => C.depositDemandEvent(s), 27: C.depositMarketEvent, 28: C.bankBankruptcyEvent,
  // Tanda 29–37 (2026-11-15): sin lotes de pagos; la anotación nueva es el `derivedValue` de `advancesDemand` (evento 36).
  29: (s) => C.bondSupplyEvent(s), 30: C.bondMarketFirstStepEvent, 31: (s) => C.bondDemandEvent(s), 32: (s) => C.reservesDemandBondEvent(s),
  33: C.reservesMarketBondEvent, 34: (s) => C.cbBondsPurchasesEvent(s), 35: C.bondMarketSecondStepEvent, 36: (s) => C.reservesDemandBaselEvent(s),
  37: C.reservesMarketBaselEvent,
  // 2026-11-16: el 75 entero (arranca del volcado del 74); rezagos de patrimonio y de morosidad, observación de depósitos.
  75: (s) => C.updateExpectationsEvent(s),
};
const TICKS = (process.env.TICKS ?? Object.keys(RUN).join(',')).split(',').map(Number);
const EVENTS = (process.env.EVENTS ?? Object.keys(EV).join(',')).split(',').map(Number);

/** Corre el evento sobre el estado B (valores de JMAB en double): aserciones de enteros flojas y lote sin cerrar. */
function runLoose(s: C.CaianiState, ev: (s: C.CaianiState, r: C.CaianiRng) => unknown, rng: C.CaianiRng): { pending: C.PendingPayment[]; firstSettle: number | undefined } {
  const isSafe = Number.isSafeInteger;
  const settle = C.PaymentBatch.prototype.settle;
  const paySplit = C.PaymentBatch.prototype.paySplit;
  let pending: C.PendingPayment[] = [];
  let closed = false;
  let firstSettle: number | undefined;
  Number.isSafeInteger = ((x: unknown) => typeof x === 'number' && Number.isFinite(x)) as typeof Number.isSafeInteger;
  C.PaymentBatch.prototype.settle = function (this: C.PaymentBatch) {
    firstSettle ??= s.ledger.flowLog.length;
    pending = [...this.pending];
    closed = true;
    const self = this as unknown as { settled: boolean; rounded: number[] };
    self.settled = true;
    self.rounded = this.pending.map((p) => p.amount);
    return { payments: pending.length, relaxed: false, maxPaymentDiff: 0, maxGroupDiff: 0, edges: new Map() };
  };
  // La regla vigente de `paySplit`, importada del motor (`splitShares`; pedido de Nico, 2026-11-19: antes era una copia con
  // la regla anterior al 2026-11-17, "el último de la lista"), sin la verificación de la suma entera (en B el total no es
  // entero).
  C.PaymentBatch.prototype.paySplit = function (this: C.PaymentBatch, _from, total, weights, payOne) {
    const r = C.splitShares(total, weights);
    // OLD_PAYSPLIT=1 (solo diagnóstico, 2026-11-19): la copia anterior, con "el último de la lista" (regla previa al 2026-11-17).
    const { x, last, S } = process.env.OLD_PAYSPLIT === '1' ? oldSplit(total, weights) : r;
    if (r.last < weights.length - 1) {
      trailingZeroSplits.B += 1;
      trailingZeroSplits.where.push(`B: ${weights.length} pesos, último > 0 en ${r.last}`);
    }
    // En B el total no es entero y la garantía de `paySplit` no vale: se ajusta la parte de `last` (en ulp) para que la
    // suma sea exactamente el total y la cuenta quede en 0 como en A (si no, B ve una "liquidez" residual de 10⁻⁹ y
    // toma otra rama). Solo en el diagnóstico.
    let xl = total - S;
    for (let k = 0; k < 8 && S + xl !== total; k++) xl += total - (S + xl);
    x[last] = xl;
    x.forEach((xi, i) => payOne(i, xi));
    return x;
  };
  try {
    ev(s, rng);
  } catch (err) {
    // Lo que falla después de leer el lote (las quitas del final de una quiebra, con residuos de punto flotante de B)
    // no importa: los pagos ya se leyeron.
    if (!closed) throw err;
  } finally {
    Number.isSafeInteger = isSafe;
    C.PaymentBatch.prototype.settle = settle;
    C.PaymentBatch.prototype.paySplit = paySplit;
  }
  return { pending, firstSettle };
}

let pendingA: C.PendingPayment[] = [];
const origSettle = C.PaymentBatch.prototype.settle;
const origPaySplit = C.PaymentBatch.prototype.paySplit;
/** Repartos de `paySplit` con pesos 0 al final de la lista (donde la regla vigente y la anterior al 2026-11-17 difieren), en A y en B. */
const trailingZeroSplits = { A: 0, B: 0, where: [] as string[] };
/** La copia de `paySplit` que tenía el control hasta el 2026-11-19 (regla anterior al 2026-11-17), solo para OLD_PAYSPLIT=1. */
function oldSplit(total: number, weights: readonly number[]): { x: number[]; last: number; S: number } {
  let W = 0;
  for (const w of weights) W += w;
  const x: number[] = [];
  let S = 0;
  for (let i = 0; i < weights.length - 1; i++) {
    const xi = (total * weights[i]!) / W;
    x.push(xi);
    S += xi;
  }
  x.push(0);
  return { x, last: weights.length - 1, S };
}

it('control de las anotaciones del error de entrada', async () => {
  const out: string[] = ['tick\tevento\ttipo\tanotados\tpeorDesvío\tpeorVerdadero\tnoAnotados\tpeorNoAnotado'];
  const notes: string[] = [];
  /** Fuera de umbral (normas de Nico, 2026-11-14): pagos y rezagos ≤ 0,1 µ; montos guardados en µ < 1 µ; pagos de un solo lado ≤ 10⁻⁶ µ. */
  const failures: string[] = [];
  for (const tick of TICKS) {
    const dir = `${ORACLE}${RUN[tick]}/state/`;
    const draws = C.parseDraws(readFileSync(`${ORACLE}${RUN[tick]}/draws.tsv`, 'utf8'));
    for (const e of EVENTS) {
      const excl = EXCLUDED_OF.get(tick);
      if (excl?.events.includes(e)) {
        notes.push(`tick ${tick}, evento ${e}: no se controla (${excl.why})`);
        continue;
      }
      // Ceder una macrotarea por evento: con once corridas y los eventos 18–37 el test dura ~6 minutos y, sin ceder, el
      // worker no atiende su RPC y vitest informa "Timeout calling onTaskUpdate" (2026-11-16; como en el V3, sec. 1).
      await new Promise((r) => setImmediate(r));
      const dump = readDump(`${dir}tick-${tick}-ev-${e - 1}.jsonl`);
      const { toJ } = idMaps(dump.meta);
      const rngOf = () => {
        const r = new C.OracleCaianiRng(draws.filter((x) => x.tick === tick && x.event === e), { agentId: toJ });
        r.tick = tick;
        return r;
      };
      // Estado A y sus δ.
      const A = stateFromDump(dump, RULES_OF.get(tick) ?? C.RULES);
      const jv = INPUT_VALUES.get(A)!;
      const jf = INPUT_FIELDS.get(A)!;
      // Estado B: el mismo volcado con los valores de JMAB.
      const B = stateFromDump(dump, RULES_OF.get(tick) ?? C.RULES);
      for (const c of Object.values(B.ledger.contracts)) {
        const v = jv.get(c.id);
        if (v !== undefined) c.amount = v;
        const ia = jf.get(`contrato:${c.id}:initialAmount`);
        if (ia !== undefined) c.initialAmount = (c.initialAmount as number) - ia;
      }
      // "0 en µ es 0" en B (aprobado por Nico el 2026-11-25; antes, solo préstamos y adelantos en el evento 75, desde el
      // 2026-11-16): todo contrato que JMAB deja con un residuo de punto flotante (|saldo| < 10⁻⁶ µ; en A y en el port es 0) queda
      // en 0 también en B. Caso que lo pidió: la última cuota de un préstamo, que JMAB deja en −4,26·10⁻¹⁴ unidades (s6, tick
      // 204: la quiebra del evento 21 lo cargaba en B como un lugar negativo); en el 75, `cleanup` lo tomaría como un
      // vencimiento con saldo.
      for (const c of Object.values(B.ledger.contracts)) if (c.amount !== 0 && Math.abs(c.amount) < 1e-6) c.amount = 0;
      const agentsB = new Map<number, Record<string, number>>();
      for (const a of [...B.households, ...B.consumptionFirms, ...B.capitalFirms, ...B.banks, B.centralBank]) agentsB.set(a.id, a as unknown as Record<string, number>);
      for (const [key, d] of jf) {
        const m = /^(\d+):([A-Za-z]+)$/.exec(key);
        if (!m) continue;
        const a = agentsB.get(Number(m[1]));
        if (a) a[m[2]!] = a[m[2]!]! - d;
      }
      // δ de cada entrada: A − B, al empezar.
      const deltaContract = new Map<number, number>();
      const startA = new Map<number, number>();
      for (const c of Object.values(A.ledger.contracts)) {
        deltaContract.set(c.id, c.amount - (B.ledger.contracts[c.id]?.amount ?? c.amount));
        startA.set(c.id, c.amount);
      }
      const groupCache = new Map<readonly C.InputTerm[], number>();
      const eps = (terms: readonly C.InputTerm[]): number => {
        let x = 0;
        for (const t of terms) {
          if ('group' in t) {
            let g = groupCache.get(t.group);
            if (g === undefined) {
              g = eps(t.group);
              groupCache.set(t.group, g);
            }
            x += t.coef * g;
          } else if ('contract' in t && t.field) x += t.coef * (jf.get(`contrato:${t.contract}:${t.field}`) ?? 0);
          else if ('contract' in t) x += t.coef * (deltaContract.get(t.contract) ?? 0);
          else x += t.coef * (jf.get(`${t.agent}:${t.field}`) ?? 0);
        }
        return x;
      };
      // Corrida A (con el registrador de entradas) y corrida B.
      const rec = new C.InputRecorder();
      pendingA = [];
      const logStartA = A.ledger.flowLog.length;
      const logStartB = B.ledger.flowLog.length;
      const carryA = new InputCarry(A);
      let firstSettleA: number | undefined;
      let lastSettleEndA = 0;
      C.PaymentBatch.prototype.settle = function (this: C.PaymentBatch) {
        firstSettleA ??= A.ledger.flowLog.length;
        pendingA = [...this.pending];
        const r = origSettle.call(this);
        lastSettleEndA = A.ledger.flowLog.length;
        return r;
      };
      C.PaymentBatch.prototype.paySplit = function (this: C.PaymentBatch, from, total, weights, payOne) {
        if (weights.length > 0 && weights[weights.length - 1] === 0) {
          trailingZeroSplits.A += 1;
          trailingZeroSplits.where.push(`A: tick ${tick}, evento ${e}`);
        }
        return origPaySplit.call(this, from, total, weights, payOne);
      };
      try {
        C.withInputs(rec, () => EV[e]!(A, rngOf()));
      } finally {
        C.PaymentBatch.prototype.settle = origSettle;
        C.PaymentBatch.prototype.paySplit = origPaySplit;
      }
      let pendingB: C.PendingPayment[];
      const recB = new C.InputRecorder();
      let firstSettleB: number | undefined;
      try {
        ({ pending: pendingB, firstSettle: firstSettleB } = C.withInputs(recB, () => runLoose(B, EV[e]!, rngOf())));
      } catch (err) {
        // Falla del control, no nota (Nico, 2026-11-20): un evento sin estado B queda sin verificar.
        failures.push(`tick ${tick}, evento ${e}: la corrida B falló (${String(err).slice(0, 120)})`);
        continue;
      }
      // Pagos: verdadero y anotado por clave (cuenta que paga, cuenta que cobra, tipo).
      const key = (from: number, to: number, kind: string) => `${from}>${to}:${kind}`;
      // `whole`: traspaso de un saldo entero (lo cubre la regla de traspasos enteros del `InputCarry`, no una anotación):
      // el monto es el saldo inicial de la cuenta que paga, o el de un préstamo en su última cuota; su error esperado es
      // el δ de ese saldo.
      // Los pagos se emparejan por clave, no por posición: una rama que en A no paga nada (un saldo que en µ es 0) y en B
      // paga un residuo de JMAB (10⁻⁹) agrega pagos de ~0 µ solo de un lado ("0 en µ es 0"); se informan aparte.
      const sumB = new Map<string, number>();
      for (const p of pendingB) {
        const k = key(p.from, p.to, p.kind);
        sumB.set(k, (sumB.get(k) ?? 0) + p.amount);
      }
      const truth = new Map<string, { t: number; category: string; whole?: number }>();
      const seenA = new Set<string>();
      let onlyOne = 0;
      let onlyOneMax = 0;
      for (const p of pendingA) {
        const k = key(p.from, p.to, p.kind);
        const prev = truth.get(k);
        const whole = p.amount === startA.get(p.from) ? deltaContract.get(p.from) : p.kind === 'repay' && p.amount === startA.get(p.to) ? deltaContract.get(p.to) : undefined;
        truth.set(k, { t: (prev?.t ?? 0) + p.amount, category: p.category, whole: prev ? undefined : whole });
        seenA.add(k);
      }
      for (const [k, v] of truth) {
        const b = sumB.get(k);
        if (b === undefined) {
          onlyOne++;
          onlyOneMax = Math.max(onlyOneMax, Math.abs(v.t));
          truth.delete(k);
        } else v.t -= b;
      }
      for (const [k, b] of sumB) {
        if (!seenA.has(k)) {
          onlyOne++;
          onlyOneMax = Math.max(onlyOneMax, Math.abs(b));
        }
      }
      if (onlyOne > 0) notes.push(`tick ${tick}, evento ${e}: ${onlyOne} pagos solo en A o solo en B (máximo ${onlyOneMax.toExponential(2)} µ)`);
      if (onlyOneMax > 1e-6) failures.push(`tick ${tick}, evento ${e}: pago de un solo lado de ${onlyOneMax} µ`);
      const annotated = new Map<string, number>();
      for (const p of rec.payments) {
        const k = key(p.from, p.to, p.kind ?? 'account');
        annotated.set(k, (annotated.get(k) ?? 0) + eps(p.terms));
      }
      const stats = new Map<string, { n: number; worst: number; worstTrue: number; un: number; worstUn: number }>();
      const st = (k: string) => {
        let v = stats.get(k);
        if (!v) stats.set(k, (v = { n: 0, worst: 0, worstTrue: 0, un: 0, worstUn: 0 }));
        return v;
      };
      for (const [k, { t, category, whole }] of truth) {
        const a = annotated.get(k);
        if (a === undefined && whole !== undefined) {
          const s = st(`pago ${category} (traspaso entero, contra su δ)`);
          s.n++;
          s.worst = Math.max(s.worst, Math.abs(whole - t));
          s.worstTrue = Math.max(s.worstTrue, Math.abs(t));
          continue;
        }
        const s = st(`pago ${category}`);
        if (a === undefined) {
          s.un++;
          s.worstUn = Math.max(s.worstUn, Math.abs(t));
        } else {
          s.n++;
          s.worst = Math.max(s.worst, Math.abs(a - t));
          s.worstTrue = Math.max(s.worstTrue, Math.abs(t));
        }
      }
      for (const k of annotated.keys()) if (!truth.has(k)) notes.push(`tick ${tick}, evento ${e}: anotación sin pago (${k})`);
      // Valores anotados (`derivedValue`).
      const agentOf = (s: C.CaianiState, id: number) =>
        [...s.households, ...s.consumptionFirms, ...s.capitalFirms, ...s.banks, s.centralBank, s.government].find((a) => a.id === id) as unknown as Record<string, unknown> | undefined;
      for (const [k, terms] of rec.values) {
        const lag = /^(\d+):lag:(\d+):(\d+)$/.exec(k);
        const field = /^(\d+):([A-Za-z]+)$/.exec(k);
        const exp = /^(\d+):exp:(\d+):(\d+):0$/.exec(k);
        const id = Number((lag ?? field ?? exp)![1]);
        const read = (s: C.CaianiState) => {
          const a = agentOf(s, id)!;
          if (exp) return (a['expectations'] as Record<number, { passed: number[][] }>)[Number(exp[2])]!.passed[Number(exp[3])]![0]! * 1e6;
          if (lag) return ((a['lags'] as Record<number, Record<number, number>>)[Number(lag[2])]![Number(lag[3])]!) * 1e6;
          return a[field![2]!] as number;
        };
        const xa = rec.exactValues.get(k);
        const xb = recB.exactValues.get(k);
        const exact = xa !== undefined && xb !== undefined;
        const t = exact ? xa - xb : read(A) - read(B);
        // Un monto en µ (no un rezago) se redondea al guardarse, en A y en B: su desvío incluye ese redondeo (< 1 µ). Con la
        // cuota antes del redondeo (`exact`), no.
        const s = st(`valor ${exp ? `observación de la expectativa ${exp[2]}` : lag ? `rezago ${lag[2]}` : exact ? `${field![2]} (antes del redondeo)` : `${field![2]} (µ, con redondeo de salida < 1)`}`);
        s.n++;
        s.worst = Math.max(s.worst, Math.abs(eps(terms) - t));
        s.worstTrue = Math.max(s.worstTrue, Math.abs(t));
      }
      // Diagnóstico (DIAG28=1): error de entrada de las partes de la quita del evento 28 **antes** del redondeo por restos
      // mayores, x = H × saldo / D en A y en B (las partes que registra el ledger ya salen redondeadas en los dos).
      if (process.env.DIAG28 && e === 28) {
        for (const bA of A.banks) {
          const bB = B.banks.find((x) => x.id === bA.id)!;
          if (bA.bailoutCost === 0 && bB.bailoutCost === 0) continue;
          const deps = C.contractIds(A.ledger, bA.id, 'liabilities', 'deposit');
          const bal = (id: number, st: 'A' | 'B') => (st === 'A' ? startA.get(id)! : startA.get(id)! - deltaContract.get(id)!);
          let DA = 0;
          let DB = 0;
          for (const id of deps) {
            DA += bal(id, 'A');
            DB += bal(id, 'B');
          }
          let worst = 0;
          let worstAbs = 0;
          for (const id of deps) {
            const xA = (bA.bailoutCost * bal(id, 'A')) / DA;
            const xB = (bB.bailoutCost * bal(id, 'B')) / DB;
            worst = Math.max(worst, Math.abs(xA - xB));
            worstAbs = Math.max(worstAbs, xA);
          }
          notes.push(`DIAG28 tick ${tick}, banco ${bA.id}: H en A ${bA.bailoutCost} µ, en B ${bB.bailoutCost.toFixed(4)} µ; ${deps.length} depósitos; peor error de entrada de una parte antes del redondeo ${worst.toFixed(4)} µ (parte más grande ${worstAbs.toFixed(1)} µ)`);
        }
      }
      // Operaciones fuera de un lote, antes del primer cierre (arriba, en el encabezado).
      {
        const endA = firstSettleA ?? A.ledger.flowLog.length;
        const endB = firstSettleB ?? B.ledger.flowLog.length;
        const recsA = A.ledger.flowLog.slice(logStartA, endA);
        const recsB = B.ledger.flowLog.slice(logStartB, endB);
        const after = firstSettleA === undefined ? 0 : A.ledger.flowLog.length - lastSettleEndA;
        if (firstSettleA !== undefined && after > 0) notes.push(`tick ${tick}, evento ${e}: ${after} registros fuera de lote después del cierre del lote (no se comparan)`);
        const varOf = (recs: readonly C.FlowRecord[]) => {
          const m = new Map<number, { v: number; category: string }>();
          for (const r of recs) r.contracts.forEach((id, j) => m.set(id, { v: (m.get(id)?.v ?? 0) + r.deltas[j]!, category: m.get(id)?.category ?? r.category }));
          return m;
        };
        const vA = varOf(recsA);
        const vB = varOf(recsB);
        carryA.fromLog(recsA);
        const annotatedC = new Map<number, number>();
        const exactDone = new Set<number>();
        // Cuotas antes del redondeo, por contrato y campo: Σ exact en A y en B (solo si todas sus anotaciones lo traen).
        const exactSum = (r: C.InputRecorder) => {
          const m = new Map<string, { x: number; n: number; all: boolean }>();
          for (const f of r.contracts) {
            const k = `${f.contract}:${f.field ?? ''}`;
            const v = m.get(k) ?? { x: 0, n: 0, all: true };
            v.n++;
            if (f.exact === undefined) v.all = false;
            else v.x += f.exact;
            m.set(k, v);
          }
          return m;
        };
        const exA = exactSum(rec);
        const exB = exactSum(recB);
        const exactTrue = (k: string): number | undefined => {
          const a = exA.get(k);
          const b = exB.get(k);
          return a && b && a.all && b.all && a.n === b.n ? a.x - b.x : undefined;
        };
        for (const [k] of exA) {
          const t = exactTrue(k);
          if (t === undefined) continue;
          const [cid, field] = k.split(':');
          let a = 0;
          for (const f of rec.contracts) if (`${f.contract}:${f.field ?? ''}` === k) a += eps(f.terms);
          const s = st(`fuera de lote ${field ? 'monto inicial' : 'saldo'} (antes del redondeo)`);
          s.n++;
          s.worst = Math.max(s.worst, Math.abs(a - t));
          s.worstTrue = Math.max(s.worstTrue, Math.abs(t));
          exactDone.add(Number(cid) * (field ? -1 : 1));
        }
        for (const f of rec.contracts) {
          if (exactDone.has(f.contract * (f.field ? -1 : 1))) continue;
          if (f.field === 'initialAmount') {
            const t = (A.ledger.contracts[f.contract]!.initialAmount as number) - (B.ledger.contracts[f.contract]!.initialAmount as number);
            const s = st('fuera de lote: monto inicial anotado');
            s.n++;
            s.worst = Math.max(s.worst, Math.abs(eps(f.terms) - t));
            s.worstTrue = Math.max(s.worstTrue, Math.abs(t));
          } else annotatedC.set(f.contract, (annotatedC.get(f.contract) ?? 0) + eps(f.terms));
        }
        let oneSide = 0;
        let oneSideMax = 0;
        for (const [id, { v, category }] of vA) {
          if (exactDone.has(id)) continue;
          const b = vB.get(id);
          if (b === undefined) {
            oneSide++;
            oneSideMax = Math.max(oneSideMax, Math.abs(v));
            continue;
          }
          const t = v - b.v;
          const whole = carryA.carry(id) - (deltaContract.get(id) ?? 0);
          const a = annotatedC.get(id);
          if (a !== undefined) {
            const s = st(`fuera de lote ${category} (anotado)`);
            s.n++;
            s.worst = Math.max(s.worst, Math.abs(a + whole - t));
            s.worstTrue = Math.max(s.worstTrue, Math.abs(t));
          } else if (whole !== 0) {
            const s = st(`fuera de lote ${category} (traspaso entero, contra su δ)`);
            s.n++;
            s.worst = Math.max(s.worst, Math.abs(whole - t));
            s.worstTrue = Math.max(s.worstTrue, Math.abs(t));
          } else {
            const s = st(`fuera de lote ${category}`);
            s.un++;
            s.worstUn = Math.max(s.worstUn, Math.abs(t));
          }
        }
        for (const [id, b] of vB) {
          if (!vA.has(id)) {
            oneSide++;
            oneSideMax = Math.max(oneSideMax, Math.abs(b.v));
          }
        }
        for (const id of annotatedC.keys()) if (!vA.has(id) && !exactDone.has(id)) notes.push(`tick ${tick}, evento ${e}: anotación fuera de lote sin operación (contrato ${id})`);
        if (oneSide > 0) notes.push(`tick ${tick}, evento ${e}: ${oneSide} contratos movidos fuera de lote solo en A o solo en B (máximo ${oneSideMax.toExponential(2)} µ)`);
        if (oneSideMax > 1e-6) failures.push(`tick ${tick}, evento ${e}: operación fuera de lote de un solo lado de ${oneSideMax} µ`);
      }
      for (const [k, v] of stats) {
        out.push([tick, e, k, v.n, v.worst.toFixed(4), v.worstTrue.toFixed(4), v.un, v.worstUn.toFixed(4)].join('\t'));
        const limit = k.includes('(µ,') ? 1 : 0.1;
        const strict = k.includes('(µ,');
        if (strict ? v.worst >= limit : v.worst > limit) failures.push(`tick ${tick}, evento ${e}, ${k}: desvío ${v.worst} µ (umbral ${limit})`);
        if (v.worstUn > 0.1) failures.push(`tick ${tick}, evento ${e}, ${k}: monto sin anotar con error ${v.worstUn} µ (umbral 0,1)`);
      }
    }
  }
  const file = fileURLToPath(new URL(`../p0/runs/oracle/input-error-check${process.env.OUT_TAG ? `-${process.env.OUT_TAG}` : ''}.tsv`, import.meta.url));
  writeFileSync(file, out.join('\n') + '\n');
  notes.push(`repartos de paySplit con pesos 0 al final: A ${trailingZeroSplits.A}, B ${trailingZeroSplits.B}${process.env.OLD_PAYSPLIT === '1' ? ' (OLD_PAYSPLIT=1: regla vieja en B)' : ''}; ${trailingZeroSplits.where.join('; ')}`);
  console.log(`${out.length - 1} filas en ${file}\n${notes.join('\n')}`);
  if (failures.length > 0) console.log(`Fuera de umbral:\n  ${failures.join('\n  ')}`);
  expect(failures).toEqual([]);
});
