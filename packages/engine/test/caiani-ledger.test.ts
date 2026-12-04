/**
 * Ledger de contratos del port de Caiani (P1): cada operación con un caso calculado a mano
 * (docs/ledger-contratos.md, sec. 2.8). Los montos están en µ.
 */

import { describe, expect, it } from 'vitest';
import {
  addAgent,
  assertLedger,
  cleanup,
  contractIds,
  contractOf,
  createLedger,
  credit,
  debit,
  delistFromIssuer,
  closeContract,
  netFinancialWorths,
  installments,
  installmentOf,
  netFinancialWorth,
  open,
  pay,
  payTo,
  rawInstallments,
  serviceLoan,
  writeDown,
  type Ledger,
} from '../src/caiani/ledger';
import { assertFlows, beginPeriod, checkFlows, type Checkpoint } from '../src/caiani/flows';

/** BC, gobierno, dos bancos, un hogar y una empresa de consumo, con cuentas iniciales. */
function world() {
  const L = createLedger();
  const cb = addAgent(L, 'centralBank');
  const gov = addAgent(L, 'government');
  const b1 = addAgent(L, 'bank');
  const b2 = addAgent(L, 'bank');
  const h = addAgent(L, 'household');
  const f = addAgent(L, 'consumptionFirm');
  // Condiciones iniciales (antes del primer período de chequeo).
  const res1 = open(L, 'reserves', b1, cb, 1000, {}, 'deposits');
  const res2 = open(L, 'reserves', b2, cb, 1000, {}, 'deposits');
  const govAcc = open(L, 'reserves', gov, cb, 5000, {}, 'deposits');
  const hDep = open(L, 'deposit', h, b1, 300, { rate: 0.01 }, 'deposits');
  const fDep1 = open(L, 'deposit', f, b1, 0, {}, 'deposits');
  const cp = beginPeriod(L);
  return { L, cb, gov, b1, b2, h, f, res1, res2, govAcc, hDep, fDep1, cp };
}

const amt = (L: Ledger, id: number) => contractOf(L, id).amount;

function expectConsistent(L: Ledger, cp: Checkpoint) {
  assertLedger(L);
  assertFlows(L, cp);
}

describe('pagos (AbstractBank.transfer, CentralBank.transfer)', () => {
  it('mismo banco: solo se mueven los dos depósitos', () => {
    const w = world();
    pay(w.L, w.hDep, w.fDep1, 120, 'consumption');
    expect(amt(w.L, w.hDep)).toBe(180);
    expect(amt(w.L, w.fDep1)).toBe(120);
    expect(amt(w.L, w.res1)).toBe(1000);
    expectConsistent(w.L, w.cp);
  });

  it('bancos distintos: las reservas pasan del banco del pagador al del cobrador', () => {
    const w = world();
    const fDep2 = open(w.L, 'deposit', w.f, w.b2, 0, {}, 'deposits');
    pay(w.L, w.hDep, fDep2, 120, 'consumption');
    expect([amt(w.L, w.hDep), amt(w.L, fDep2)]).toEqual([180, 120]);
    expect([amt(w.L, w.res1), amt(w.L, w.res2)]).toEqual([880, 1120]);
    // Patrimonio: el hogar −120, la empresa +120, los bancos sin cambio.
    expect(netFinancialWorth(w.L, w.h)).toBe(180);
    expect(netFinancialWorth(w.L, w.b1)).toBe(1000 - 300);
    expectConsistent(w.L, w.cp);
  });

  it('desde la cuenta del gobierno: suben el depósito y las reservas del banco del cobrador', () => {
    const w = world();
    pay(w.L, w.govAcc, w.hDep, 50, 'wages');
    expect([amt(w.L, w.govAcc), amt(w.L, w.hDep), amt(w.L, w.res1)]).toEqual([4950, 350, 1050]);
    expectConsistent(w.L, w.cp);
  });

  it('impuestos hacia la cuenta del gobierno: bajan el depósito y las reservas (Households.payTaxes)', () => {
    const w = world();
    pay(w.L, w.hDep, w.govAcc, 20, 'taxes');
    expect([amt(w.L, w.hDep), amt(w.L, w.res1), amt(w.L, w.govAcc)]).toEqual([280, 980, 5020]);
    expectConsistent(w.L, w.cp);
  });

  it('efectivo → depósito: el efectivo del banco cambia en espejo', () => {
    const L = createLedger();
    const cb = addAgent(L, 'centralBank');
    const b = addAgent(L, 'bank');
    const h = addAgent(L, 'household');
    const bCash = open(L, 'cash', b, cb, 0, {}, 'deposits');
    open(L, 'reserves', b, cb, 0, {}, 'deposits');
    const hCash = open(L, 'cash', h, cb, 40, {}, 'deposits');
    const hDep = open(L, 'deposit', h, b, 0, {}, 'deposits');
    const cp = beginPeriod(L);
    pay(L, hCash, hDep, 40, 'deposits');
    expect([amt(L, hCash), amt(L, hDep), amt(L, bCash)]).toEqual([0, 40, 40]);
    expectConsistent(L, cp);
  });
});

