/*
 * Petri — Copyright (C) 2026 Nicolas Picotto
 * SPDX-License-Identifier: GPL-3.0-or-later
 *
 * Traducción a TypeScript, MODIFICADA, de código de:
 *   JMAB / modelo Benchmark — Copyright (C) 2013 Alessandro Caiani and Antoine Godin
 *   (GNU GPL v3 o posterior). https://github.com/S120/jmab, https://github.com/S120/benchmark
 * Clases de origen: jmab.agents.AbstractBank.transfer, modellone.agents.CentralBank.transfer,
 *   jmab.agents.SimpleAbstractAgent.cleanSM, jmab.goods.Loan / Bond (remove, update),
 *   modellone.agents.CapitalFirm.computeDebtPayments / payInterests, modellone.agents.Bank.payInterests
 *   (referencia: benchmarkModel.jar del paper; fuente equivalente en reference/jmab-2015).
 * Modificaciones: ver docs/ledger-contratos.md (cada diferencia con el original está documentada
 *   como adaptación).
 */

/**
 * Ledger de contratos del port de Caiani (P1). Diseño en docs/ledger-contratos.md.
 *
 * - Cada contrato tiene un solo saldo, que es activo del tenedor y pasivo del emisor: las filas de la
 *   matriz de balances suman cero por construcción (como los ítems compartidos de JMAB).
 * - Cada agente guarda, por tipo, las listas de ids de sus activos y pasivos en el orden de JMAB
 *   (orden de inserción; la limpieza conserva el orden).
 * - Las operaciones de este archivo son la única forma de modificar saldos. Cada una registra su
 *   categoría de flujo (flows.ts verifica las invariantes de flujos con ese registro).
 * - Las operaciones son atómicas: si una pata dejaría un saldo con signo prohibido, tiran un error
 *   sin haber modificado nada.
 */

import { CarryRounder, assertMicro, assertNonNegativeMicro, type Micro } from './money';

export type AgentId = number;
export type ContractId = number;

export const SECTORS = ['household', 'consumptionFirm', 'capitalFirm', 'bank', 'government', 'centralBank'] as const;
export type Sector = (typeof SECTORS)[number];

/**
 * Tipos de contrato, en el orden de los ids de JMAB (StaticValues.SM_*: 0, 1, 4, 5, 6, 7), y después los de las
 * extensiones (cambio-de-enfoque.md, "Extensiones"):
 * - `treasuryAdvance`: adelanto del BC al Tesoro (F-b, criterio de la Fase 0 sobre el port; aprobado por Nico el
 *   2026-11-30). Tenedor el BC, emisor el gobierno; sin interés ni vencimiento; acumulado (`treasuryAdvanceEvent`, events.ts).
 * Las listas y las celdas de movimientos de los tipos de extensión se crean **la primera vez que se usan** (`open`,
 * `commitMerged`): sin la extensión, el estado es el del base, también su hash.
 */
export const CONTRACT_KINDS = ['cash', 'deposit', 'loan', 'bond', 'reserves', 'advance', 'treasuryAdvance'] as const;
/** Tipos del base de Caiani: los que tienen lista desde la creación del agente. */
export const BASE_KIND_COUNT = 6;
export type ContractKind = (typeof CONTRACT_KINDS)[number];

export const SECTOR_INDEX: Readonly<Record<Sector, number>> = {
  household: 0,
  consumptionFirm: 1,
  capitalFirm: 2,
  bank: 3,
  government: 4,
  centralBank: 5,
};
export const KIND_INDEX: Readonly<Record<ContractKind, number>> = {
  cash: 0,
  deposit: 1,
  loan: 2,
  bond: 3,
  reserves: 4,
  advance: 5,
  treasuryAdvance: 6,
};

/** Tenedores y emisores permitidos por tipo (escenario base de Caiani; ledger-contratos.md, sec. 1). */
export const ALLOWED: Readonly<Record<ContractKind, { holders: readonly Sector[]; issuers: readonly Sector[] }>> = {
  cash: { holders: ['household', 'consumptionFirm', 'capitalFirm', 'bank'], issuers: ['centralBank'] },
  deposit: { holders: ['household', 'consumptionFirm', 'capitalFirm'], issuers: ['bank'] },
  loan: { holders: ['bank'], issuers: ['consumptionFirm', 'capitalFirm'] },
  bond: { holders: ['bank', 'centralBank'], issuers: ['government'] },
  // La cuenta del gobierno en el BC es un "Deposit" de tipo reservas en JMAB.
  reserves: { holders: ['bank', 'government'], issuers: ['centralBank'] },
  advance: { holders: ['centralBank'], issuers: ['bank'] },
  treasuryAdvance: { holders: ['centralBank'], issuers: ['government'] },
};

/** Tipos que funcionan como medio de pago (`pay`, `payTo`). */
const MONEY_KINDS: readonly ContractKind[] = ['cash', 'deposit', 'reserves'];

export type Amortization = 'fixedCapital' | 'onlyInterest';

export interface Contract {
  id: ContractId;
  kind: ContractKind;
  holder: AgentId;
  issuer: AgentId;
  /**
   * Saldo en µ. ≥ 0 salvo las reservas, que pueden quedar negativas durante el tick (sec. 2.4), y el depósito de un hogar,
   * que puede quedar negativo entre los eventos 20 y 24 (`householdDepositMayBeNegative`; reglas-caiani.md, sec. 19).
   */
  amount: Micro;
  /** Edad en ticks. Solo cambia para préstamos, bonos y adelantos (los demás no tienen `update`). */
  age: number;
  rate: number;
  // Préstamos y adelantos.
  length?: number;
  amortization?: Amortization;
  initialAmount?: Micro;
  // Bonos.
  quantity?: number;
  price?: number;
  maturity?: number;
  /**
   * El emisor lo sacó de su lista de pasivos y el tenedor lo conserva (`delistFromIssuer`): el segundo depósito de
   * una empresa que quiebra (`FirmBankruptcyFireSales`, reglas-caiani.md, sec. 19). Sigue siendo un pasivo del
   * emisor para las invariantes (`netFinancialWorths`), pero las reglas que recorren las listas del emisor (sus
   * depósitos, sus intereses) no lo ven, como en JMAB.
   */
  delisted?: boolean;
}

export interface ContractTerms {
  rate?: number;
  age?: number;
  length?: number;
  amortization?: Amortization;
  /** Por defecto, el monto con que se abre (como el constructor de Loan). */
  initialAmount?: Micro;
  quantity?: number;
  price?: number;
  maturity?: number;
}

export interface AgentAccounts {
  id: AgentId;
  sector: Sector;
  /** Por índice de tipo (KIND_INDEX): ids en orden de inserción. */
  assets: ContractId[][];
  liabilities: ContractId[][];
}

/**
 * Categorías de flujo: filas de la matriz de transacciones (cuadro 2 del paper). Las corrientes
 * cambian el patrimonio financiero de las partes; las financieras solo cambian la composición del
 * balance (sus filas son las de variación de stocks).
 */
export const FLOW_CATEGORIES = {
  consumption: 'current',
  wages: 'current',
  unemploymentBenefits: 'current',
  investment: 'current',
  taxes: 'current',
  depositInterest: 'current',
  bondInterest: 'current',
  loanInterest: 'current',
  advanceInterest: 'current',
  dividends: 'current',
  centralBankProfits: 'current',
  /** Adelanto del BC al Tesoro (extensión F-b; `treasuryAdvanceEvent`): el contrato y la cuenta del gobierno suben juntos. */
  treasuryAdvances: 'financial',
  /** Pérdida del tenedor y ganancia del emisor: quiebras, quitas, préstamos que vencen con saldo. */
  writeOff: 'current',
  /**
   * Aporte de los dueños en la quiebra de una empresa de consumo (`FirmBankruptcyFireSales`): transferencia
   * corriente de los hogares a la empresa, que cancela deuda (decisión de Nico, 2026-11-13).
   */
  ownersBailout: 'current',
  loans: 'financial',
  advances: 'financial',
  bonds: 'financial',
  /** Movimientos entre cuentas propias y entre efectivo y depósitos. */
  deposits: 'financial',
} as const;
export type FlowCategory = keyof typeof FLOW_CATEGORIES;

