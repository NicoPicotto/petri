/**
 * Propuesta de Nico (2026-11-25, sin implementar en el V3): cota del error propagado de cada aporte de los dueños,
 * c = |aporte| × β / |Λ|, aplicada a todos los aportes, sin umbral. Este diagnóstico la calcula y mide qué cubre y qué
 * afloja. Solo lee; no cambia el motor ni el arnés.
 *
 * Para cada caso (corrida, tick, evento 20 o 21) corre el evento suelto como el V3: estado del volcado anterior (con las
 * reglas de la corrida), sorteos del oráculo, registrador de decisiones en modo oráculo, anotaciones de entrada e
 * `InputCarry`. Sigue cada aporte (`payLoan('bailout' | 'bailoutExcess')`, `refundBailout`) y, por empresa, recorre Λ como
 * JMAB (Λ ← Λ − aporte). Por aporte k:
 *   β_k = |ε_k| + ρ_k,
 *   - ε_k, error de entrada de Λ_k a primer orden: ε(Λ₀) − Σ_{j<k} ε(a_j), con ε(Λ₀) = Σ δ de los préstamos − δ de la
 *     liquidez repartida (si la hubo) y ε(a_j) el que ya anota el motor para cada aporte (los reembolsos no tienen anotación:
 *     cuentan 0);
 *   - ρ_k, cancelación en punto flotante al restar aporte por aporte, en JMAB y en el port: Σ_{j<k} (2u|Λ_j| + 10u|a_j|),
 *     u = 2⁻⁵³ (media unidad de redondeo por resta en cada lado, y ~5 redondeos por aporte en cada lado).
 * La cota de un contrato es Σ c de los aportes que lo tocan (depósito del hogar; reservas del banco del hogar y del
 * prestamista, si son distintos). Se compara con la diferencia del V3 suelto (|port − error de entrada − JMAB|, en µ) y su
 * tolerancia de hoy, max(2 µ, bordes del lote): margen antes = tol − |d|; después = tol + cota − |d|.
 * Correr desde packages/engine:
 *   npx vitest run -c ../../reference/tools/vitest.tools.config.ts aporte-bound-diag
 * Salida: reference/p0/runs/oracle/aporte-bound-diag.txt
 */
import { it } from 'vitest';
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import * as C from '../../packages/engine/src/caiani';
import { contractIds, contractOf } from '../../packages/engine/src/caiani/ledger';
import { householdDepositBalances, idMaps, readDump, stateFromDump, type J } from '../../packages/engine/test/support/jmab-dump';
import { InputCarry } from '../../packages/engine/test/support/input-carry';
import { decisionsFile, readOracleDecisions } from '../../packages/engine/test/support/jmab-decisions';
import { ALL_RUNS } from '../../packages/engine/test/support/v3-runs';

const ORACLE = fileURLToPath(new URL('../p0/runs/oracle/', import.meta.url));
const U = 1.1102230246251565e-16; // 2⁻⁵³
const MU = 1e6;

type Aporte = { firm: number; loan: number; deposit: number; holder: number; amount: number; ann: number; w: number };
/** Variantes de la cota: literal (|ε|), B (solo lo que la anotación no cubre) y B+P (B, propagando la cota a los aportes siguientes). */
const VARIANTS = ['literal', 'B', 'B+P', 'B+P+F'] as const;
type Variant = (typeof VARIANTS)[number];