describe('reservas negativas (decisión de Nico, 2026-11-13: como en JMAB, con contador)', () => {
  it('un banco puede quedar con reservas negativas; se cuenta el paso de ≥ 0 a < 0', () => {
    const w = world();
    const fDep2 = open(w.L, 'deposit', w.f, w.b2, 0, {}, 'deposits');
    credit(w.L, w.hDep, 1000, 'depositInterest'); // el hogar tiene 1.300
    pay(w.L, w.hDep, fDep2, 1200, 'consumption');
    expect(amt(w.L, w.res1)).toBe(-200);
    expect(w.L.stats.negativeReservesBank).toBe(1);
    pay(w.L, w.hDep, fDep2, 50, 'consumption'); // sigue negativa: no se vuelve a contar
    expect(w.L.stats.negativeReservesBank).toBe(1);
    expectConsistent(w.L, w.cp);
  });

  it('la cuenta del gobierno con déficit se cuenta aparte', () => {
    const w = world();
    pay(w.L, w.govAcc, w.hDep, 6000, 'wages');
    expect(amt(w.L, w.govAcc)).toBe(-1000);
    expect(w.L.stats.negativeReservesGovernment).toBe(1);
    expect(w.L.stats.negativeReservesBank).toBe(0);
    expectConsistent(w.L, w.cp);
  });
});