export interface FlowRecord {
  category: FlowCategory;
  /** Quien paga (pierde patrimonio en un flujo corriente). */
  payer: AgentId;
  payee: AgentId;
  amount: Micro;
  /** Contratos cuyo saldo cambió en esta operación. */
  contracts: ContractId[];
  /** Variación de cada uno (mismo orden que `contracts`). */
  deltas: Micro[];
}

const FLOW_CATEGORY_LIST = Object.keys(FLOW_CATEGORIES) as FlowCategory[];
const FLOW_CATEGORY_INDEX = new Map(FLOW_CATEGORY_LIST.map((c, i) => [c, i] as const));
/** Texto de cada categoría en el hash (`JSON.stringify`), calculado una vez. */
const FLOW_CATEGORY_TEXT = FLOW_CATEGORY_LIST.map((c) => JSON.stringify(c));
const hashNumber = (v: number) => (Number.isFinite(v) ? JSON.stringify(v) : String(v));

function int32(x: number, what: string): number {
  if ((x | 0) !== x) throw new Error(`registro de flujos: ${what} ${x} no es un entero de 32 bits`);
  return x;
}

/**
 * Registro de flujos del período en columnas de arreglos tipados (P6, paso 6b, opción (a) aprobada por Nico el
 * 2026-12-03). Guarda lo mismo que el arreglo de `FlowRecord` de antes, sin un objeto ni dos arreglos por registro:
 * - por registro: categoría (índice en `FLOW_CATEGORIES`), pagador, cobrador, monto y dónde empiezan sus patas;
 * - por pata: contrato y variación (incluidas las de variación 0, como antes).
 * Montos y variaciones en `Float64Array`: guardan cualquier `number` tal cual (también −0 y NaN). Ids en `Int32Array`:
 * un id que no es un entero de 32 bits da error explícito (no se trunca). Las columnas crecen al doble y se reutilizan
 * entre períodos (`clear`).
 * **Hash:** `writeHashText` escribe exactamente el texto que el recorrido de `hashCaianiState` escribía para el arreglo de
 * objetos (claves ordenadas: amount, category, contracts, deltas, payee, payer), así el hash del estado no cambia
 * (`test/caiani-flowlog.test.ts`). Los recorridos de hash lo reconocen por ese método. `toJSON` da el arreglo de objetos.
 */
export class FlowLog {
  private n = 0;
  private legs = 0;
  private category = new Uint8Array(1024);
  private payer = new Int32Array(1024);
  private payee = new Int32Array(1024);
  private amount = new Float64Array(1024);
  /** Primera pata de cada registro; la del registro n es `legs`. */
  private legStart = new Int32Array(1025);
  private contract = new Int32Array(4096);
  private delta = new Float64Array(4096);

  /** Cantidad de registros. */
  get length(): number {
    return this.n;
  }

  /** Cantidad de patas (contrato y variación) de todos los registros. */
  get legCount(): number {
    return this.legs;
  }

  /** Vacía el registro (conserva la capacidad). */
  clear(): void {
    this.n = 0;
    this.legs = 0;
  }

  push(category: FlowCategory, payer: AgentId, payee: AgentId, amount: Micro, contracts: readonly ContractId[], deltas: readonly Micro[]): void {
    const c = FLOW_CATEGORY_INDEX.get(category);
    if (c === undefined) throw new Error(`registro de flujos: categoría desconocida ${String(category)}`);
    if (contracts.length !== deltas.length) throw new Error('registro de flujos: contratos y variaciones de distinto largo');
    if (this.n === this.category.length) this.growRecords();
    while (this.legs + contracts.length > this.contract.length) this.growLegs();
    const r = this.n;
    this.category[r] = c;
    this.payer[r] = int32(payer, 'pagador');
    this.payee[r] = int32(payee, 'cobrador');
    this.amount[r] = amount;
    this.legStart[r] = this.legs;
    for (let k = 0; k < contracts.length; k++) {
      this.contract[this.legs] = int32(contracts[k]!, 'contrato');
      this.delta[this.legs] = deltas[k]!;
      this.legs += 1;
    }
    this.n = r + 1;
    this.legStart[this.n] = this.legs;
  }

  /** El registro i como objeto (nuevo en cada llamada). */
  record(i: number): FlowRecord {
    if (!Number.isInteger(i) || i < 0 || i >= this.n) throw new Error(`registro de flujos: no hay registro ${i}`);
    const a = this.legStart[i]!;
    const b = this.legStart[i + 1]!;
    return {
      category: FLOW_CATEGORY_LIST[this.category[i]!]!,
      payer: this.payer[i]!,
      payee: this.payee[i]!,
      amount: this.amount[i]!,
      contracts: Array.from(this.contract.subarray(a, b)),
      deltas: Array.from(this.delta.subarray(a, b)),
    };
  }

  /** Registros [start, end) como objetos (como `Array.prototype.slice`, sin índices negativos). */
  slice(start = 0, end = this.n): FlowRecord[] {
    const out: FlowRecord[] = [];
    for (let i = Math.max(0, start); i < Math.min(end, this.n); i++) out.push(this.record(i));
    return out;
  }

  toArray(): FlowRecord[] {
    return this.slice();
  }

  toJSON(): FlowRecord[] {
    return this.toArray();
  }

  *[Symbol.iterator](): IterableIterator<FlowRecord> {
    for (let i = 0; i < this.n; i++) yield this.record(i);
  }

  /** El texto del hash (ver el encabezado), sin crear los objetos. */
  writeHashText(put: (s: string) => void): void {
    put('[');
    for (let i = 0; i < this.n; i++) {
      const a = this.legStart[i]!;
      const b = this.legStart[i + 1]!;
      put('{"amount":');
      put(hashNumber(this.amount[i]!));
      put(',"category":');
      put(FLOW_CATEGORY_TEXT[this.category[i]!]!);
      put(',"contracts":[');
      for (let k = a; k < b; k++) {
        put(hashNumber(this.contract[k]!));
        put(',');
      }
      put('],"deltas":[');
      for (let k = a; k < b; k++) {
        put(hashNumber(this.delta[k]!));
        put(',');
      }
      put('],"payee":');
      put(hashNumber(this.payee[i]!));
      put(',"payer":');
      put(hashNumber(this.payer[i]!));
      put(',},');
    }
    put(']');
  }

  private growRecords(): void {
    const cap = this.category.length * 2;
    const grow = <T extends Uint8Array | Int32Array | Float64Array>(old: T, make: (n: number) => T, size: number): T => {
      const next = make(size);
      next.set(old);
      return next;
    };
    this.category = grow(this.category, (k) => new Uint8Array(k), cap);
    this.payer = grow(this.payer, (k) => new Int32Array(k), cap);
    this.payee = grow(this.payee, (k) => new Int32Array(k), cap);
    this.amount = grow(this.amount, (k) => new Float64Array(k), cap);
    this.legStart = grow(this.legStart, (k) => new Int32Array(k), cap + 1);
  }

  private growLegs(): void {
    const cap = this.contract.length * 2;
    const contract = new Int32Array(cap);
    contract.set(this.contract);
    const delta = new Float64Array(cap);
    delta.set(this.delta);
    this.contract = contract;
    this.delta = delta;
  }

  /** Capacidad reservada (registros, patas) y bytes de las columnas (para medir la memoria). */
  capacity(): { records: number; legs: number; bytes: number } {
    const cols = [this.category, this.payer, this.payee, this.amount, this.legStart, this.contract, this.delta];
    return { records: this.category.length, legs: this.contract.length, bytes: cols.reduce((x, c) => x + c.byteLength, 0) };
  }
}

/** ¿Tiene `v` un texto de hash propio (un `FlowLog`)? Lo usan los recorridos de hash (por método: sirve entre copias del módulo). */
export function hasHashText(v: unknown): v is { writeHashText: (put: (s: string) => void) => void } {
  return typeof v === 'object' && v !== null && typeof (v as { writeHashText?: unknown }).writeHashText === 'function';
}