it('cota del error propagado de los aportes de los dueños', async () => {
  const out = `${ORACLE}aporte-bound-diag.txt`;
  writeFileSync(out, `Cota del error propagado de los aportes (aporte-bound-diag.test.ts), ${new Date().toISOString()}\n`);
  const cases = ALL_RUNS.flatMap((r) => [20, 21].map((e) => ({ ...r, e }))).filter((c) => !c.range || (c.e >= c.range.from && c.e <= c.range.to));
  const worst = Object.fromEntries(VARIANTS.map((v) => [v, { before: Infinity, after: Infinity, where: '', maxBound: 0, maxBoundWhere: '' }])) as Record<Variant, { before: number; after: number; where: string; maxBound: number; maxBoundWhere: string }>;
  for (const r of cases) {
    await new Promise((res) => setImmediate(res));
    const dir = `${ORACLE}${r.run}/state/`;
    const before = readDump(`${dir}tick-${r.tick}-ev-${r.e - 1}.jsonl`);
    const after = readDump(`${dir}tick-${r.tick}-ev-${r.e}.jsonl`);
    const { toJ } = idMaps(before.meta);
    const rules = r.rules ? { ...C.RULES, ...r.rules } : C.RULES;
    const s = stateFromDump(before, rules);
    const carry = new InputCarry(s);
    const draws = C.parseDraws(readFileSync(`${ORACLE}${r.run}/draws.tsv`, 'utf8')).filter((x) => x.tick === r.tick && x.event === r.e);
    const rng = new C.OracleCaianiRng(draws, { agentId: toJ });
    rng.tick = r.tick;
    const rec = new C.DecisionRecorder();
    rec.oracle = readOracleDecisions(decisionsFile(`${ORACLE}${r.run}`)!, r.tick);
    rec.toJmab = toJ;
    rec.inputError = (t) => carry.inputError(t);
    rec.closeBalance = householdDepositBalances(s, () => after);
    const inputs = new C.InputRecorder();
    const aportes: Aporte[] = [];
    const firstBal = new Map<number, { l0: number[]; debts: number[]; loans: number[]; liquid: number[]; W: number }>();
    const hh = new Map(s.households.map((h) => [h.id, h]));
    const proto = C.PaymentBatch.prototype as unknown as { payLoan: (...a: unknown[]) => number; refundBailout: (...a: unknown[]) => number };
    const saved = { payLoan: proto.payLoan, refundBailout: proto.refundBailout };
    const firmOf = (batch: { balance: (c: number) => number }, loan: number) => {
      const f = contractOf(s.ledger, loan).issuer;
      if (!firstBal.has(f)) {
        const loans = [...contractIds(s.ledger, f, 'liabilities', 'loan')];
        const liquid = [...contractIds(s.ledger, f, 'assets', 'deposit'), ...contractIds(s.ledger, f, 'assets', 'cash')];
        let W = 0;
        for (const id of s.populations.households) W += C.householdNetWealth(s, hh.get(id)!, (c) => batch.balance(c)) * MU;
        firstBal.set(f, { loans, l0: loans.map((x) => batch.balance(x)), debts: loans.map((x) => contractOf(s.ledger, x).amount), liquid, W });
      }
      return f;
    };
    proto.payLoan = function (this: { balance: (c: number) => number }, ...a: unknown[]) {
      const [kind, from, loan, amount] = a as [string, number, number, number];
      if (kind === 'bailout' || kind === 'bailoutExcess') {
        const firm = firmOf(this, loan);
        const prev = aportes.at(-1);
        if (kind === 'bailoutExcess' && prev && prev.loan === loan && prev.deposit === from) prev.amount += amount;
        else {
          const holder = contractOf(s.ledger, from).holder;
          aportes.push({ firm, loan, deposit: from, holder, amount, ann: inputs.payments.length, w: C.householdNetWealth(s, hh.get(holder)!, (c) => this.balance(c)) * MU });
        }
      }
      return saved.payLoan.apply(this, a);
    };
    proto.refundBailout = function (this: { balance: (c: number) => number }, ...a: unknown[]) {
      const [loan, deposit, amount] = a as [number, number, number];
      const holder = contractOf(s.ledger, deposit).holder;
      aportes.push({ firm: firmOf(this, loan), loan, deposit, holder, amount: -amount, ann: -1, w: C.householdNetWealth(s, hh.get(holder)!, (c) => this.balance(c)) * MU });
      return saved.refundBailout.apply(this, a);
    };
    let report: C.SettleReport;
    try {
      report = C.withDecisions(rec, r.e, () => C.withInputs(inputs, () => (r.e === 20 ? C.creditInterestsEvent(s) : C.wagePaymentEvent(s, rng))));
    } finally {
      proto.payLoan = saved.payLoan;
      proto.refundBailout = saved.refundBailout;
    }
    if (aportes.length === 0) continue;
    carry.fromLog(s.ledger.flowLog).fromInputs(inputs);
    // ε de cada aporte: las anotaciones del motor que siguen al pago (bailout y, si hubo, bailoutExcess), del mismo hogar.
    const annEps = (k: number): number => {
      const a = aportes[k]!;
      if (a.ann < 0) return 0;
      let e = 0;
      for (let i = a.ann; i < inputs.payments.length && i < a.ann + 2; i++) {
        const p = inputs.payments[i]!;
        if (p.from !== a.deposit || p.to !== a.loan) break;
        e += carry.inputError(p.terms);
      }
      return e;
    };
    // Recorrido por empresa (en el orden de los aportes): Λ, ε, ρ y la cota de cada aporte, en las tres variantes.
    const reservesOf = (bank: number) => contractIds(s.ledger, bank, 'assets', 'reserves')[0]!;
    const bound = Object.fromEntries(VARIANTS.map((v) => [v, new Map<number, number>()])) as Record<Variant, Map<number, number>>;
    const add = (v: Variant, c: number, x: number) => bound[v].set(c, (bound[v].get(c) ?? 0) + x);
    /** B+P: cota acumulada del error de cada depósito de hogar y la de W (Σ de los depósitos), dentro del evento. */
    const depB = new Map<number, number>();
    let sumDepB = 0;
    /** B+P+F: lo mismo, con la realimentación de Λ (la cota entera de cada aporte entra al error de Λ de los siguientes). */
    const depF = new Map<number, number>();
    let sumDepF = 0;
    const lines: string[] = [];
    const st = new Map<number, { lam: number; lam0: number; eps0: number; eps: number; rho: number; P: number; PF: number; WB: number; WF: number; maxC: Record<Variant, number>; maxAt: string; k: number }>();
    for (const [firm, f] of firstBal) {
      let eps = 0;
      for (const loan of f.loans) eps += carry.inputError([{ contract: loan, coef: 1 }]);
      const shared = f.debts.reduce((x, d, i) => x + d - f.l0[i]!, 0);
      if (shared > 0) for (const c of f.liquid) eps -= carry.inputError([{ contract: c, coef: 1 }]);
      const lam = f.l0.reduce((x, y) => x + y, 0);
      st.set(firm, { lam, lam0: lam, eps0: eps, eps, rho: 0, P: 0, PF: 0, WB: -1, WF: -1, maxC: { literal: 0, B: 0, 'B+P': 0, 'B+P+F': 0 }, maxAt: '', k: 0 });
    }
    aportes.forEach((a, idx) => {
      const f = firstBal.get(a.firm)!;
      const z = st.get(a.firm)!;
      if (z.WB < 0) z.WB = sumDepB; // cota del error de W al empezar el reparto de esta empresa
      if (z.WF < 0) z.WF = sumDepF;
      const absA = Math.abs(a.amount);
      const lam = Math.abs(z.lam);
      const resid = Math.abs(z.eps - (z.eps0 * z.lam) / z.lam0);
      const inherited = (depB.get(a.deposit) ?? 0) / Math.max(Math.abs(a.w), 1e-300) + z.WB / f.W;
      const c: Record<Variant, number> = {
        literal: (absA * (Math.abs(z.eps) + z.rho)) / lam,
        B: (absA * (resid + z.rho)) / lam,
        'B+P': absA * ((resid + z.rho + z.P) / lam + inherited),
        'B+P+F': absA * ((resid + z.rho + z.PF) / lam + (depF.get(a.deposit) ?? 0) / Math.max(Math.abs(a.w), 1e-300) + z.WF / f.W),
      };
      const hb = contractOf(s.ledger, a.deposit).issuer;
      const lb = contractOf(s.ledger, a.loan).holder;
      for (const v of VARIANTS) {
        add(v, a.deposit, c[v]);
        if (hb !== lb) {
          add(v, reservesOf(hb), c[v]);
          add(v, reservesOf(lb), c[v]);
        }
        if (c[v] > z.maxC[v]) z.maxC[v] = c[v];
      }
      if (c['B+P'] >= z.maxC['B+P']) z.maxAt = `hogar ${toJ(a.holder)}: aporte ${(a.amount / MU).toPrecision(6)}, Λ ${z.lam.toPrecision(6)} µ, |ε| ${Math.abs(z.eps).toExponential(2)} µ, |ε − ε₀Λ/Λ₀| ${resid.toExponential(2)} µ, ρ ${z.rho.toExponential(2)} µ, P ${z.P.toExponential(2)} µ`;
      depB.set(a.deposit, (depB.get(a.deposit) ?? 0) + c['B+P']);
      sumDepB += c['B+P'];
      z.P += absA * inherited;
      depF.set(a.deposit, (depF.get(a.deposit) ?? 0) + c['B+P+F']);
      sumDepF += c['B+P+F'];
      z.PF += c['B+P+F'];
      z.rho += 2 * U * Math.abs(z.lam) + 10 * U * absA;
      z.eps -= annEps(idx);
      z.lam -= a.amount;
      z.k++;
    });
    for (const [firm, z] of st) {
      lines.push(`  empresa ${toJ(firm)}: ${firstBal.get(firm)!.loans.length} préstamos, ${z.k} aportes, Λ₀ ${(z.lam0 / MU).toPrecision(6)}, Λ final ${z.lam.toExponential(3)} µ; cota máxima de un aporte: literal ${z.maxC.literal.toExponential(3)}, B ${z.maxC.B.toExponential(3)}, B+P ${z.maxC['B+P'].toExponential(3)} µ (B+P: ${z.maxAt})`);
    }
    // Márgenes de los contratos con cota: depósitos de hogares y reservas, contra el volcado del evento.
    const jmabDep = householdDepositBalances(s, () => after);
    const jmabRes = (c: number): number => {
      const bank = contractOf(s.ledger, c).holder;
      const j = after.agents.get(toJ(bank)) as J;
      return ((j['SimpleAbstractAgent.stockMatrix'] as J[][][])[0]![6]![0]!['AbstractItem.value'] as number) * MU;
    };
    const stats: string[] = [];
    const covered: string[] = [];
    const summary: Record<Variant, { mb: number; ma: number; where: string; maxBound: number; maxWhere: string }> = {} as never;
    for (const v of VARIANTS) {
      let mb = Infinity;
      let ma = Infinity;
      let where = '';
      let maxBound = 0;
      let maxWhere = '';
      for (const [c, b] of bound[v]) {
        const kind = contractOf(s.ledger, c).kind;
        const j = kind === 'deposit' ? jmabDep(c)! : jmabRes(c);
        const d = Math.abs(contractOf(s.ledger, c).amount - carry.carry(c) - j);
        const tol = Math.max(2, report.edges.get(c) ?? 0);
        if (b > maxBound) [maxBound, maxWhere] = [b, `${kind} ${c}`];
        if (tol - d < mb) [mb, ma, where] = [tol - d, tol + b - d, `${kind} ${c} (|d| ${d.toFixed(3)} µ, tol ${tol} µ, cota ${b.toExponential(3)} µ)`];
        if (tol - d < 0 && v === 'B+P+F') covered.push(`${kind} ${c}: |d| ${d.toFixed(1)} µ, cota literal ${(bound.literal.get(c) ?? 0).toFixed(1)}, B ${(bound.B.get(c) ?? 0).toFixed(1)}, B+P ${(bound['B+P'].get(c) ?? 0).toFixed(1)}, B+P+F ${b.toExponential(2)} µ → B+P ${tol + (bound['B+P'].get(c) ?? 0) - d >= 0 ? 'cubre' : 'NO cubre'}, B+P+F ${tol + b - d >= 0 ? 'cubre' : 'NO cubre'}`);
      }
      summary[v] = { mb, ma, where, maxBound, maxWhere };
      stats.push(`  ${v}: cota más grande de un contrato ${maxBound.toExponential(3)} µ (${maxWhere}); margen más chico antes ${mb.toFixed(4)} µ, después ${ma.toFixed(4)} µ (${where})`);
    }
    const pending = r.excluded?.events.includes(r.e) ?? false;
    appendFileSync(out, `\n${r.run}, tick ${r.tick}, evento ${r.e}${pending ? ' (pendiente)' : ''}: ${aportes.length} aportes\n${lines.join('\n')}\n${stats.join('\n')}\n` +
      (covered.length > 0 ? `  fuera de la tolerancia de hoy:\n    ${covered.join('\n    ')}\n` : ''));
    if (!pending) {
      for (const v of VARIANTS) {
        const w = worst[v];
        const z = summary[v];
        if (z.mb < w.before) Object.assign(w, { before: z.mb, after: z.ma, where: `${r.run} t${r.tick} e${r.e}: ${z.where}` });
        if (z.maxBound > w.maxBound) Object.assign(w, { maxBound: z.maxBound, maxBoundWhere: `${r.run} t${r.tick} e${r.e}: ${z.maxWhere}` });
      }
    }
  }
  for (const v of VARIANTS) {
    const w = worst[v];
    appendFileSync(out, `\nSin los pendientes, ${v}: margen más chico antes ${w.before.toFixed(4)} µ, después ${w.after.toFixed(4)} µ (${w.where}); cota más grande ${w.maxBound.toExponential(3)} µ (${w.maxBoundWhere})\n`);
  }
}, 1_800_000);