describe('préstamos (ConstrainedCreditMechanism, computeDebtPayments, payInterests)', () => {
  it('préstamo nuevo en un banco donde el deudor no tenía cuenta: se abre una segunda cuenta', () => {
    const w = world();
    const loan = open(w.L, 'loan', w.b2, w.f, 2000, { rate: 0.01, length: 20, amortization: 'fixedCapital' }, 'loans');
    const fDep2 = open(w.L, 'deposit', w.f, w.b2, 0, {}, 'deposits');
    credit(w.L, fDep2, 2000, 'loans');
    expect(contractIds(w.L, w.f, 'assets', 'deposit')).toEqual([w.fDep1, fDep2]);
    expect(contractIds(w.L, w.f, 'liabilities', 'loan')).toEqual([loan]);
    expect(contractOf(w.L, loan).initialAmount).toBe(2000);
    // Crédito: los dos balances se amplían, nadie gana ni pierde.
    expect(netFinancialWorth(w.L, w.f)).toBe(0);
    // La empresa junta las cuentas en la primera antes de pagar (CapitalFirm.payInterests).
    pay(w.L, fDep2, w.fDep1, 2000, 'deposits');
    expect([amt(w.L, w.res1), amt(w.L, w.res2)]).toEqual([3000, -1000]);
    expectConsistent(w.L, w.cp);
  });

  /** Paga las cuotas de capital del deudor (sin mover dinero) y envejece los préstamos: un tick. */
  function tick(L: ReturnType<typeof createLedger>, debtor: number): number[] {
    const ids = contractIds(L, debtor, 'liabilities', 'loan');
    const dues = installments(L, debtor, 'loan');
    ids.forEach((id, i) => (contractOf(L, id).amount -= dues[i]!.principal));
    for (const id of ids) contractOf(L, id).age += 1;
    return dues.map((d) => d.principal);
  }

  it('cuotas de capital con arrastre: A/L redondeado sobre la lista; la última paga el saldo y cierra en cero', () => {
    // A = 10 µ, L = 3: JMAB pagaría 3,33 por cuota. Edad 1: round(3,33) = 3. Edad 2: pagado 3 contra 3,33
    // del cronograma (desvío −0,33, trunc 0) → 3. Edad 3 (la última): el saldo, 4.
    const L = createLedger();
    const b = addAgent(L, 'bank');
    const f = addAgent(L, 'capitalFirm');
    const id = open(L, 'loan', b, f, 10, { rate: 0, length: 3, amortization: 'fixedCapital' }, 'loans');
    expect(installmentOf(L, id)).toEqual({ interest: 0, principal: 0 }); // edad 0: no se paga
    contractOf(L, id).age = 1;
    const paid = [tick(L, f)[0], tick(L, f)[0], tick(L, f)[0]];
    expect(paid).toEqual([3, 3, 4]);
    expect(contractOf(L, id).amount).toBe(0);
  });

  it('el total de capital de la lista queda a ≤ 1 µ de Σ A/L más las correcciones; cada saldo, a < 2 µ del cronograma', () => {
    // Tres préstamos con A/L de parte fraccionaria 0,45 (redondeados uno por uno, cada uno perdería 0,45 µ
    // por tick: 1,35 µ en el total). En la primera cuota no hay correcciones: ≤ 1 µ. Después, el 1.º y el
    // 3.º de la lista redondean siempre para abajo y se corrigen de a 1 µ (a la vez): ≤ 1 + 2.
    const L = createLedger();
    const b = addAgent(L, 'bank');
    const f = addAgent(L, 'capitalFirm');
    const A = 123_456_789; // A/20 = 6.172.839,45
    const ids = [0, 1, 2].map(() => open(L, 'loan', b, f, A, { rate: 0, length: 20, amortization: 'fixedCapital', age: 1 }, 'loans'));
    for (let a = 1; a <= 20; a++) {
      const p = tick(L, f);
      expect(Math.abs(p.reduce((x, y) => x + y, 0) - (3 * A) / 20)).toBeLessThanOrEqual(a === 1 ? 1 : 3);
      // Saldo después de la cuota de la edad a, contra el cronograma de JMAB A − a·A/L.
      for (const id of ids) expect(Math.abs(contractOf(L, id).amount - (A - (a * A) / 20))).toBeLessThan(2);
    }
    for (const id of ids) expect(contractOf(L, id).amount).toBe(0);
  });

  it('un préstamo solo en la lista no se corre del cronograma (corrección del desvío)', () => {
    // Solo, el arrastre redondea siempre igual (A/L = …,6 → 1 µ de más por cuota): sin corrección, el
    // saldo se correría 1 µ por tick. Con la corrección queda a < 2 µ.
    const L = createLedger();
    const b = addAgent(L, 'bank');
    const f = addAgent(L, 'capitalFirm');
    const A = 200_000_012; // A/20 = 10.000.000,6
    const id = open(L, 'loan', b, f, A, { rate: 0, length: 20, amortization: 'fixedCapital', age: 1 }, 'loans');
    for (let a = 1; a <= 20; a++) {
      tick(L, f);
      expect(Math.abs(contractOf(L, id).amount - (A - (a * A) / 20))).toBeLessThan(2);
    }
    expect(contractOf(L, id).amount).toBe(0);
  });

  it('préstamo de menos de 1 µ por cuota: la corrección del desvío no deja el capital negativo (semilla 70 de V4)', () => {
    // A = 16 µ, L = 20 (A/L = 0,8 µ), edad 16, saldo 3 µ. Desvío d = (16 − 3) − 16·15/20 = 13 − 12 = 1 → c = 1, y
    // A/L − c = −0,2 µ: antes, el evento 20 lo pagaba crudo y el lote tiraba "monto inválido". Ahora 0 en las dos
    // funciones (aprobado por Nico, 2026-11-19). Después: edad 17, d = 13 − 12,8 = 0,2 → c = 0, cuota 0,8 → 1 µ; edades 18 y
    // 19, lo mismo (d = 0,4 y 0,6): el saldo llega a 0 en la edad 19 y la última cuota (edad 20) paga el saldo, 0.
    const L = createLedger();
    const b = addAgent(L, 'bank');
    const f = addAgent(L, 'consumptionFirm');
    const id = open(L, 'loan', b, f, 3, { rate: 0, length: 20, amortization: 'fixedCapital', age: 16, initialAmount: 16 }, 'loans');
    expect(rawInstallments(L, f, 'loan')[0]).toEqual({ interest: 0, principal: 0, exactPrincipal: false });
    expect(installmentOf(L, id)).toEqual({ interest: 0, principal: 0 });
    const paid = [16, 17, 18, 19, 20].map(() => tick(L, f)[0]);
    expect(paid).toEqual([0, 1, 1, 1, 0]);
    expect(contractOf(L, id).amount).toBe(0);
  });

  it('intereses con arrastre sobre la lista del deudor', () => {
    // Tres préstamos de 150 µ al 1%: 1,5 µ cada uno. Arrastre: round(1,5) = 2, round(3) − 2 = 1, round(4,5) − 3 = 2.
    const L = createLedger();
    const b = addAgent(L, 'bank');
    const f = addAgent(L, 'capitalFirm');
    for (let i = 0; i < 3; i++) open(L, 'loan', b, f, 150, { rate: 0.01, length: 20, amortization: 'fixedCapital', age: 2, initialAmount: 160 }, 'loans');
    expect(installments(L, f, 'loan').map((d) => d.interest)).toEqual([2, 1, 2]);
  });

  it('servicio desde un depósito en otro banco: interés y capital al prestamista, con reservas', () => {
    const w = world();
    // Préstamo de b2 por 2.000 µ al 1%, 20 cuotas; la empresa tiene 500 µ en b1.
    const loan = open(w.L, 'loan', w.b2, w.f, 2000, { rate: 0.01, length: 20, amortization: 'fixedCapital' }, 'loans');
    const fDep2 = open(w.L, 'deposit', w.f, w.b2, 0, {}, 'deposits');
    credit(w.L, fDep2, 2000, 'loans');
    pay(w.L, fDep2, w.fDep1, 2000, 'deposits'); // reservas: b1 3.000, b2 −1.000
    pay(w.L, w.fDep1, w.hDep, 1500, 'wages');
    expectConsistent(w.L, w.cp);
    const cp = beginPeriod(w.L);
    contractOf(w.L, loan).age = 1;
    // Interés = 1% · 2.000 = 20; capital = 2.000/20 = 100; total 120.
    expect(serviceLoan(w.L, loan, w.fDep1, installmentOf(w.L, loan))).toEqual({ interest: 20, principal: 100 });
    expect(amt(w.L, w.fDep1)).toBe(380);
    expect(amt(w.L, loan)).toBe(1900);
    expect([amt(w.L, w.res1), amt(w.L, w.res2)]).toEqual([3000 - 120, -1000 + 120]);
    // Patrimonio: la empresa pierde el interés, el prestamista lo gana, b1 no cambia.
    expectConsistent(w.L, cp);
  });

  it('servicio sin liquidez: error y nada modificado', () => {
    const w = world();
    const loan = open(w.L, 'loan', w.b1, w.f, 2000, { rate: 0.01, length: 20, amortization: 'fixedCapital', age: 1 }, 'loans');
    const before = JSON.stringify(w.L);
    expect(() => serviceLoan(w.L, loan, w.fDep1, installmentOf(w.L, loan))).toThrow(/cuota/);
    expect(JSON.stringify(w.L)).toBe(before);
  });

  it('un préstamo que vence con saldo es un error explícito (decisión de Nico, 2026-11-16)', () => {
    // Préstamo con edad 19, saldo 1.000 µ e initialAmount = 1.000 (A/L = 50 por cuota): paga 50 en las
    // edades 19 y 20 y llega a la limpieza con 900 µ pendientes. Antes se condonaba (`writeOff`, `writtenOffAtExpiry`);
    // en el base no pasa (vigilancia de cleanSM, reglas-caiani.md, sec. 39).
    const w = world();
    const loan = open(w.L, 'loan', w.b1, w.f, 1000, { rate: 0, length: 20, amortization: 'fixedCapital', age: 19 }, 'loans');
    credit(w.L, w.fDep1, 1000, 'loans');
    const cp = beginPeriod(w.L);
    expect(serviceLoan(w.L, loan, w.fDep1, installmentOf(w.L, loan)).principal).toBe(50);
    cleanup(w.L, w.b1); // edad 20
    expect(serviceLoan(w.L, loan, w.fDep1, installmentOf(w.L, loan)).principal).toBe(50);
    expect(amt(w.L, loan)).toBe(900);
    expect(() => cleanup(w.L, w.b1)).toThrow(/vence con saldo 900 µ/); // edad 21 > 20
    expect(w.L.stats.writtenOffAtExpiry).toBe(0);
    void cp;
  });

  it('adelanto del BC: solo interés, se paga entero al vencer desde las reservas', () => {
    const w = world();
    // Tasa 1% (en Caiani es 0,5%) para que el interés sea exacto: 0,01 · 100 = 1 µ.
    const adv = open(w.L, 'advance', w.cb, w.b1, 100, { rate: 0.01, length: 1, amortization: 'onlyInterest' }, 'advances');
    credit(w.L, w.res1, 100, 'advances');
    cleanup(w.L, w.cb); // edad 1
    expect(serviceLoan(w.L, adv, w.res1, installmentOf(w.L, adv))).toEqual({ interest: 1, principal: 100 });
    expect(amt(w.L, w.res1)).toBe(999);
    cleanup(w.L, w.cb); // saldo 0: se cierra
    expect(contractIds(w.L, w.b1, 'liabilities', 'advance')).toEqual([]);
    expectConsistent(w.L, w.cp);
  });
});

