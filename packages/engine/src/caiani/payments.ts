/**
 * Pagos de un evento en dos fases (decisión de Nico, 2026-11-13; docs/reglas-caiani.md, sec. 1,
 * "Reservas: redondeo controlado por evento").
 *
 * 1. **Fase en `double`.** El evento corre como en JMAB: cada pago entre cuentas se anota como pendiente,
 *    con su monto en µ como `double` (`PaymentBatch.pay`). Las decisiones que dependen de saldos dentro del
 *    evento usan el saldo en µ más los pendientes (`PaymentBatch.balance`), como JMAB usa sus `double`.
 * 2. **Redondeo conjunto al cerrar el evento** (`PaymentBatch.settle`): se buscan montos enteros mᵢ con
 *    |mᵢ − xᵢ| < 1 tales que, para cada cuenta que paga, cada cuenta que cobra, cada banco de las que pagan
 *    y cada banco de las que cobran, la suma de los mᵢ quede a < 1 µ de la suma de los xᵢ
 *    (`controlledRound`). Existe siempre: "cuenta ⊂ banco" del lado que paga y del lado que cobra son dos
 *    familias laminares, y la matriz de incidencia de la unión de dos familias laminares es totalmente
 *    unimodular (redondeo controlado de una tabla de doble entrada: Bacharach, 1966; Cox y Ernst, 1982).
 *    Se calcula como un flujo entero factible con cotas piso y techo en la red
 *    fuente → bancos que pagan → cuentas que pagan → pagos → cuentas que cobran → bancos que cobran → sumidero.
 * 3. **Registro** de los montos enteros en el ledger, en el orden de los pagos (`applyPayments`, atómico).
 *
 * Qué garantiza: cada cuenta queda a < 1 µ de lo que pagó o cobró en `double` en el evento; una cuenta que
 * cobra y paga en el lote, a < 1 µ en lo cobrado y en el neto (lo pagado solo, a < 2 µ); las reservas de un
 * banco cambian en (lo que cobraron sus clientes) − (lo que pagaron), con los pagos dentro del mismo banco
 * cancelados, así que quedan a < 2 µ. La cuenta del gobierno es una cuenta más, con el BC como "banco". Un
 * monto que ya es entero queda exacto. **Techo sobre el neto** (decisión de Nico, 2026-11-13): ninguna cuenta
 * que no sea de reservas paga en neto más que su saldo al empezar el lote, así que si su saldo final en
 * `double` es ≥ 0, el redondeado también, y si es 0 exacto, queda en 0 exacto. **Salvo el depósito de un hogar
 * cuyo neto en `double` ya supera su saldo** (aprobado por Nico el 2026-11-25; reglas-caiani.md, sec. 19): ahí
 * el techo se saca y el depósito queda negativo, como en JMAB.
 *
 * Determinismo: el flujo se calcula con Dinic, recorriendo las aristas en orden de inserción (el de los
 * pagos), sin azar ni `Map` iterados por claves no enteras. Solo las cuatro operaciones, `floor` y `ceil`.
 */

import { householdCeiling } from './decisions';
import { agentOf, applyPaymentArrays, contractIds, contractOf, emitPaymentRecords, householdDepositMayBeNegative, PaymentLegBuffer, type ContractId, type FlowCategory, type Ledger, type PaymentKind } from './ledger';
import type { Micro } from './money';

/** Lugar de la decisión del techo del lote de un depósito de hogar (inventario-decisiones.md, sec. A y H). */
export const SITE_HOUSEHOLD_CEILING = 'PaymentBatch.settle neto del hogar > saldo';

/** 2⁵² (literal: el motor no usa `**`; principio 4). Cota de los totales de `paySplit` (garantía en reglas-caiani.md, sec. 1). */
const TWO_POW_52 = 4_503_599_627_370_496;

/**
 * Partes del reparto de `PaymentBatch.paySplit` (regla vigente, aprobada por Nico el 2026-11-17; reglas-caiani.md, sec. 1):
 * W = Σ pesos (en el orden de la lista); para i antes del **último peso > 0** (`last`), xᵢ = (total × wᵢ) / W, y S es su
 * suma en `double` en ese orden, desde 0; los pesos 0 después de `last` reciben 0. La parte de `last` queda en 0: la pone
 * quien llama (`paySplit`: total − S, después de verificar S ≤ total). Sin validaciones: `paySplit` valida antes (pesos
 * finitos ≥ 0, W > 0). La usa también el control de las anotaciones (reference/tools/input-error-check.test.ts) para el
 * estado B, donde el total no es entero (pedido de Nico, 2026-11-19: importar la regla en vez de copiarla).
 */
export function splitShares(total: number, weights: readonly number[]): { x: number[]; last: number; S: number } {
  const n = weights.length;
  let W = 0;
  for (const w of weights) W += w;
  // "El último" es el último con peso > 0 (aprobado por Nico, 2026-11-17): un peso 0 recibe 0, como en JMAB (total × 0 / W),
  // también al final de la lista (un préstamo de saldo 0 en la quiebra del evento 20; semilla 1, tick 134).
  let last = n - 1;
  while (last > 0 && weights[last] === 0) last--;
  const x: number[] = new Array<number>(n).fill(0);
  let S = 0;
  for (let i = 0; i < last; i++) {
    const xi = (total * weights[i]!) / W;
    x[i] = xi;
    S += xi;
  }
  return { x, last, S };
}