export interface LedgerStats {
  /** Veces que una operación llevó las reservas de un banco de ≥ 0 a < 0 (decisión de Nico, 2026-11-13). */
  negativeReservesBank: number;
  /** Lo mismo para la cuenta del gobierno en el BC (en JMAB queda negativa por diseño con déficit). */
  negativeReservesGovernment: number;
  /**
   * Préstamos y adelantos que la limpieza cerró con saldo (JMAB los borra sin registrar). En la corrida
   * base no debería pasar: los préstamos iniciales cierran en cero (verificado en P2, inicializacion.md).
   */
  writtenOffAtExpiry: number;
  /**
   * Veces que una operación (o un lote de pagos, por su variación neta) llevó el depósito de un hogar de ≥ 0 a < 0
   * (depósito de hogar negativo portado, aprobado por Nico el 2026-11-25; reglas-caiani.md, sec. 19). Se crea la primera
   * vez que pasa: ausente si no pasó (el estado de una corrida sin casos no cambia, ni su hash).
   */
  negativeHouseholdDeposits?: number;
}

/**
 * El depósito de un hogar puede quedar negativo (aprobado por Nico el 2026-11-25; reglas-caiani.md, sec. 19): JMAB resta el
 * aporte de los dueños de una quiebra sin chequear el saldo (`FirmBankruptcyFireSales` 155–176, eventos 20 y 21) y lo deja
 * en 0 con el impuesto negativo del evento 24 (`Households.payTaxes` 309–331). El control de que ninguno pasa del evento
 * 24 está en `taxesEvent` (events.ts).
 */
export function householdDepositMayBeNegative(ledger: Ledger, c: Contract): boolean {
  return c.kind === 'deposit' && agentOf(ledger, c.holder).sector === 'household';
}

/** Cuenta en `stats` un depósito de hogar que pasa de ≥ 0 a < 0 (ver `LedgerStats.negativeHouseholdDeposits`). */
function noteHouseholdDeposit(ledger: Ledger, c: Contract, before: Micro): void {
  if (before >= 0 && c.amount < 0 && householdDepositMayBeNegative(ledger, c)) {
    ledger.stats.negativeHouseholdDeposits = (ledger.stats.negativeHouseholdDeposits ?? 0) + 1;
  }
}

export interface Ledger {
  nextContractId: ContractId;
  /** Contratos abiertos por id. Las claves son enteras: el recorrido es en orden creciente. */
  contracts: Record<number, Contract>;
  agents: AgentAccounts[];
  /** Registro de flujos desde el último `beginPeriod` (flows.ts). */
  flowLog: FlowLog;
  /**
   * Variación acumulada de saldos desde el último `beginPeriod`, por tipo, sector del tenedor y
   * sector del emisor: índice (kind · 6 + sector tenedor) · 6 + sector emisor.
   */
  movements: Micro[];
  stats: LedgerStats;
}

/**
 * Celdas de movimientos del base (`Ledger.movements` arranca con estas; `beginPeriod` también). Las de los tipos de
 * extensión se agregan la primera vez que un flujo las toca (`commitMerged`), hasta `ALL_MOVEMENT_CELLS`.
 */
export const MOVEMENT_CELLS = BASE_KIND_COUNT * SECTORS.length * SECTORS.length;
export const ALL_MOVEMENT_CELLS = CONTRACT_KINDS.length * SECTORS.length * SECTORS.length;

export function movementIndex(kind: ContractKind, holder: Sector, issuer: Sector): number {
  return (KIND_INDEX[kind] * SECTORS.length + SECTOR_INDEX[holder]) * SECTORS.length + SECTOR_INDEX[issuer];
}

export function createLedger(): Ledger {
  return {
    nextContractId: 0,
    contracts: {},
    agents: [],
    flowLog: new FlowLog(),
    movements: new Array<number>(MOVEMENT_CELLS).fill(0),
    stats: { negativeReservesBank: 0, negativeReservesGovernment: 0, writtenOffAtExpiry: 0 },
  };
}

export function addAgent(ledger: Ledger, sector: Sector): AgentId {
  const id = ledger.agents.length;
  ledger.agents.push({
    id,
    sector,
    assets: CONTRACT_KINDS.slice(0, BASE_KIND_COUNT).map(() => []),
    liabilities: CONTRACT_KINDS.slice(0, BASE_KIND_COUNT).map(() => []),
  });
  return id;
}

export function agentOf(ledger: Ledger, id: AgentId): AgentAccounts {
  const a = ledger.agents[id];
  if (!a) throw new Error(`ledger: no existe el agente ${id}`);
  return a;
}

export function contractOf(ledger: Ledger, id: ContractId): Contract {
  const c = ledger.contracts[id];
  if (!c) throw new Error(`ledger: no existe el contrato ${id} (¿ya se cerró?)`);
  return c;
}

/** Ids de los activos (`side = 'assets'`) o pasivos de un agente de un tipo, en orden de JMAB. */
export function contractIds(
  ledger: Ledger,
  agent: AgentId,
  side: 'assets' | 'liabilities',
  kind: ContractKind,
): readonly ContractId[] {
  return agentOf(ledger, agent)[side][KIND_INDEX[kind]] ?? NO_CONTRACTS;
}

const NO_CONTRACTS: readonly ContractId[] = Object.freeze([]);

/** La lista de un tipo de un agente, creándola si es de un tipo de extensión que el agente todavía no usó. */
function listOf(lists: ContractId[][], kind: ContractKind): ContractId[] {
  const k = KIND_INDEX[kind];
  while (lists.length <= k) lists.push([]);
  return lists[k] as ContractId[];
}

/** Primer contrato de un tipo (como `getItemStockMatrix(true, id)` de JMAB), o undefined. */
export function firstAsset(ledger: Ledger, agent: AgentId, kind: ContractKind): Contract | undefined {
  const id = contractIds(ledger, agent, 'assets', kind)[0];
  return id === undefined ? undefined : contractOf(ledger, id);
}

/**
 * Activos financieros − pasivos financieros (los bienes reales no están en el ledger), **por las listas** del
 * agente: lo que ve JMAB (`getNumericBalanceSheet`). Un contrato fuera de la lista de su emisor (`delisted`) no
 * cuenta como pasivo del emisor; para las invariantes, `netFinancialWorths`.
 */
export function netFinancialWorth(ledger: Ledger, agent: AgentId): Micro {
  const a = agentOf(ledger, agent);
  let nw = 0;
  for (const list of a.assets) for (const id of list) nw += contractOf(ledger, id).amount;
  for (const list of a.liabilities) for (const id of list) nw -= contractOf(ledger, id).amount;
  assertMicro(nw, 'patrimonio financiero');
  return nw;
}

// ---------------------------------------------------------------------------------------------
// Aplicación atómica de patas
// ---------------------------------------------------------------------------------------------

type Leg = [ContractId, Micro];

function mergeLegs(legs: readonly Leg[]): Leg[] {
  const out: Leg[] = [];
  for (const [id, d] of legs) {
    const prev = out.find((l) => l[0] === id);
    if (prev) prev[1] += d;
    else out.push([id, d]);
  }
  return out;
}

/** Verifica que las patas (ya fusionadas) dejen saldos enteros y con el signo permitido. No modifica nada. */
function checkLegs(ledger: Ledger, merged: readonly Leg[], category: FlowCategory | string): void {
  for (const [id, d] of merged) {
    const c = contractOf(ledger, id);
    const after = c.amount + d;
    assertMicro(after, `saldo del contrato ${id}`);
    if (after < 0 && c.kind !== 'reserves' && !householdDepositMayBeNegative(ledger, c)) {
      throw new Error(
        `ledger: el ${c.kind} ${id} (tenedor ${c.holder}, emisor ${c.issuer}) quedaría en ${after} µ ` +
          `con "${category}"; solo las reservas y los depósitos de hogares pueden quedar negativos (ledger-contratos.md, sec. 2.4)`,
      );
    }
  }
}

/** Valida todas las patas y recién después las aplica; registra el flujo. */
function applyLegs(
  ledger: Ledger,
  legs: readonly Leg[],
  category: FlowCategory,
  payer: AgentId,
  payee: AgentId,
  amount: Micro,
): void {
  const merged = mergeLegs(legs);
  checkLegs(ledger, merged, category);
  const before = merged.map(([id]) => contractOf(ledger, id).amount);
  commitLegs(ledger, merged, category, payer, payee, amount);
  merged.forEach(([id], k) => noteHouseholdDeposit(ledger, contractOf(ledger, id), before[k]!));
}

/** Aplica patas ya validadas y registra el flujo. */
function commitLegs(
  ledger: Ledger,
  merged: readonly Leg[],
  category: FlowCategory,
  payer: AgentId,
  payee: AgentId,
  amount: Micro,
): void {
  commitMerged(ledger, merged.map((l) => l[0]), merged.map((l) => l[1]), category, payer, payee, amount);
}