describe('bonos (BondMechanism, Government.payInterests)', () => {
  it('compra, interés y rescate con un banco; interés al BC', () => {
    const w = world();
    // El banco compra 5 bonos a precio 100 µ (en el modelo, precio 1 unidad).
    pay(w.L, w.res1, w.govAcc, 500, 'bonds');
    const bond = open(w.L, 'bond', w.b1, w.gov, 500, { quantity: 5, price: 100, maturity: 1, rate: 0.0025 }, 'bonds');
    // El BC compra con creación de dinero: sube la cuenta del gobierno.
    const cbBond = open(w.L, 'bond', w.cb, w.gov, 300, { quantity: 3, price: 100, maturity: 1, rate: 0.0025 }, 'bonds');
    credit(w.L, w.govAcc, 300, 'bonds');
    expect(amt(w.L, w.govAcc)).toBe(5800);
    cleanup(w.L, w.b1);
    cleanup(w.L, w.cb); // edad 1 = maturity: se paga este tick
    // Interés (1 µ a cada tenedor) y rescate.
    pay(w.L, w.govAcc, w.res1, 1, 'bondInterest');
    pay(w.L, w.govAcc, w.res1, 500, 'bonds');
    debit(w.L, bond, 500, 'bonds');
    payTo(w.L, w.govAcc, w.cb, 1, 'bondInterest');
    payTo(w.L, w.govAcc, w.cb, 300, 'bonds');
    debit(w.L, cbBond, 300, 'bonds');
    expect(amt(w.L, w.res1)).toBe(1001);
    expect(amt(w.L, w.govAcc)).toBe(5800 - 1 - 500 - 1 - 300);
    cleanup(w.L, w.b1);
    cleanup(w.L, w.cb); // edad 2 > maturity: se cierran
    expect(contractIds(w.L, w.gov, 'liabilities', 'bond')).toEqual([]);
    expectConsistent(w.L, w.cp);
  });

  it('un bono que vence sin rescatar es un error del port', () => {
    const w = world();
    open(w.L, 'bond', w.b1, w.gov, 500, { quantity: 5, price: 100, maturity: 1, age: 1 }, 'bonds');
    expect(() => cleanup(w.L, w.b1)).toThrow(/sin rescatar/);
  });
});