export interface PendingPayment {
  from: ContractId;
  to: ContractId;
  /** Monto en µ, como `double` (sin redondear). */
  amount: number;
  category: FlowCategory;
  /** `account` (de cuenta a cuenta), o un pago a un préstamo (`to` es el préstamo): ver `PaymentKind`. */
  kind: PaymentKind;
}

export interface SettleReport {
  payments: number;
  /** Se usaron las cotas relajadas (ver `controlledRound`). */
  relaxed: boolean;
  /** Máximo |mᵢ − xᵢ| (< 1 por construcción). */
  maxPaymentDiff: number;
  /** Máximo |Σmᵢ − Σxᵢ| sobre las cuatro familias (< 1 con las cotas estrictas). */
  maxGroupDiff: number;
  /**
   * Cota del lote por mecanismo (decisión de Nico, 2026-11-14; reglas-caiani.md, sec. 1): para cada contrato que el
   * lote mueve, cuántos bordes redondeados de la red determinan su variación (cada uno a < 1 µ de su suma en
   * `double`). Una cuenta del lote (que paga, cobra o las dos) cuenta 1; las reservas de un banco, 1 más por cada lado
   * de la red donde aparece el banco (el que paga y el que cobra). Solo informa: no cambia el redondeo.
   */
  edges: ReadonlyMap<ContractId, number>;
}

/** Lote de pagos pendientes de un evento. Se crea al empezar el evento y se cierra con `settle`. */
export class PaymentBatch {
  // Pagos pendientes en arreglos paralelos (O2 de P5, aprobada por Nico el 2026-11-19: sin un objeto por pago). `pending`
  // los arma como objetos para quien los pida (los controles de reference/tools).
  private readonly pFrom: ContractId[] = [];
  private readonly pTo: ContractId[] = [];
  private readonly pAmount: number[] = [];
  private readonly pCategory: FlowCategory[] = [];
  private readonly pKind: PaymentKind[] = [];
  /**
   * Variación pendiente de cada contrato tocado (en µ, `double`), incluidas las reservas de liquidación: `netSlot` da su
   * posición en `netValue` (O2 de P5; antes un `Map` de contrato a valor). Cada valor empieza en 0 y suma las patas en el
   * orden de los pagos, como antes `(get ?? 0) + d`. Nada lo recorre: solo se lee por contrato (`pendingOf`, `balance`).
   */
  private readonly netSlot = new Map<ContractId, number>();
  private netValue = new Float64Array(256);
  private netSlots = 0;
  /** Búfer de las patas de un pago (`emitPaymentRecords`), reutilizado en cada `add`. */
  private readonly legBuffer = new PaymentLegBuffer();
  /**
   * Lo pagado hasta ahora por cada cuenta, sumado en `double` en el orden de los pagos: es exactamente la suma que hace
   * `controlledRound` para el grupo de la cuenta que paga (empieza en 0 y suma cada monto en ese orden). La usa
   * `paySplit`.
   */
  private readonly paidBy = new Map<ContractId, number>();
  private settled = false;

  constructor(readonly ledger: Ledger) {}

  /**
   * Anota un pago de cuenta a cuenta (como `pay` del ledger: depósitos, efectivo o reservas, con la
   * liquidación entre bancos que corresponda). `amount` en µ, `double` finito ≥ 0; un 0 no se anota.
   */
  pay(from: ContractId, to: ContractId, amount: number, category: FlowCategory): void {
    this.add('account', from, to, amount, category);
  }

  /**
   * Anota un pago a un préstamo desde la cuenta `from` (`ledger.paymentRecords`): `interest` (al prestamista,
   * el préstamo no cambia), `repay` (capital: el préstamo baja; categoría `loans`) o `bailout` (aporte de los
   * dueños: el hogar paga y el préstamo de la empresa baja; categoría `ownersBailout`). Con un bono, `interest` y
   * `repay` van con las categorías `bondInterest` y `bonds` (evento 22); con un adelanto del BC, `advanceInterest` y
   * `advances` (evento 23).
   */
  payLoan(kind: Exclude<PaymentKind, 'account' | 'bailoutRefund'>, from: ContractId, loan: ContractId, amount: number): number {
    const k = contractOf(this.ledger, loan).kind;
    const category: FlowCategory =
      kind === 'interest'
        ? k === 'bond' ? 'bondInterest' : k === 'advance' ? 'advanceInterest' : 'loanInterest'
        : kind === 'repay'
          ? k === 'bond' ? 'bonds' : k === 'advance' ? 'advances' : 'loans'
          : 'ownersBailout';
    return this.add(kind, from, loan, amount, category);
  }