/**
 * Aplica patas ya fusionadas y validadas (contratos y variaciones en arreglos paralelos) y registra el flujo con esos
 * mismos arreglos. Única implementación (la usan `commitLegs` y `applyPaymentArrays`; O3 de P5).
 */
function commitMerged(
  ledger: Ledger,
  contracts: ContractId[],
  deltas: Micro[],
  category: FlowCategory,
  payer: AgentId,
  payee: AgentId,
  amount: Micro,
): void {
  for (let k = 0; k < contracts.length; k++) {
    const id = contracts[k]!;
    const d = deltas[k]!;
    if (d === 0) continue;
    const c = contractOf(ledger, id);
    const before = c.amount;
    c.amount = before + d;
    if (c.kind === 'reserves' && before >= 0 && c.amount < 0) {
      if (agentOf(ledger, c.holder).sector === 'government') ledger.stats.negativeReservesGovernment += 1;
      else ledger.stats.negativeReservesBank += 1;
    }
    const cell = movementIndex(c.kind, agentOf(ledger, c.holder).sector, agentOf(ledger, c.issuer).sector);
    if (cell >= ledger.movements.length) while (ledger.movements.length < ALL_MOVEMENT_CELLS) ledger.movements.push(0);
    ledger.movements[cell] = (ledger.movements[cell] as number) + d;
  }
  ledger.flowLog.push(category, payer, payee, amount, contracts, deltas);
}

// ---------------------------------------------------------------------------------------------
// Operaciones
// ---------------------------------------------------------------------------------------------

/**
 * Crea un contrato al final de las listas del tenedor y del emisor (orden de inserción de JMAB).
 * Con `amount` > 0 registra el flujo como un `credit` (el emisor le da al tenedor un derecho).
 */
export function open(
  ledger: Ledger,
  kind: ContractKind,
  holder: AgentId,
  issuer: AgentId,
  amount: Micro,
  terms: ContractTerms,
  category: FlowCategory,
): ContractId {
  assertNonNegativeMicro(amount, `monto de apertura de ${kind}`);
  const h = agentOf(ledger, holder);
  const i = agentOf(ledger, issuer);
  const allowed = ALLOWED[kind];
  if (!allowed.holders.includes(h.sector) || !allowed.issuers.includes(i.sector)) {
    throw new Error(`ledger: un ${kind} no puede tener tenedor ${h.sector} y emisor ${i.sector}`);
  }
  if (kind === 'loan' || kind === 'advance') {
    if (!terms.length || terms.length <= 0 || !terms.amortization) {
      throw new Error(`ledger: un ${kind} necesita length > 0 y amortization`);
    }
  }
  if (kind === 'bond' && (terms.quantity === undefined || terms.price === undefined || terms.maturity === undefined)) {
    throw new Error('ledger: un bono necesita quantity, price y maturity');
  }
  const id = ledger.nextContractId;
  ledger.nextContractId = id + 1;
  const c: Contract = { id, kind, holder, issuer, amount: 0, age: terms.age ?? 0, rate: terms.rate ?? 0 };
  if (kind === 'loan' || kind === 'advance') {
    c.length = terms.length;
    c.amortization = terms.amortization;
    c.initialAmount = terms.initialAmount ?? amount;
    assertNonNegativeMicro(c.initialAmount, 'initialAmount');
  }
  if (kind === 'bond') {
    c.quantity = terms.quantity;
    c.price = terms.price;
    c.maturity = terms.maturity;
  }
  ledger.contracts[id] = c;
  listOf(h.assets, kind).push(id);
  listOf(i.liabilities, kind).push(id);
  if (amount > 0) applyLegs(ledger, [[id, amount]], category, issuer, holder, amount);
  return id;
}

/**
 * Sube el saldo de un contrato: el emisor le paga al tenedor sin movimiento de dinero (interés
 * capitalizado de los depósitos, `Bank.payDepositInterests`) o se amplían los dos balances (crédito
 * acreditado en un depósito, compra de bonos por el BC).
 */
export function credit(ledger: Ledger, contract: ContractId, amount: Micro, category: FlowCategory): void {
  assertNonNegativeMicro(amount, 'monto de credit');
  if (amount === 0) return;
  const c = contractOf(ledger, contract);
  applyLegs(ledger, [[contract, amount]], category, c.issuer, c.holder, amount);
}

/**
 * Baja el saldo de un contrato sin contrapartida en otro: el tenedor le paga al emisor con un pasivo
 * del propio emisor (amortización de un préstamo, interés de un adelanto pagado con reservas), o
 * pierde ese monto (`writeOff`: quiebras, quitas).
 */
export function debit(ledger: Ledger, contract: ContractId, amount: Micro, category: FlowCategory): void {
  assertNonNegativeMicro(amount, 'monto de debit');
  if (amount === 0) return;
  const c = contractOf(ledger, contract);
  applyLegs(ledger, [[contract, -amount]], category, c.holder, c.issuer, amount);
}

/** Quita: pérdida del tenedor, ganancia del emisor. */
export function writeDown(ledger: Ledger, contract: ContractId, amount: Micro): void {
  debit(ledger, contract, amount, 'writeOff');
}

function balancingAccount(ledger: Ledger, bank: AgentId, kind: 'cash' | 'reserves'): ContractId {
  const id = contractIds(ledger, bank, 'assets', kind)[0];
  if (id === undefined) throw new Error(`ledger: el banco ${bank} no tiene cuenta de ${kind} para liquidar`);
  return id;
}

/**
 * Patas de liquidación para pasar valor de un pasivo del agente `from` (emisor de la cuenta que paga)
 * al agente `to` (emisor de la cuenta que cobra, o el cobrador directo en `payTo`).
 * - Mismo agente: nada (se extingue o se crea un pasivo del mismo emisor).
 * - Un banco que entrega: baja su cuenta de liquidación. Un banco que recibe: sube la suya.
 * - El BC no tiene cuenta de liquidación: sus pasivos (reservas, efectivo) ya cambiaron en las patas.
 * La cuenta de liquidación es el efectivo del banco si el pago involucra efectivo
 * (`AbstractBank.getCounterpartItem`), y las reservas en los demás casos (`AbstractBank.transfer`,
 * `CentralBank.transfer`).
 */
function settlementLegs(ledger: Ledger, from: AgentId, to: AgentId, via: 'cash' | 'reserves', amount: Micro): Leg[] {
  const legs: Leg[] = [];
  emitSettlement(ledger, from, to, via, amount, (id, d) => legs.push([id, d]));
  return legs;
}

/**
 * Las patas de `settlementLegs`, en el mismo orden y con los mismos valores (`sign * amount`), entregadas de a una
 * (O2 de P5, aprobada por Nico el 2026-11-19: sin crear arreglos por pago). Es la única implementación.
 */
function emitSettlement(ledger: Ledger, from: AgentId, to: AgentId, via: 'cash' | 'reserves', amount: number, leg: (id: ContractId, d: number) => void): void {
  if (from === to || amount === 0) return;
  emitSettlementSide(ledger, from, -1, via, amount, leg);
  emitSettlementSide(ledger, to, 1, via, amount, leg);
}

function emitSettlementSide(ledger: Ledger, agent: AgentId, sign: -1 | 1, via: 'cash' | 'reserves', amount: number, leg: (id: ContractId, d: number) => void): void {
  const sector = agentOf(ledger, agent).sector;
  if (sector === 'bank') leg(balancingAccount(ledger, agent, via), sign * amount);
  else if (sector !== 'centralBank') {
    throw new Error(`ledger: solo bancos y el BC liquidan pagos; llegó ${sector} (${agent})`);
  }
}

function assertMoney(c: Contract, role: string): void {
  if (!MONEY_KINDS.includes(c.kind)) throw new Error(`ledger: ${role} tiene que ser efectivo, depósito o reservas, es ${c.kind}`);
}

/**
 * Pago de cuenta a cuenta: baja `from`, sube `to` y, si los emisores difieren, liquida entre ellos.
 * Cubre los casos de JMAB:
 * - mismo banco: solo los dos saldos;
 * - bancos distintos: reservas del banco pagador → reservas del banco cobrador (`AbstractBank.transfer`);
 * - desde la cuenta del gobierno en el BC: suben el depósito y las reservas del banco del cobrador
 *   (`CentralBank.transfer`);
 * - hacia la cuenta del gobierno (impuestos): bajan el depósito y las reservas del banco del pagador
 *   (`Households.payTaxes`);
 * - efectivo ↔ depósito: el efectivo del banco cambia en espejo.
 */