describe('intereses de depósitos, quitas y limpieza', () => {
  it('interés de depósitos capitalizado (Bank.payDepositInterests): gasto del banco, ingreso del hogar', () => {
    const w = world();
    credit(w.L, w.hDep, Math.round(0.01 * amt(w.L, w.hDep)), 'depositInterest');
    expect(amt(w.L, w.hDep)).toBe(303);
    expect(netFinancialWorth(w.L, w.b1)).toBe(1000 - 303);
    expectConsistent(w.L, w.cp);
  });

  it('quita: pérdida del tenedor, ganancia del emisor', () => {
    const w = world();
    writeDown(w.L, w.hDep, 30);
    expect(amt(w.L, w.hDep)).toBe(270);
    expect(w.L.flowLog.toArray().at(-1)).toMatchObject({ category: 'writeOff', payer: w.h, payee: w.b1 });
    expectConsistent(w.L, w.cp);
  });

  it('la limpieza recorre de atrás para adelante, suma edad y conserva el orden del resto', () => {
    const w = world();
    const terms = { rate: 0, length: 20, amortization: 'fixedCapital' as const };
    const l1 = open(w.L, 'loan', w.b1, w.f, 10, terms, 'loans');
    const l2 = open(w.L, 'loan', w.b1, w.f, 20, terms, 'loans');
    const l3 = open(w.L, 'loan', w.b1, w.f, 30, terms, 'loans');
    credit(w.L, w.fDep1, 60, 'loans');
    payTo(w.L, w.fDep1, w.b1, 20, 'loans');
    debit(w.L, l2, 20, 'loans');
    cleanup(w.L, w.b1);
    expect(contractIds(w.L, w.b1, 'assets', 'loan')).toEqual([l1, l3]);
    expect(contractIds(w.L, w.f, 'liabilities', 'loan')).toEqual([l1, l3]);
    expect([contractOf(w.L, l1).age, contractOf(w.L, l3).age]).toEqual([1, 1]);
    expectConsistent(w.L, w.cp);
  });
});