  /**
   * Anota un aporte de los dueños negativo (`bailoutRefund`): el préstamo sube y el depósito del hogar cobra
   * (con las reservas del prestamista al banco del hogar). Categoría `ownersBailout`. Devuelve el índice.
   */
  refundBailout(loan: ContractId, deposit: ContractId, amount: number): number {
    return this.add('bailoutRefund', loan, deposit, amount, 'ownersBailout');
  }

  /** Monto entero con que se registró el pago `index` (el que devuelve `payLoan`), después de `settle`. */
  settledAmount(index: number): Micro {
    if (!this.settled || !this.rounded) throw new Error('PaymentBatch: el lote no se cerró');
    if (index < 0) return 0;
    return this.rounded[index] as Micro;
  }

  private rounded: number[] | undefined;

  /** Anota el pago y devuelve su índice en `pending` (−1 si el monto es 0 y no se anota). */
  private add(kind: PaymentKind, from: ContractId, to: ContractId, amount: number, category: FlowCategory): number {
    if (this.settled) throw new Error('PaymentBatch: el lote ya se cerró');
    if (!Number.isFinite(amount) || amount < 0) throw new Error(`PaymentBatch.pay: monto inválido ${amount}`);
    if (amount === 0) return -1;
    this.paidBy.set(from, (this.paidBy.get(from) ?? 0) + amount);
    // Las mismas patas que `paymentRecords`, en el mismo orden (`emitPaymentRecords` es su única implementación), sumadas
    // a lo pendiente de cada contrato en ese orden.
    const buf = this.legBuffer;
    buf.reset();
    emitPaymentRecords(this.ledger, kind, from, to, amount, category, buf);
    for (let k = 0; k < buf.legs; k++) {
      const slot = this.slotOf(buf.ids[k]!);
      this.netValue[slot] = this.netValue[slot]! + buf.deltas[k]!;
    }
    this.pFrom.push(from);
    this.pTo.push(to);
    this.pAmount.push(amount);
    this.pCategory.push(category);
    this.pKind.push(kind);
    return this.pAmount.length - 1;
  }

  /** Posición de lo pendiente del contrato en `netValue`; la crea en 0 la primera vez. */
  private slotOf(contract: ContractId): number {
    let slot = this.netSlot.get(contract);
    if (slot === undefined) {
      slot = this.netSlots++;
      if (slot === this.netValue.length) {
        const grown = new Float64Array(2 * this.netValue.length);
        grown.set(this.netValue);
        this.netValue = grown;
      }
      this.netValue[slot] = 0;
      this.netSlot.set(contract, slot);
    }
    return slot;
  }

  /** Pagos pendientes del lote, en orden, como objetos (para los controles; el lote los guarda en arreglos paralelos). */
  get pending(): PendingPayment[] {
    return this.pAmount.map((amount, i) => ({ from: this.pFrom[i]!, to: this.pTo[i]!, amount, category: this.pCategory[i]!, kind: this.pKind[i]! }));
  }

  /**
   * Reparte un total entero (µ) que paga la cuenta `from` en `double`, en proporción a `weights` (decisión de Nico,
   * 2026-11-14, "camino (a)"; reglas-caiani.md, sec. 1 y 27): la parte i es (total × wᵢ) / W, como en JMAB, salvo la del
   * último peso > 0 (k), que es total − S, con S la suma en `double` de las anteriores **acumulada como la acumula el lote**
   * (desde 0 y en el mismo orden); los pesos 0 después de k reciben 0, como en JMAB (cambio aprobado por Nico, 2026-11-17:
   * antes "el último" era el último de la lista, y con un peso 0 al final la última parte podía quedar en −ε). `payOne(i, monto)` anota cada pago en el lote, en orden y sin otros pagos de `from` en el
   * medio. Garantía (escrita en la sec. 1): la suma que el lote hace para el grupo de `from` da exactamente `total`, así
   * que el redondeo controlado reparte exactamente `total` en µ (piso = techo). Se verifica al terminar. Errores: `from`
   * ya pagó algo en el lote, total no entero o ≥ 2⁵², pesos inválidos, o S > total.
   */
  paySplit(from: ContractId, total: Micro, weights: readonly number[], payOne: (i: number, amount: number) => void): number[] {
    if ((this.paidBy.get(from) ?? 0) !== 0) throw new Error(`PaymentBatch.paySplit: la cuenta ${from} ya pagó en el lote`);
    if (!Number.isSafeInteger(total) || total < 0 || total >= TWO_POW_52) throw new Error(`PaymentBatch.paySplit: total inválido ${total}`);
    const n = weights.length;
    if (n === 0) {
      if (total === 0) return [];
      throw new Error('PaymentBatch.paySplit: no hay a quién repartir');
    }
    let W = 0;
    for (const w of weights) {
      if (!Number.isFinite(w) || w < 0) throw new Error(`PaymentBatch.paySplit: peso inválido ${w}`);
      W += w;
    }
    if (!(W > 0)) throw new Error('PaymentBatch.paySplit: pesos en 0');
    const { x, last, S } = splitShares(total, weights);
    if (!(S <= total)) throw new Error(`PaymentBatch.paySplit: las primeras partes suman ${S} > ${total}`);
    x[last] = total - S;
    x.forEach((xi, i) => payOne(i, xi));
    if ((this.paidBy.get(from) ?? 0) !== total) throw new Error(`PaymentBatch.paySplit: el lote suma ${this.paidBy.get(from)} para ${from}, no ${total}`);
    return x;
  }