export function pay(ledger: Ledger, from: ContractId, to: ContractId, amount: Micro, category: FlowCategory): void {
  assertNonNegativeMicro(amount, 'monto del pago');
  if (amount === 0) return;
  const f = contractOf(ledger, from);
  const t = contractOf(ledger, to);
  applyLegs(ledger, paymentLegs(ledger, from, to, amount), category, f.holder, t.holder, amount);
}

/**
 * Patas de un pago de cuenta a cuenta (las de `pay`): [contrato, variación]. Con un monto en `double` sirve
 * para llevar los pagos pendientes de un evento (payments.ts) sin tocar el ledger.
 */
export function paymentLegs(ledger: Ledger, from: ContractId, to: ContractId, amount: number): [ContractId, number][] {
  const legs: [ContractId, number][] = [];
  emitAccountLegs(ledger, from, to, amount, (id, d) => legs.push([id, d]));
  return legs;
}

/** Las patas de `paymentLegs`, de a una y en el mismo orden (única implementación; O2 de P5). */
function emitAccountLegs(ledger: Ledger, from: ContractId, to: ContractId, amount: number, leg: (id: ContractId, d: number) => void): void {
  const f = contractOf(ledger, from);
  const t = contractOf(ledger, to);
  assertMoney(f, 'la cuenta que paga');
  assertMoney(t, 'la cuenta que cobra');
  const via = f.kind === 'cash' || t.kind === 'cash' ? 'cash' : 'reserves';
  leg(from, -amount);
  leg(to, amount);
  emitSettlement(ledger, f.issuer, t.issuer, via, amount, leg);
}

/**
 * Tipo de un pago de un lote (payments.ts):
 * - `account`: de cuenta a cuenta (`pay`); `to` es la cuenta que cobra.
 * - `interest`: interés de un préstamo, desde la cuenta `from` al prestamista (`payTo`); `to` es el préstamo
 *   (no cambia su saldo).
 * - `repay`: capital de un préstamo desde una cuenta del deudor: `payTo` al prestamista y baja el préstamo
 *   (`serviceLoan`, categoría `loans`); `to` es el préstamo.
 * - `interest` y `repay` sirven también para un **bono** (evento 22: el gobierno paga el interés y rescata el bono
 *   desde su cuenta en el BC; categorías `bondInterest` y `bonds`); `to` es el bono.
 * - `bailout`: aporte de los dueños en la quiebra de una empresa de consumo (`FirmBankruptcyFireSales`): el
 *   hogar paga desde su depósito y el préstamo de la empresa baja. Dos registros: una transferencia corriente
 *   hogar → empresa (`ownersBailout`) y la cancelación del préstamo (`loans`). `to` es el préstamo.
 * - `bailoutExcess`: la parte del aporte que supera el saldo del préstamo (sobrepago; en JMAB el préstamo queda
 *   negativo hasta el `setValue(0)`; decisión de Nico, 2026-11-13): el hogar paga igual al prestamista. Dos
 *   registros: la transferencia hogar → empresa (`ownersBailout`) y una quita empresa → prestamista (`writeOff`,
 *   sin patas: la ganancia del banco). El préstamo no cambia. `to` es el préstamo.
 * - `bailoutRefund`: aporte de los dueños **negativo** (decisión de Nico, 2026-11-13): cuando la pérdida total
 *   de los bancos (`totalBanksLoss`, el denominador del aporte) cruza 0 por el sobrepago, JMAB calcula un aporte
 *   negativo y el hogar **cobra**: su depósito sube y el préstamo de la empresa sube lo mismo (reservas del
 *   prestamista al banco del hogar). Es el espejo de `bailout`: `from` es el **préstamo** y `to` el depósito del
 *   hogar. Dos registros: el prestamista le presta a la empresa (`loans`, el préstamo sube) y la empresa le
 *   transfiere al hogar (`ownersBailout`, del depósito del hogar, con la liquidación entre bancos).
 */
export type PaymentKind = 'account' | 'interest' | 'repay' | 'bailout' | 'bailoutExcess' | 'bailoutRefund';

export interface IntegerPayment {
  from: ContractId;
  to: ContractId;
  amount: Micro;
  category: FlowCategory;
  /** Por defecto, `account`. */
  kind?: PaymentKind;
}

/** Un registro de flujo de un pago de lote, con sus patas. */
export interface PaymentRecord {
  legs: [ContractId, number][];
  category: FlowCategory;
  payer: AgentId;
  payee: AgentId;
}

/**
 * Registros (patas incluidas) de un pago de un lote, con el monto dado (`double` para llevar los pendientes,
 * entero al registrar). Ver `PaymentKind`.
 */
export function paymentRecords(
  ledger: Ledger,
  kind: PaymentKind,
  from: ContractId,
  to: ContractId,
  amount: number,
  category: FlowCategory,
): PaymentRecord[] {
  const out: PaymentRecord[] = [];
  const buf = new PaymentLegBuffer();
  emitPaymentRecords(ledger, kind, from, to, amount, category, buf);
  for (let r = 0; r < buf.records; r++) {
    const legs: [ContractId, number][] = [];
    for (let k = buf.recStart[r]!; k < buf.recEnd(r); k++) legs.push([buf.ids[k]!, buf.deltas[k]!]);
    out.push({ legs, category: buf.recCategory[r]!, payer: buf.recPayer[r]!, payee: buf.recPayee[r]! });
  }
  return out;
}

/**
 * Registros y patas de un pago de lote, en un búfer reutilizable (O2 de P5, aprobada por Nico el 2026-11-19): lo que
 * devuelve `paymentRecords`, sin crear objetos por pago. `reset` lo vacía; `records` registros, el r con sus patas en
 * `ids`/`deltas` desde `recStart[r]` hasta `recEnd(r)`.
 */
export class PaymentLegBuffer {
  records = 0;
  legs = 0;
  readonly ids: number[] = [];
  readonly deltas: number[] = [];
  readonly recStart: number[] = [];
  readonly recCategory: FlowCategory[] = [];
  readonly recPayer: number[] = [];
  readonly recPayee: number[] = [];

  reset(): void {
    this.records = 0;
    this.legs = 0;
  }

  recEnd(r: number): number {
    return r + 1 < this.records ? this.recStart[r + 1]! : this.legs;
  }

  record(category: FlowCategory, payer: AgentId, payee: AgentId): void {
    const r = this.records++;
    this.recStart[r] = this.legs;
    this.recCategory[r] = category;
    this.recPayer[r] = payer;
    this.recPayee[r] = payee;
  }

  readonly leg = (id: ContractId, d: number): void => {
    const k = this.legs++;
    this.ids[k] = id;
    this.deltas[k] = d;
  };
}

/**
 * Única implementación de los registros de un pago de lote (ver `PaymentKind`): los mismos registros, en el mismo
 * orden, con las mismas patas y los mismos valores que antes devolvía `paymentRecords` (O2 de P5). Las patas de cada
 * registro se calculan enteras antes de anotarlo (los errores salen en el mismo orden que antes y el búfer no queda a
 * medio escribir con un registro anotado y sus patas sin calcular).
 */