describe('depósito fuera de la lista del banco (FirmBankruptcyFireSales; reglas-caiani.md, sec. 19)', () => {
  it('el banco lo saca de su lista y la empresa lo conserva: los pagos lo mueven; las listas no lo ven; el ledger sigue SFC', () => {
    const w = world();
    const fDep2 = open(w.L, 'deposit', w.f, w.b2, 0, {}, 'deposits');
    pay(w.L, w.hDep, fDep2, 100, 'consumption');
    delistFromIssuer(w.L, fDep2);
    delistFromIssuer(w.L, fDep2); // otra vez: no hace nada (como `remove` de algo que no está)
    expect(contractIds(w.L, w.b2, 'liabilities', 'deposit')).toEqual([]);
    expect(contractIds(w.L, w.f, 'assets', 'deposit')).toEqual([w.fDep1, fDep2]);
    // Un pago al depósito fuera de la lista: liquida con las reservas de su banco, como cualquier otro.
    pay(w.L, w.hDep, fDep2, 50, 'consumption');
    expect(amt(w.L, fDep2)).toBe(150);
    expect(amt(w.L, w.res2)).toBe(1150);
    expect(amt(w.L, w.res1)).toBe(850);
    // Por las listas (lo que ve JMAB), el banco 2 no tiene ese pasivo; el patrimonio económico sí lo cuenta.
    expect(netFinancialWorth(w.L, w.b2)).toBe(1150);
    expect(netFinancialWorths(w.L)[w.b2]).toBe(1000);
    expectConsistent(w.L, w.cp);
    pay(w.L, fDep2, w.fDep1, 150, 'deposits');
    closeContract(w.L, fDep2);
    expect(contractIds(w.L, w.f, 'assets', 'deposit')).toEqual([w.fDep1]);
    expectConsistent(w.L, w.cp);
  });
});