  /**
   * Lo pendiente del contrato en el lote (µ, `double`; 0 si no se tocó): `balance(c)` = saldo del ledger + esto, con la
   * misma suma. Para quien ya tiene el saldo del ledger a mano (evento 25, O1 de P5).
   */
  pendingOf(contract: ContractId): number {
    const slot = this.netSlot.get(contract);
    return slot === undefined ? 0 : this.netValue[slot]!;
  }

  /** Saldo del contrato en µ (`double`): el del ledger más los pagos pendientes del lote. */
  balance(contract: ContractId): number {
    return contractOf(this.ledger, contract).amount + this.pendingOf(contract);
  }

  /** Redondeo controlado de los pendientes y registro en el ledger (atómico). Cierra el lote. */
  settle(): SettleReport {
    if (this.settled) throw new Error('PaymentBatch: el lote ya se cerró');
    this.settled = true;
    // O3 de P5 (aprobada por Nico, 2026-11-19): lee los arreglos paralelos del lote, sin armar objetos por pago. Los
    // arreglos que recibe `controlledRound` y el orden de los pagos son los mismos que antes.
    const n = this.pAmount.length;
    if (n === 0) {
      this.rounded = [];
      return { payments: 0, relaxed: false, maxPaymentDiff: 0, maxGroupDiff: 0, edges: new Map() };
    }
    const L = this.ledger;
    const kinds = this.pKind;
    const x = this.pAmount;
    const fromAcc = this.pFrom;
    // Grupo de la "cuenta que cobra": la cuenta, o el préstamo para el capital (`repay`, `bailout`: la suma de lo
    // que baja cada préstamo queda a < 1 µ); el interés y el sobrepago de un préstamo son un grupo aparte (clave
    // −(id + 1); nunca van juntos: el sobrepago es de una empresa que quebró y no paga intereses), así el techo
    // del préstamo (abajo) no los incluye.
    const toAcc = new Array<number>(n);
    for (let i = 0; i < n; i++) toAcc[i] = kinds[i] === 'interest' || kinds[i] === 'bailoutExcess' ? -(this.pTo[i]! + 1) : this.pTo[i]!;
    // Banco que paga: el emisor de la cuenta que paga, o el prestamista en la devolución de un aporte (el préstamo
    // "paga": las reservas salen del prestamista).
    const fromBank = new Array<number>(n);
    for (let i = 0; i < n; i++) {
      const c = contractOf(L, this.pFrom[i]!);
      fromBank[i] = kinds[i] === 'bailoutRefund' ? c.holder : c.issuer;
    }
    // Banco que cobra: el emisor de la cuenta que cobra, o el prestamista (el que recibe las reservas).
    const toBank = new Array<number>(n);
    for (let i = 0; i < n; i++) {
      const c = contractOf(L, this.pTo[i]!);
      toBank[i] = kinds[i] === 'account' || kinds[i] === 'bailoutRefund' ? c.issuer : c.holder;
    }
    // Techo de lo que paga en neto (pagado − cobrado) cada cuenta que no es de reservas (las reservas pueden
    // quedar negativas): su saldo al empezar el lote. Para una cuenta que solo paga es el techo de lo pagado.
    // Un préstamo que "paga" (la devolución de un aporte) sube: no tiene techo de ese lado.
    // Depósito de hogar (aprobado por Nico el 2026-11-25; reglas-caiani.md, sec. 1 y 19): el techo se mantiene si lo pagado
    // en neto en `double` (`net`, la suma de `controlledRound`) no supera el saldo, y se saca si lo supera (JMAB lo deja
    // negativo: aporte de los dueños, eventos 20 y 21). Así el redondeo no cambia el signo donde el `double` queda ≥ 0. Es
    // una decisión frágil (inventario-decisiones.md, sec. H): en modo oráculo, la rama de JMAB.
    const payerCap = (acc: number, net: number): number | undefined => {
      const c = contractOf(L, acc);
      if (c.kind === 'reserves' || c.kind === 'loan') return undefined;
      if (householdDepositMayBeNegative(L, c)) {
        if (householdCeiling(SITE_HOUSEHOLD_CEILING, net, c.amount, acc, c.holder)) return undefined;
        if (net > c.amount && Math.floor(net) > c.amount) {
          // solo rama forzada (modo oráculo): inventario-decisiones H (R3: JMAB queda ≥ 0 y el neto del port supera el saldo
          // en ≥ 1 µ; con el techo no hay redondeo factible)
          throw new Error(`${SITE_HOUSEHOLD_CEILING}: rama forzada no portada (depósito ${acc}: neto ${net} µ, saldo ${c.amount} µ; inventario-decisiones H, R3)`);
        }
      }
      return c.amount;
    };
    // Techo de los préstamos que bajan: su saldo (un préstamo no puede quedar negativo). Si además sube en el lote
    // (devolución de un aporte), el techo es de lo que baja en neto (`controlledRound`).
    const loanGroups = new Set<number>();
    for (let i = 0; i < n; i++) if (kinds[i] === 'repay' || kinds[i] === 'bailout') loanGroups.add(this.pTo[i]!);
    const receiverCap = (acc: number): number | undefined => (loanGroups.has(acc) ? contractOf(L, acc).amount : undefined);
    const r = controlledRound(x, { fromBank, fromAcc, toAcc, toBank }, payerCap, receiverCap);
    applyPaymentArrays(L, { from: this.pFrom, to: this.pTo, amount: r.m, category: this.pCategory, kind: kinds });
    this.rounded = r.m;
    // Bordes redondeados por contrato (cota del lote por mecanismo). Las claves negativas de `toAcc` (interés y
    // sobrepago de un préstamo) no mueven el préstamo: no cuentan para él. La liquidación con efectivo (no pasa en el
    // base) no se cuenta: el contrato de liquidación es el de reservas.
    const edges = new Map<ContractId, number>();
    const bump = (c: ContractId) => edges.set(c, (edges.get(c) ?? 0) + 1);
    // Cada cuenta una vez, en el orden de primera aparición en fromAcc y después en toAcc (como el `Set` de antes).
    const accounts = new Set<number>(fromAcc);
    for (const k of toAcc) if (k >= 0) accounts.add(k);
    for (const a of accounts) bump(a);
    const settlement = (bank: number) => (agentOf(L, bank).sector === 'bank' ? contractIds(L, bank, 'assets', 'reserves')[0] : undefined);
    for (const b of new Set(fromBank)) {
      const c = settlement(b);
      if (c !== undefined) bump(c);
    }
    for (const b of new Set(toBank)) {
      const c = settlement(b);
      if (c !== undefined) bump(c);
    }
    return { payments: n, relaxed: r.relaxed, maxPaymentDiff: r.maxPaymentDiff, maxGroupDiff: r.maxGroupDiff, edges };
  }
}