export function emitPaymentRecords(
  ledger: Ledger,
  kind: PaymentKind,
  from: ContractId,
  to: ContractId,
  amount: number,
  category: FlowCategory,
  out: PaymentLegBuffer,
): void {
  const f = contractOf(ledger, from);
  if (kind === 'account') {
    const start = out.legs;
    emitAccountLegs(ledger, from, to, amount, out.leg);
    const payee = contractOf(ledger, to).holder;
    recordAt(out, start, category, f.holder, payee);
    return;
  }
  if (kind === 'bailoutRefund') {
    if (f.kind !== 'loan') throw new Error(`pago bailoutRefund: el contrato ${from} es ${f.kind}, no un préstamo`);
    const d = contractOf(ledger, to);
    assertMoney(d, 'la cuenta que cobra');
    out.record('loans', f.holder, f.issuer);
    out.leg(from, amount);
    const start = out.legs;
    out.leg(to, amount);
    emitSettlement(ledger, f.holder, d.issuer, 'reserves', amount, out.leg);
    recordAt(out, start, category, f.issuer, d.holder);
    return;
  }
  assertMoney(f, 'la cuenta que paga');
  const loan = contractOf(ledger, to);
  if (loan.kind !== 'loan' && loan.kind !== 'advance' && !(loan.kind === 'bond' && (kind === 'interest' || kind === 'repay'))) {
    throw new Error(`pago ${kind}: el contrato ${to} es ${loan.kind}, no un préstamo`);
  }
  const via = f.kind === 'cash' ? 'cash' : 'reserves';
  const start = out.legs;
  out.leg(from, -amount);
  emitSettlement(ledger, f.issuer, loan.holder, via, amount, out.leg);
  if (kind === 'interest') {
    recordAt(out, start, category, f.holder, loan.holder);
    return;
  }
  if (kind === 'repay') {
    if (f.holder !== loan.issuer) {
      out.legs = start;
      throw new Error(`pago repay: la cuenta ${from} no es del deudor ${loan.issuer}`);
    }
    recordAt(out, start, category, f.holder, loan.holder);
    out.record(category, loan.holder, loan.issuer);
    out.leg(to, -amount);
    return;
  }
  if (kind === 'bailoutExcess') {
    recordAt(out, start, category, f.holder, loan.issuer);
    out.record('writeOff', loan.issuer, loan.holder);
    return;
  }
  recordAt(out, start, category, f.holder, loan.issuer);
  out.record('loans', loan.issuer, loan.holder);
  out.leg(to, -amount);
}

/** Anota un registro cuyas patas ya están en el búfer desde `start`. */
function recordAt(out: PaymentLegBuffer, start: number, category: FlowCategory, payer: AgentId, payee: AgentId): void {
  const r = out.records++;
  out.recStart[r] = start;
  out.recCategory[r] = category;
  out.recPayer[r] = payer;
  out.recPayee[r] = payee;
}

/**
 * Aplica un lote de pagos (los de `paymentRecords`), en el orden dado, de forma **atómica**: valida
 * primero los saldos finales de todas las cuentas que toca el lote y, si alguno quedaría con un signo
 * prohibido, tira un error sin modificar nada. Los saldos intermedios no se validan: el lote es el cierre de
 * un evento (redondeo controlado, payments.ts), y el orden de los montos redondeados no tiene por qué
 * respetar el de los `double` (una cuenta que cobra y paga puede pasar por −1 µ en el medio).
 * Cada pago queda en el registro de flujos con su categoría, como con `pay`.
 */
export function applyPayments(ledger: Ledger, payments: readonly IntegerPayment[]): void {
  applyPaymentArrays(ledger, {
    from: payments.map((p) => p.from),
    to: payments.map((p) => p.to),
    amount: payments.map((p) => p.amount),
    category: payments.map((p) => p.category),
    kind: payments.map((p) => p.kind ?? 'account'),
  });
}

/** Un lote de pagos enteros en arreglos paralelos (los de `applyPayments`, sin un objeto por pago). */
export interface IntegerPaymentArrays {
  from: readonly ContractId[];
  to: readonly ContractId[];
  amount: readonly Micro[];
  category: readonly FlowCategory[];
  kind: readonly PaymentKind[];
}

/**
 * `applyPayments` sobre arreglos paralelos (O3 de P5, aprobada por Nico el 2026-11-19; es su única implementación).
 * Primera pasada: valida cada monto y suma, por contrato y en orden de primera aparición, las patas de todos los
 * registros (`emitPaymentRecords`; sumas de enteros, exactas); después valida los saldos finales (`checkLegs`) sin tocar
 * nada. Segunda pasada: vuelve a emitir los registros de cada pago (solo dependen de tipos, emisores, tenedores, sectores
 * y cuentas de liquidación, que el registro no cambia), fusiona sus patas como `mergeLegs` (primera aparición, suma) y
 * los registra en orden, con el mismo registro de flujos que antes.
 */
export function applyPaymentArrays(ledger: Ledger, p: IntegerPaymentArrays): void {
  const n = p.amount.length;
  const buf = new PaymentLegBuffer();
  const netIndex = new Map<ContractId, number>();
  const netIds: ContractId[] = [];
  const netVals: number[] = [];
  for (let i = 0; i < n; i++) {
    const amount = p.amount[i]!;
    assertNonNegativeMicro(amount, 'monto del pago');
    if (amount === 0) continue;
    buf.reset();
    emitPaymentRecords(ledger, p.kind[i]!, p.from[i]!, p.to[i]!, amount, p.category[i]!, buf);
    for (let k = 0; k < buf.legs; k++) {
      const id = buf.ids[k]!;
      const j = netIndex.get(id);
      if (j === undefined) {
        netIndex.set(id, netIds.length);
        netIds.push(id);
        netVals.push(0 + buf.deltas[k]!);
      } else netVals[j] = netVals[j]! + buf.deltas[k]!;
    }
  }
  checkLegs(ledger, netIds.map((id, j) => [id, netVals[j]!] as Leg), 'lote de pagos');
  // Depósitos de hogares que el lote deja negativos, por su variación neta (los saldos intermedios del registro no cuentan:
  // una cuenta que cobra y paga puede pasar por −1 µ en el medio; reglas-caiani.md, sec. 1).
  const before = netIds.map((id) => contractOf(ledger, id).amount);
  // Opción (b) de P6, punto 1 (aprobada por Nico el 2026-12-04): las patas de cada registro se fusionan en un búfer de
  // trabajo que se reutiliza (`workIds`, `workDeltas`, con `m` patas: la misma búsqueda de la primera aparición y las mismas
  // sumas, en el mismo orden, que con `indexOf` y `push`) y se copian a un par de arreglos de largo exacto `m`, uno por
  // largo, que también se reutiliza: `commitMerged` recibe arreglos con el mismo largo y los mismos valores que antes, y no
  // los guarda (`FlowLog.push` copia los valores). Antes eran dos arreglos nuevos por registro (~31% de lo asignado).
  const workIds: ContractId[] = [];
  const workDeltas: Micro[] = [];
  const byLength: [ContractId[], Micro[]][] = [];
  for (let i = 0; i < n; i++) {
    const amount = p.amount[i]!;
    if (amount === 0) continue;
    buf.reset();
    emitPaymentRecords(ledger, p.kind[i]!, p.from[i]!, p.to[i]!, amount, p.category[i]!, buf);
    for (let r = 0; r < buf.records; r++) {
      let m = 0;
      for (let k = buf.recStart[r]!; k < buf.recEnd(r); k++) {
        const id = buf.ids[k]!;
        let j = 0;
        while (j < m && workIds[j] !== id) j++;
        if (j < m) workDeltas[j] = workDeltas[j]! + buf.deltas[k]!;
        else {
          workIds[m] = id;
          workDeltas[m] = buf.deltas[k]!;
          m++;
        }
      }
      const pair = (byLength[m] ??= [new Array<ContractId>(m).fill(0), new Array<Micro>(m).fill(0)]);
      const [contracts, deltas] = pair;
      for (let j = 0; j < m; j++) {
        contracts[j] = workIds[j]!;
        deltas[j] = workDeltas[j]!;
      }
      commitMerged(ledger, contracts, deltas, buf.recCategory[r]!, buf.recPayer[r]!, buf.recPayee[r]!, amount);
    }
  }
  netIds.forEach((id, j) => noteHouseholdDeposit(ledger, contractOf(ledger, id), before[j]!));
}

/**
 * Pago a un banco o al BC desde una cuenta: baja `from` y el cobrador recibe el valor como
 * reducción de su pasivo (si emitió esa cuenta) o en sus reservas (si no). Es como la empresa paga
 * su préstamo a un banco que puede no ser el de su depósito (`CapitalFirm.payInterests`) y como el
 * banco paga sus adelantos con reservas (`Bank.payInterests`).
 */
export function payTo(ledger: Ledger, from: ContractId, payee: AgentId, amount: Micro, category: FlowCategory): void {
  assertNonNegativeMicro(amount, 'monto del pago');
  if (amount === 0) return;
  const f = contractOf(ledger, from);
  assertMoney(f, 'la cuenta que paga');
  const via = f.kind === 'cash' ? 'cash' : 'reserves';
  const legs: Leg[] = [[from, -amount], ...settlementLegs(ledger, f.issuer, payee, via, amount)];
  applyLegs(ledger, legs, category, f.holder, payee, amount);
}