describe('signos y atomicidad', () => {
  it('un pago que dejaría negativo el depósito de una empresa tira error y no modifica nada', () => {
    const w = world();
    pay(w.L, w.hDep, w.fDep1, 100, 'consumption');
    const before = JSON.stringify(w.L);
    expect(() => pay(w.L, w.fDep1, w.hDep, 101, 'wages')).toThrow(/solo las reservas y los depósitos de hogares/);
    expect(JSON.stringify(w.L)).toBe(before);
  });

  it('el depósito de un hogar puede quedar negativo (reglas-caiani.md, sec. 19): se cuenta el paso de ≥ 0 a < 0, sin el campo si no pasa', () => {
    const w = world();
    // Sin casos, `stats` no tiene el campo (el estado de una corrida sin la rama no cambia, ni su hash).
    pay(w.L, w.hDep, w.fDep1, 300, 'consumption');
    expect(amt(w.L, w.hDep)).toBe(0);
    expect('negativeHouseholdDeposits' in w.L.stats).toBe(false);
    // Operación suelta: 0 → −7.
    pay(w.L, w.hDep, w.fDep1, 7, 'ownersBailout');
    expect(amt(w.L, w.hDep)).toBe(-7);
    expect(w.L.stats.negativeHouseholdDeposits).toBe(1);
    // Sigue negativo: no se vuelve a contar. El impuesto negativo (el gobierno paga) lo deja en 0.
    pay(w.L, w.hDep, w.fDep1, 3, 'ownersBailout');
    expect(amt(w.L, w.hDep)).toBe(-10);
    expect(w.L.stats.negativeHouseholdDeposits).toBe(1);
    pay(w.L, w.govAcc, w.hDep, 10, 'taxes');
    // El hogar y la empresa están en el mismo banco: solo el pago del gobierno mueve reservas (+10 al banco del hogar).
    expect([amt(w.L, w.hDep), amt(w.L, w.res1), amt(w.L, w.govAcc)]).toEqual([0, 1010, 4990]);
    // El patrimonio del hogar negativo y el ledger sigue SFC (el depósito sigue siendo pasivo del banco, con signo).
    pay(w.L, w.hDep, w.fDep1, 4, 'ownersBailout');
    expect(netFinancialWorth(w.L, w.h)).toBe(-4);
    expect(w.L.stats.negativeHouseholdDeposits).toBe(2);
    expectConsistent(w.L, w.cp);
  });

  it('tenedor o emisor no permitido', () => {
    const w = world();
    expect(() => open(w.L, 'deposit', w.b1, w.b2, 0, {}, 'deposits')).toThrow(/no puede tener/);
    expect(() => open(w.L, 'loan', w.b1, w.h, 10, { length: 20, amortization: 'fixedCapital' }, 'loans')).toThrow();
  });

  it('las invariantes de flujos detectan un saldo cambiado por fuera de las operaciones', () => {
    const w = world();
    contractOf(w.L, w.hDep).amount += 5;
    const errors = checkFlows(w.L, w.cp);
    expect(errors.some((e) => e.startsWith('stock'))).toBe(true);
    expect(errors.some((e) => e.startsWith(`agente ${w.h}`))).toBe(true);
  });

  it('las invariantes de flujos detectan un pago corriente mal clasificado como financiero', () => {
    const w = world();
    pay(w.L, w.hDep, w.fDep1, 10, 'deposits'); // es consumo, no un movimiento entre cuentas propias
    expect(checkFlows(w.L, w.cp).some((e) => e.includes('Δ patrimonio'))).toBe(true);
  });
});