// ---------------------------------------------------------------------------------------------
// Redondeo controlado
// ---------------------------------------------------------------------------------------------

export interface PaymentGroups {
  /** Por pago: banco (emisor) de la cuenta que paga, cuenta que paga, cuenta que cobra, banco de la que cobra. */
  fromBank: readonly number[];
  fromAcc: readonly number[];
  toAcc: readonly number[];
  toBank: readonly number[];
}

export interface ControlledRounding {
  m: number[];
  relaxed: boolean;
  maxPaymentDiff: number;
  maxGroupDiff: number;
}

/**
 * Tolerancia de las cotas relajadas, en µ. Las sumas de los xᵢ se calculan en `double`: si la suma exacta
 * está pegada a un entero, el error de la suma en `double` (del orden de 10⁻⁶ µ para sumas de 10¹⁰ µ) puede
 * dejarla del otro lado y volver infactibles las cotas estrictas. En ese caso (rarísimo) se reintenta con
 * [⌊s − ε⌋, ⌈s + ε⌉]; la garantía de esa familia pasa a ser ≤ 1 µ (en vez de < 1). Se informa en `relaxed`.
 */
export const RELAXED_EPSILON = 1e-3;

/**
 * Redondeo controlado de los montos `x` (en µ, `double` ≥ 0): enteros mᵢ ∈ {⌊xᵢ⌋, ⌈xᵢ⌉} tales que la suma
 * de cada grupo de cada familia (cuenta que paga ⊂ banco de la que paga; cuenta que cobra ⊂ banco de la que
 * cobra) quede en {⌊s⌋, ⌈s⌉}, con s la suma en `double` de sus xᵢ (en el orden de los pagos). `cap(cuenta, neto)`
 * agrega un techo entero a lo que paga en neto una cuenta (su saldo; recibe lo pagado en neto en `double` y se llama una
 * vez por cuenta), y `receiverCap(cuenta)`, a lo que cobra
 * en neto una cuenta (el saldo de un préstamo que baja; si además "paga", lo que baja en neto).
 *
 * **Cuentas que cobran y pagan** (la misma clave en `fromAcc` y en `toAcc`, en el mismo banco): en vez de lo
 * pagado P, se acota el neto P − R en {⌊p − r⌋, ⌈p − r⌉} (con el techo `cap`) y lo cobrado R en {⌊r⌋, ⌈r⌉};
 * los bancos de esas cuentas, sin lo que ellas cobran (P_banco − ΣR, R_banco − ΣR, cada uno a < 1 µ de su
 * `double`: las reservas, que cambian en la diferencia, a < 2 µ). Sigue siendo una red de flujo: hay solución
 * entera si la hay fraccionaria (Hoffman), y los xᵢ lo son si ninguna cuenta paga en neto más que su techo.
 *
 * Tira un error si los grupos no son laminares (una cuenta con dos bancos) o si no hay solución ni con las
 * cotas relajadas (no debería pasar salvo por un techo que la suma en `double` ya supera: un sobregiro real).
 */