// ---------------------------------------------------------------------------------------------
// Préstamos y adelantos
// ---------------------------------------------------------------------------------------------

export interface Installment {
  interest: Micro;
  principal: Micro;
}

/**
 * Cuotas de los préstamos (o adelantos) de un deudor en el tick (`computeDebtPayments` de JMAB), en el
 * orden de su lista de pasivos (el de `contractIds`). En JMAB, por préstamo con edad > 0:
 * interés = tasa × saldo; capital `FIXED_CAPITAL` = initialAmount / length; `ONLY_INTERESTS`, todo el
 * saldo cuando la edad llega a length. Con edad 0 (dado este tick), nada.
 *
 * En µ, con **redondeo con arrastre** sobre la lista (`CarryRounder`; decisión de Nico, 2026-11-13,
 * reemplaza al redondeo de cada cuota por separado): un acumulador para los intereses y otro para el
 * capital. Así el total del deudor (`debtBurden`, `debtInterests`) queda a ≤ 1 µ de la suma de JMAB.
 * - Capital `fixedCapital` antes de la última cuota: entra al acumulador A/L − c, con A = initialAmount,
 *   L = length, d = (A − saldo) − A·(a − 1)/L el desvío de lo pagado contra el cronograma de JMAB
 *   (a = edad) y c = trunc(d) = ±1 si 1 ≤ |d| < 2, si no 0. Sin la corrección, un préstamo que redondea
 *   siempre para el mismo lado (el primero de la lista, por ejemplo) se correría del cronograma hasta
 *   ~L/2 µ; con ella el desvío por redondeo queda siempre < 2 µ (cada cuota agrega < 1 µ y la corrección
 *   saca 1 cuando llega a 1). Un desvío ≥ 2 µ no es de redondeo (p. ej., una quita): no se corrige y el
 *   préstamo paga A/L, como en JMAB. Desde un estado de JMAB |d| < 1 µ y c = 0: el total queda a ≤ 1 µ
 *   de la suma de JMAB; en corridas largas, cada corrección mueve el total 1 µ.
 * - Última cuota (edad = L) con el saldo a < 2 µ de A/L (o sea, en el cronograma salvo redondeo): paga el
 *   saldo, así el préstamo cierra en cero (adaptación aprobada por Nico, 2026-11-13; en JMAB el redondeo
 *   de double deja residuos que `cleanSM` borra sin registrar). No pasa por el acumulador. Si el saldo
 *   está lejos de A/L (un préstamo fuera del cronograma), paga A/L como JMAB y `cleanup` condona el resto
 *   explícitamente. Los préstamos iniciales arrancan con saldo A − redondeo(A·j/L) (docs/inicializacion.md).
 * - `onlyInterest`: todo el saldo cuando la edad llega a length.
 * El capital nunca supera el saldo. La cuota de un préstamo depende de los anteriores de la lista: los
 * eventos 9 y 20 calculan `debtBurden` con esta misma función sobre la misma lista; el pago del evento 20 usa los
 * montos sin redondear (`rawInstallments`) con redondeo controlado (decisión de Nico, 2026-11-13).
 */
export function installments(ledger: Ledger, debtor: AgentId, kind: 'loan' | 'advance'): Installment[] {
  const interests = new CarryRounder();
  const principals = new CarryRounder();
  const ids = contractIds(ledger, debtor, 'liabilities', kind);
  return rawInstallments(ledger, debtor, kind).map((raw, k) => {
    const loan = contractOf(ledger, ids[k] as ContractId);
    if (loan.age <= 0) return { interest: 0, principal: 0 };
    const interest = interests.add(raw.interest);
    const principal = raw.exactPrincipal ? raw.principal : principals.add(raw.principal);
    return { interest, principal: Math.max(0, Math.min(principal, loan.amount)) };
  });
}

/** Cuota de un préstamo en µ como `double`, antes de redondear (la de JMAB, salvo las dos reglas de abajo). */
export interface RawInstallment {
  /** Tasa × saldo (µ, `double`). */
  interest: number;
  /** max(0, A/L − c), o el saldo entero en la última cuota y en `onlyInterest` (µ). */
  principal: number;
  /** El capital ya es un entero que no pasa por el redondeo (última cuota, `onlyInterest`). */
  exactPrincipal: boolean;
}

/**
 * Cuotas sin redondear de los préstamos (o adelantos) del deudor, en el orden de su lista: las mismas reglas
 * que `installments` (corrección del desvío c, última cuota que paga el saldo), con los montos en `double`.
 * `installments` las redondea con arrastre; el evento 20 las paga así, con redondeo controlado (`PaymentBatch`;
 * decisión de Nico, 2026-11-13). El capital en `double` no se recorta al saldo: el que paga lo hace después.
 */
export function rawInstallments(ledger: Ledger, debtor: AgentId, kind: 'loan' | 'advance'): RawInstallment[] {
  return contractIds(ledger, debtor, 'liabilities', kind).map((id) => {
    const loan = contractOf(ledger, id);
    if (loan.age <= 0) return { interest: 0, principal: 0, exactPrincipal: true };
    const L = loan.length as number;
    const A = loan.initialAmount as number;
    const interest = loan.rate * loan.amount;
    if (loan.amortization === 'onlyInterest') {
      return { interest, principal: loan.age === L ? loan.amount : 0, exactPrincipal: true };
    }
    if (loan.age === L && Math.abs(loan.amount - A / L) < 2) return { interest, principal: loan.amount, exactPrincipal: true };
    if (loan.age <= L) {
      const drift = A - loan.amount - (A * (loan.age - 1)) / L;
      const correction = Math.abs(drift) >= 1 && Math.abs(drift) < 2 ? Math.trunc(drift) : 0;
      // Con A/L < 1 µ, la corrección c = 1 daría un capital negativo (semilla 70 de V4, tick 71: A = 16 µ, L = 20,
      // A/L − c = −0,2 µ): se recorta a 0, como ya hacía `installments` (aprobado por Nico, 2026-11-19).
      return { interest, principal: Math.max(0, A / L - correction), exactPrincipal: false };
    }
    return { interest, principal: 0, exactPrincipal: true };
  });
}

/** Cuota de un préstamo del deudor (la de su posición en `installments`). */
export function installmentOf(ledger: Ledger, loan: ContractId): Installment {
  const l = contractOf(ledger, loan);
  if (l.kind !== 'loan' && l.kind !== 'advance') throw new Error(`installmentOf: ${l.kind} no es un préstamo`);
  const ids = contractIds(ledger, l.issuer, 'liabilities', l.kind);
  return installments(ledger, l.issuer, l.kind)[ids.indexOf(loan)] as Installment;
}

/**
 * Paga la cuota `due` de un préstamo (o adelanto) desde la cuenta `from`: interés y capital al
 * prestamista (con liquidación si el banco de la cuenta es otro) y baja el saldo del préstamo. La cuota
 * sale de `installments` (calculada sobre toda la lista del deudor antes de pagar, como JMAB).
 * El chequeo de liquidez es de la regla que llama (en Caiani, la empresa que no llega quiebra).
 * Si `from` no es una cuenta de reservas y no alcanza, tira error sin modificar nada.
 */
export function serviceLoan(ledger: Ledger, loan: ContractId, from: ContractId, due: Installment): Installment {
  const l = contractOf(ledger, loan);
  const f = contractOf(ledger, from);
  if (f.holder !== l.issuer) throw new Error(`serviceLoan: la cuenta ${from} no es del deudor ${l.issuer}`);
  if (due.principal > l.amount) throw new Error(`serviceLoan: capital ${due.principal} µ mayor que el saldo ${l.amount} µ`);
  if (f.kind !== 'reserves' && f.amount < due.interest + due.principal) {
    throw new Error(`serviceLoan: la cuenta ${from} tiene ${f.amount} µ y la cuota es ${due.interest + due.principal} µ`);
  }
  const isAdvance = l.kind === 'advance';
  payTo(ledger, from, l.holder, due.interest, isAdvance ? 'advanceInterest' : 'loanInterest');
  payTo(ledger, from, l.holder, due.principal, isAdvance ? 'advances' : 'loans');
  debit(ledger, loan, due.principal, isAdvance ? 'advances' : 'loans');
  return due;
}