export function controlledRound(
  x: readonly number[],
  g: PaymentGroups,
  cap: (account: number, net: number) => number | undefined = () => undefined,
  receiverCap: (account: number) => number | undefined = () => undefined,
): ControlledRounding {
  const n = x.length;
  for (const v of x) if (!Number.isFinite(v) || v < 0) throw new Error(`controlledRound: monto inválido ${v}`);
  // Grupos: índice denso por familia, en orden de primera aparición (determinista).
  const fam = (keys: readonly number[]) => {
    const index = new Map<number, number>();
    const key: number[] = [];
    const of = keys.map((k) => {
      let i = index.get(k);
      if (i === undefined) {
        i = key.length;
        index.set(k, i);
        key.push(k);
      }
      return i;
    });
    return { of, key };
  };
  const PB = fam(g.fromBank);
  const PA = fam(g.fromAcc);
  const QA = fam(g.toAcc);
  const QB = fam(g.toBank);
  // Laminaridad: cada cuenta en un solo banco.
  const bankOfPA = new Array<number>(PA.key.length).fill(-1);
  const bankOfQA = new Array<number>(QA.key.length).fill(-1);
  for (let i = 0; i < n; i++) {
    const a = PA.of[i] as number;
    const b = QA.of[i] as number;
    if ((bankOfPA[a] as number) >= 0 && bankOfPA[a] !== PB.of[i]) throw new Error(`controlledRound: la cuenta ${PA.key[a]} paga desde dos bancos`);
    if ((bankOfQA[b] as number) >= 0 && bankOfQA[b] !== QB.of[i]) throw new Error(`controlledRound: la cuenta ${QA.key[b]} cobra en dos bancos`);
    bankOfPA[a] = PB.of[i] as number;
    bankOfQA[b] = QB.of[i] as number;
  }
  const sums = (of: readonly number[], size: number) => {
    const s = new Array<number>(size).fill(0);
    for (let i = 0; i < n; i++) s[of[i] as number] = (s[of[i] as number] as number) + (x[i] as number);
    return s;
  };
  const sPB = sums(PB.of, PB.key.length);
  const sPA = sums(PA.of, PA.key.length);
  const sQA = sums(QA.of, QA.key.length);
  const sQB = sums(QB.of, QB.key.length);

  // Cuentas que cobran y pagan en el lote ("mixtas"): la arista banco → cuenta del lado que paga lleva el neto
  // pagado (P − R), con el techo de la cuenta (`cap`), y lo cobrado (R) va por una arista cuenta que cobra →
  // cuenta que paga, en vez de ir al banco que cobra. Las aristas de los bancos llevan entonces las sumas sin lo
  // cobrado por sus cuentas mixtas (P_banco − ΣR y R_banco − ΣR): la variación de las reservas, que es la
  // diferencia, no cambia (decisión de Nico, 2026-11-13; reglas-caiani.md, sec. 1, "Techo sobre el neto").
  const qaOfKey = new Map<number, number>();
  QA.key.forEach((k, j) => qaOfKey.set(k, j));
  /** Por cuenta que paga: índice de la misma cuenta del lado que cobra, o −1. */
  const mixedQA = PA.key.map((k) => qaOfKey.get(k) ?? -1);
  const isMixedQA = new Array<boolean>(QA.key.length).fill(false);
  const tPB = [...sPB];
  const tQB = [...sQB];
  /** Neto pagado (en double) de cada cuenta que paga: p − r si es mixta, p si no. */
  const tPA = [...sPA];
  mixedQA.forEach((j, k) => {
    if (j < 0) return;
    const b = bankOfPA[k] as number;
    if (PB.key[b] !== QB.key[bankOfQA[j] as number]) {
      throw new Error(`controlledRound: la cuenta ${PA.key[k]} paga desde el banco ${PB.key[b]} y cobra en el ${QB.key[bankOfQA[j] as number]}`);
    }
    isMixedQA[j] = true;
    const r = sQA[j] as number;
    tPA[k] = (sPA[k] as number) - r;
    tPB[b] = (tPB[b] as number) - r;
    tQB[bankOfQA[j] as number] = (tQB[bankOfQA[j] as number] as number) - r;
  });
  // Techo de cada cuenta que paga, una vez (el de un depósito de hogar depende del neto en `double` y registra una
  // decisión: no se repite en el reintento con las cotas relajadas). En el orden de las cuentas que pagan.
  const caps = tPA.map((s, k) => cap(PA.key[k] as number, s));

  const attempt = (eps: number): number[] | null => {
    const lo = (s: number) => Math.floor(s - eps);
    const hi = (s: number) => Math.ceil(s + eps);
    // Nodos: 0 = fuente, 1 = sumidero, después PB, PA, QA, QB.
    const oPB = 2;
    const oPA = oPB + PB.key.length;
    const oQA = oPA + PA.key.length;
    const oQB = oQA + QA.key.length;
    const nodes = oQB + QB.key.length;
    // Aristas que se agregan abajo (más una por nodo con exceso en `feasible`): para preasignar la red (O4 de P5).
    let mixedCount = 0;
    for (const j of mixedQA) if (j >= 0) mixedCount++;
    const maxEdges = tPB.length + tPA.length + n + mixedCount + (sQA.length - mixedCount) + tQB.length + 1 + nodes;
    const net = new LowerBoundNetwork(nodes, maxEdges);
    tPB.forEach((s, k) => net.edge(0, oPB + k, lo(s), hi(s)));
    tPA.forEach((s, k) => {
      const c = caps[k];
      // Cuenta mixta con techo del lado que cobra (un préstamo que baja con aportes y sube con devoluciones): lo
      // que baja en neto (R − P) no supera su saldo, o sea P − R ≥ −techo.
      const rc = (mixedQA[k] as number) >= 0 ? receiverCap(PA.key[k] as number) : undefined;
      net.edge(oPB + (bankOfPA[k] as number), oPA + k, rc === undefined ? lo(s) : Math.max(lo(s), -rc), c === undefined ? hi(s) : Math.min(hi(s), c));
    });
    const payEdges = x.map((v, i) => net.edge(oPA + (PA.of[i] as number), oQA + (QA.of[i] as number), Math.floor(v), Math.ceil(v)));
    mixedQA.forEach((j, k) => {
      if (j >= 0) net.edge(oQA + j, oPA + k, lo(sQA[j] as number), hi(sQA[j] as number));
    });
    sQA.forEach((s, k) => {
      if (isMixedQA[k]) return;
      const c = receiverCap(QA.key[k] as number);
      net.edge(oQA + k, oQB + (bankOfQA[k] as number), lo(s), c === undefined ? hi(s) : Math.min(hi(s), c));
    });
    tQB.forEach((s, k) => net.edge(oQB + k, 1, lo(s), hi(s)));
    net.edge(1, 0, 0, INF);
    if (!net.feasible()) return null;
    return payEdges.map((e) => net.flowOn(e));
  };

  let relaxed = false;
  let m = attempt(0);
  if (m === null) {
    relaxed = true;
    m = attempt(RELAXED_EPSILON);
  }
  if (m === null) throw new Error('controlledRound: no hay redondeo factible (¿una cuenta paga más que su saldo?)');
  let maxPaymentDiff = 0;
  m.forEach((v, i) => (maxPaymentDiff = Math.max(maxPaymentDiff, Math.abs(v - (x[i] as number)))));
  // Diferencia de cada arista de grupo (las que acota la red): bancos sin lo cobrado por sus cuentas mixtas, neto
  // pagado de las cuentas que pagan, lo cobrado por cada cuenta que cobra.
  let maxGroupDiff = 0;
  const groupTotals = (of: readonly number[], size: number) => {
    const t = new Array<number>(size).fill(0);
    for (let i = 0; i < n; i++) t[of[i] as number] = (t[of[i] as number] as number) + (m![i] as number);
    return t;
  };
  const mPB = groupTotals(PB.of, PB.key.length);
  const mPA = groupTotals(PA.of, PA.key.length);
  const mQA = groupTotals(QA.of, QA.key.length);
  const mQB = groupTotals(QB.of, QB.key.length);
  mixedQA.forEach((j, k) => {
    if (j < 0) return;
    const r = mQA[j] as number;
    mPA[k] = (mPA[k] as number) - r;
    mPB[bankOfPA[k] as number] = (mPB[bankOfPA[k] as number] as number) - r;
    mQB[bankOfQA[j] as number] = (mQB[bankOfQA[j] as number] as number) - r;
  });
  for (const [mt, st] of [
    [mPB, tPB],
    [mPA, tPA],
    [mQA, sQA],
    [mQB, tQB],
  ] as const) {
    mt.forEach((v, k) => (maxGroupDiff = Math.max(maxGroupDiff, Math.abs(v - (st[k] as number)))));
  }
  return { m, relaxed, maxPaymentDiff, maxGroupDiff };
}

// ---------------------------------------------------------------------------------------------
// Flujo entero factible con cotas inferiores (circulación), por Dinic
// ---------------------------------------------------------------------------------------------

/** 2⁵² (sin `**`: principio 4). */
const INF = 4_503_599_627_370_496;

/**
 * Red con cotas [lo, hi] por arista. `feasible` busca una circulación entera que las cumpla (con la arista
 * sumidero → fuente agregada por quien la usa): reduce las cotas inferiores a ofertas y demandas en los nodos
 * y corre un flujo máximo desde una superfuente a un supersumidero (Dinic). Determinista.
 */
class LowerBoundNetwork {
  // Arreglos tipados preasignados (O4 de P5, aprobada por Nico el 2026-11-19); antes, arreglos de JS que crecían con
  // `push`. Mismos valores: índices enteros chicos (Int32) y capacidades enteras < 2⁵³ (Float64, exactas), con las mismas
  // operaciones y en el mismo orden.
  private readonly head: Int32Array;
  private readonly to: Int32Array;
  private readonly cap: Float64Array;
  private readonly next: Int32Array;
  private readonly lower: Float64Array;
  private readonly excess: Float64Array;
  private readonly tail: Int32Array;
  private arcs = 0;
  private nodes: number;

  constructor(nodes: number, maxEdges: number) {
    this.nodes = nodes;
    this.head = new Int32Array(nodes + 2).fill(-1);
    this.tail = new Int32Array(nodes + 2).fill(-1);
    this.excess = new Float64Array(nodes);
    this.to = new Int32Array(2 * maxEdges);
    this.cap = new Float64Array(2 * maxEdges);
    this.next = new Int32Array(2 * maxEdges).fill(-1);
    this.lower = new Float64Array(2 * maxEdges);
  }