// ---------------------------------------------------------------------------------------------
// Limpieza de fin de tick
// ---------------------------------------------------------------------------------------------

const AGING: readonly ContractKind[] = ['loan', 'bond', 'advance'];

/**
 * `SimpleAbstractAgent.cleanSM`: recorre los activos del agente por tipo, cada lista de atrás para
 * adelante; suma 1 a la edad de préstamos, bonos y adelantos, y cierra:
 * - préstamos y adelantos con saldo 0 o edad > length (`Loan.remove`);
 * - bonos con maturity < edad (`Bond.remove`).
 * **Un préstamo o adelanto que vence con saldo es un error explícito** (decisión de Nico, 2026-11-16; cambia la
 * decisión de P1, que lo condonaba con un `writeOff` y lo contaba en `writtenOffAtExpiry`: ledger-contratos.md, sec. 4).
 * JMAB lo borra sin registrar el flujo, pero en el base no pasa: la vigilancia de `cleanSM` (7 semillas × 400
 * trimestres, reglas-caiani.md, sec. 39) solo ve residuos de punto flotante (≤ 1,8·10⁻¹², que en el port son 0: la última
 * cuota paga el saldo). Se revisa si la Fase 2 trae default o reestructuración. Un bono que cierra con saldo también es
 * error (se rescata al vencer).
 */
export function cleanup(ledger: Ledger, agent: AgentId): void {
  const a = agentOf(ledger, agent);
  for (const kind of CONTRACT_KINDS) {
    if (!AGING.includes(kind)) continue;
    const list = a.assets[KIND_INDEX[kind]] as ContractId[];
    for (let k = list.length - 1; k >= 0; k--) {
      const id = list[k] as ContractId;
      const c = contractOf(ledger, id);
      c.age += 1;
      const remove =
        kind === 'bond' ? (c.maturity as number) < c.age : c.amount === 0 || c.age > (c.length as number);
      if (!remove) continue;
      if (c.amount !== 0) {
        if (kind === 'bond') throw new Error(`cleanup: el bono ${id} vence con saldo ${c.amount} µ sin rescatar`);
        throw new Error(
          `cleanup: el ${kind === 'advance' ? 'adelanto' : 'préstamo'} ${id} vence con saldo ${c.amount} µ (no pasa en el base: vigilancia de cleanSM, reglas-caiani.md, sec. 39)`,
        );
      }
      list.splice(k, 1);
      const liab = agentOf(ledger, c.issuer).liabilities[KIND_INDEX[kind]] as ContractId[];
      liab.splice(liab.indexOf(id), 1);
      delete ledger.contracts[id];
    }
  }
}

/**
 * Patrimonio financiero **económico** de todos los agentes (índice = id): el de las listas
 * (`netFinancialWorth`) más los contratos fuera de la lista de su emisor (`delisted`), que siguen siendo su pasivo.
 * Es el que usan las invariantes de flujos (flows.ts): con él, el ledger sigue siendo SFC aunque JMAB no lo sea.
 */
export function netFinancialWorths(ledger: Ledger): Micro[] {
  const nw = ledger.agents.map((a) => netFinancialWorth(ledger, a.id));
  for (const key in ledger.contracts) {
    const c = ledger.contracts[key] as Contract;
    if (c.delisted) nw[c.issuer] = (nw[c.issuer] as number) - c.amount;
  }
  return nw;
}

/**
 * El emisor saca el contrato de su lista de pasivos y el tenedor lo conserva (`removeItemStockMatrix` solo del lado
 * del banco, `FirmBankruptcyFireSales` 79). No mueve saldos ni registra flujos. Ver `Contract.delisted`.
 */
export function delistFromIssuer(ledger: Ledger, id: ContractId): void {
  const c = contractOf(ledger, id);
  if (c.delisted) return; // en JMAB, sacar de una lista algo que no está no hace nada
  const liabilities = agentOf(ledger, c.issuer).liabilities[KIND_INDEX[c.kind]] as ContractId[];
  liabilities.splice(liabilities.indexOf(id), 1);
  c.delisted = true;
}

/**
 * Cambia la tasa de un contrato (`setInterestRate` de JMAB; el mercado de depósitos la pone en la del banco elegido).
 * No mueve saldos ni registra flujos.
 */
export function setContractRate(ledger: Ledger, id: ContractId, rate: number): void {
  contractOf(ledger, id).rate = rate;
}

/**
 * Cierra un contrato con saldo 0: lo saca de las listas del tenedor y del emisor (el resto conserva el orden).
 * No registra flujos.
 */
export function closeContract(ledger: Ledger, id: ContractId): void {
  const c = contractOf(ledger, id);
  if (c.amount !== 0) throw new Error(`closeContract: el ${c.kind} ${id} tiene saldo ${c.amount} µ`);
  const k = KIND_INDEX[c.kind];
  const assets = agentOf(ledger, c.holder).assets[k] as ContractId[];
  assets.splice(assets.indexOf(id), 1);
  if (!c.delisted) {
    const liabilities = agentOf(ledger, c.issuer).liabilities[k] as ContractId[];
    liabilities.splice(liabilities.indexOf(id), 1);
  }
  delete ledger.contracts[id];
}

// ---------------------------------------------------------------------------------------------
// Invariante estructural
// ---------------------------------------------------------------------------------------------

/** Chequeo desde cero de la estructura (sec. 2.5). Devuelve la lista de problemas (vacía si está bien). */
export function checkLedger(ledger: Ledger): string[] {
  const errors: string[] = [];
  const seen = new Map<ContractId, number>();
  for (const a of ledger.agents) {
    for (const side of ['assets', 'liabilities'] as const) {
      a[side].forEach((list, k) => {
        for (const id of list) {
          const c = ledger.contracts[id];
          if (!c) {
            errors.push(`agente ${a.id}: ${side} lista el contrato ${id}, que no existe`);
            continue;
          }
          if (KIND_INDEX[c.kind] !== k) errors.push(`contrato ${id} en la lista de tipo equivocada`);
          if ((side === 'assets' ? c.holder : c.issuer) !== a.id) errors.push(`contrato ${id} en la lista de otro agente`);
          seen.set(id, (seen.get(id) ?? 0) + 1);
        }
      });
    }
  }
  for (const key in ledger.contracts) {
    const c = ledger.contracts[key] as Contract;
    if (c.id !== Number(key)) errors.push(`contrato ${key} con id ${c.id}`);
    if (c.id >= ledger.nextContractId) errors.push(`contrato ${c.id} ≥ nextContractId`);
    const times = c.delisted ? 1 : 2;
    if (seen.get(c.id) !== times) errors.push(`contrato ${c.id} aparece ${seen.get(c.id) ?? 0} veces en las listas (deberían ser ${times})`);
    if (c.delisted && !(agentOf(ledger, c.holder).assets[KIND_INDEX[c.kind]] as ContractId[]).includes(c.id)) {
      errors.push(`contrato ${c.id}: fuera de la lista del emisor y tampoco en la del tenedor`);
    }
    if (!Number.isSafeInteger(c.amount)) errors.push(`contrato ${c.id}: saldo no entero ${c.amount}`);
    const h = ledger.agents[c.holder];
    // Depósito de hogar negativo: permitido entre los eventos 20 y 24 (reglas-caiani.md, sec. 19; el control de que no pasa
    // del evento 24 está en `taxesEvent`).
    if (c.amount < 0 && c.kind !== 'reserves' && !(c.kind === 'deposit' && h?.sector === 'household')) {
      errors.push(`contrato ${c.id} (${c.kind}): saldo negativo ${c.amount}`);
    }
    const i = ledger.agents[c.issuer];
    if (!h || !i) {
      errors.push(`contrato ${c.id}: tenedor o emisor inexistente`);
      continue;
    }
    if (!ALLOWED[c.kind].holders.includes(h.sector) || !ALLOWED[c.kind].issuers.includes(i.sector)) {
      errors.push(`contrato ${c.id}: ${c.kind} con tenedor ${h.sector} y emisor ${i.sector}`);
    }
  }
  return errors;
}

export function assertLedger(ledger: Ledger): void {
  const errors = checkLedger(ledger);
  if (errors.length > 0) throw new Error(`ledger inconsistente:\n${errors.slice(0, 20).join('\n')}`);
}