  private addArc(u: number, v: number, c: number): number {
    const e = this.arcs;
    if (e + 2 > this.to.length) throw new Error('LowerBoundNetwork: más aristas que las previstas');
    this.arcs = e + 2;
    this.to[e] = v;
    this.to[e + 1] = u;
    this.cap[e] = c;
    this.cap[e + 1] = 0;
    // Inserción al final de la lista de u y de v (orden de inserción, para el determinismo del recorrido).
    this.append(u, e);
    this.append(v, e + 1);
    return e;
  }

  private append(u: number, e: number): void {
    const t = this.tail[u]!;
    if (t < 0) this.head[u] = e;
    else this.next[t] = e;
    this.tail[u] = e;
  }

  /** Arista u → v con cotas [lo, hi] enteras. Devuelve su id. */
  edge(u: number, v: number, lo: number, hi: number): number {
    if (!(lo <= hi)) {
      // Cotas vacías (solo con un techo por debajo del piso): arista imposible.
      const e = this.addArc(u, v, 0);
      this.lower[e] = lo;
      this.excess[v] = (this.excess[v] as number) + lo;
      this.excess[u] = (this.excess[u] as number) - lo;
      this.impossible = true;
      return e;
    }
    const e = this.addArc(u, v, hi - lo);
    this.lower[e] = lo;
    this.excess[v] = (this.excess[v] as number) + lo;
    this.excess[u] = (this.excess[u] as number) - lo;
    return e;
  }

  private impossible = false;
  private initialCap: Float64Array = new Float64Array(0);

  feasible(): boolean {
    if (this.impossible) return false;
    const s = this.nodes;
    const t = this.nodes + 1;
    this.nodes += 2;
    let need = 0;
    for (let v = 0; v < s; v++) {
      const ex = this.excess[v] as number;
      if (ex > 0) {
        this.addArc(s, v, ex);
        need += ex;
      } else if (ex < 0) this.addArc(v, t, -ex);
    }
    this.initialCap = this.cap.slice(0, this.arcs);
    return this.maxFlow(s, t) === need;
  }

  /** Flujo en la arista `e` (cota inferior + lo que pasó). */
  flowOn(e: number): number {
    return (this.lower[e] as number) + (this.initialCap[e] as number) - (this.cap[e] as number);
  }

  private maxFlow(s: number, t: number): number {
    const N = this.nodes;
    const level = new Int32Array(N);
    const it = new Int32Array(N);
    const queue = new Int32Array(N);
    const path = new Int32Array(N);
    let flow = 0;
    for (;;) {
      level.fill(-1);
      level[s] = 0;
      // BFS: la misma cola de antes (cada nodo entra una vez), en un arreglo fijo.
      queue[0] = s;
      let qEnd = 1;
      for (let q = 0; q < qEnd; q++) {
        const u = queue[q]!;
        for (let e = this.head[u]!; e >= 0; e = this.next[e]!) {
          const v = this.to[e]!;
          if (this.cap[e]! > 0 && level[v] === -1) {
            level[v] = level[u]! + 1;
            queue[qEnd++] = v;
          }
        }
      }
      if (level[t] === -1) return flow;
      for (let u = 0; u < N; u++) it[u] = this.head[u]!;
      for (;;) {
        const f = this.augment(s, t, INF, level, it, path);
        if (f === 0) break;
        flow += f;
      }
    }
  }

  /** Camino aumentante en el grafo de niveles (DFS iterativo, con punteros de arista por nodo; la pila en `path`). */
  private augment(s: number, t: number, limit: number, level: Int32Array, it: Int32Array, path: Int32Array): number {
    let depth = 0;
    let u = s;
    for (;;) {
      if (u === t) {
        let f = limit;
        for (let k = 0; k < depth; k++) f = Math.min(f, this.cap[path[k]!]!);
        for (let k = 0; k < depth; k++) {
          const e = path[k]!;
          this.cap[e] = this.cap[e]! - f;
          this.cap[e ^ 1] = this.cap[e ^ 1]! + f;
        }
        return f;
      }
      let advanced = false;
      for (; it[u]! >= 0; it[u] = this.next[it[u]!]!) {
        const e = it[u]!;
        const v = this.to[e]!;
        if (this.cap[e]! > 0 && level[v] === level[u]! + 1) {
          path[depth++] = e;
          u = v;
          advanced = true;
          break;
        }
      }
      if (advanced) continue;
      // Callejón sin salida: se poda el nodo y se retrocede.
      level[u] = -1;
      if (depth === 0) return 0;
      const back = path[--depth]!;
      u = this.to[back ^ 1]!;
      it[u] = this.next[it[u]!]!;
    }
  }
}
