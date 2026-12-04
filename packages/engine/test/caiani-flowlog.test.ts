/**
 * Registro de flujos en columnas (`FlowLog`, src/caiani/ledger.ts; P6, paso 6b, opción (a) aprobada por Nico el 2026-12-03):
 * el hash del estado es el mismo con los dos formatos (columnas y el arreglo de objetos de antes), con el SHA-256 en JS puro
 * del motor y con el de node:crypto de test/support, incluidos −0, NaN e infinitos; y la API guarda lo mismo que recibió.
 */
import { describe, expect, it } from 'vitest';
import { Rng } from '../src/rng';
import { FLOW_CATEGORIES, FlowLog, PrngCaianiRng, caianiTick, hashCaianiState, initialize, type FlowCategory, type FlowRecord } from '../src/caiani';
import { hashState } from './support/state-hash';

const CATEGORIES = Object.keys(FLOW_CATEGORIES) as FlowCategory[];

function fromRecords(records: readonly FlowRecord[]): FlowLog {
  const log = new FlowLog();
  for (const r of records) log.push(r.category, r.payer, r.payee, r.amount, r.contracts, r.deltas);
  return log;
}

/** Los cuatro hashes (motor y node:crypto, columnas y objetos) de un estado mínimo que contiene el registro. */
function hashes(records: FlowRecord[]): string[] {
  const cols = { ledger: { flowLog: fromRecords(records), otro: 1 } };
  const objs = { ledger: { flowLog: records, otro: 1 } };
  return [hashCaianiState(cols), hashCaianiState(objs), hashState(cols), hashState(objs)];
}

describe('FlowLog: el mismo texto de hash que el arreglo de objetos', () => {
  it('caso a mano: el texto exacto, con −0, NaN, infinitos y una pata de variación 0', () => {
    const log = fromRecords([
      { category: 'taxes', payer: 3, payee: 7, amount: -0, contracts: [11, 12], deltas: [NaN, 0.5] },
      { category: 'writeOff', payer: 2147483647, payee: 0, amount: Infinity, contracts: [], deltas: [] },
      { category: 'deposits', payer: 1, payee: 1, amount: 1.5e-300, contracts: [5], deltas: [-Infinity] },
      { category: 'wages', payer: 9, payee: 4, amount: 120, contracts: [8, 9], deltas: [0, -0] },
    ]);
    let text = '';
    log.writeHashText((x) => (text += x));
    expect(text).toBe(
      '[{"amount":0,"category":"taxes","contracts":[11,12,],"deltas":[NaN,0.5,],"payee":7,"payer":3,},' +
        '{"amount":Infinity,"category":"writeOff","contracts":[],"deltas":[],"payee":0,"payer":2147483647,},' +
        '{"amount":1.5e-300,"category":"deposits","contracts":[5,],"deltas":[-Infinity,],"payee":1,"payer":1,},' +
        '{"amount":120,"category":"wages","contracts":[8,9,],"deltas":[0,0,],"payee":4,"payer":9,},]',
    );
    const recs = log.toArray();
    expect(Object.is(recs[0]!.amount, -0)).toBe(true);
    expect(Number.isNaN(recs[0]!.deltas[0])).toBe(true);
    expect(Object.is(recs[3]!.deltas[1], -0)).toBe(true);
    const h = hashes(recs);
    expect(new Set(h).size).toBe(1);
  });

  it('registros al azar (montos y variaciones con −0, NaN, ±Infinity, enteros grandes y fracciones): los cuatro hashes coinciden', () => {
    const rng = Rng.fromSeed(20261203);
    const special = [-0, 0, NaN, Infinity, -Infinity, 1e-300, -1e300, 2 ** 53 - 1, -(2 ** 52) + 0.5, 0.1 + 0.2];
    const num = () => (rng.nextFloat() < 0.3 ? special[Math.floor(rng.nextFloat() * special.length)]! : (rng.nextFloat() - 0.5) * 10 ** Math.floor(rng.nextFloat() * 16));
    const id = () => Math.floor(rng.nextFloat() * 2147483647);
    const records: FlowRecord[] = [];
    for (let i = 0; i < 5000; i++) {
      const legs = Math.floor(rng.nextFloat() * 7);
      records.push({
        category: CATEGORIES[Math.floor(rng.nextFloat() * CATEGORIES.length)]!,
        payer: id(),
        payee: id(),
        amount: num(),
        contracts: Array.from({ length: legs }, id),
        deltas: Array.from({ length: legs }, num),
      });
    }
    const h = hashes(records);
    expect(new Set(h).size).toBe(1);
    // Lo que se guarda es lo que entró (toEqual compara con Object.is: distingue −0 de 0 y acepta NaN = NaN).
    const log = fromRecords(records);
    expect(log.length).toBe(records.length);
    expect(log.toArray()).toEqual(records);
    expect([...log].slice(10, 20)).toEqual(log.slice(10, 20));
    expect(log.record(4999)).toEqual(records[4999]);
  });

  it('crece más allá de la capacidad inicial, clear conserva la capacidad, y los errores son explícitos', () => {
    const log = new FlowLog();
    for (let i = 0; i < 3000; i++) log.push('wages', i, i + 1, i, [i, i + 1, i + 2], [1, -1, 0]);
    expect(log.length).toBe(3000);
    expect(log.legCount).toBe(9000);
    expect(log.record(2999)).toEqual({ category: 'wages', payer: 2999, payee: 3000, amount: 2999, contracts: [2999, 3000, 3001], deltas: [1, -1, 0] });
    const cap = log.capacity();
    log.clear();
    expect(log.length).toBe(0);
    expect(log.toArray()).toEqual([]);
    expect(log.capacity()).toEqual(cap);
    let text = '';
    log.writeHashText((x) => (text += x));
    expect(text).toBe('[]');
    expect(() => log.push('wages', 2 ** 31, 0, 1, [], [])).toThrow(/pagador 2147483648 no es un entero de 32 bits/);
    expect(() => log.push('wages', 1, 0.5, 1, [], [])).toThrow(/cobrador 0.5/);
    expect(() => log.push('wages', 1, 2, 1, [-(2 ** 31) - 1], [1])).toThrow(/contrato/);
    expect(() => log.push('nada' as FlowCategory, 1, 2, 1, [], [])).toThrow(/categoría desconocida/);
    expect(() => log.push('wages', 1, 2, 1, [1], [])).toThrow(/distinto largo/);
    expect(() => log.record(0)).toThrow(/no hay registro/);
  });

  it('estado real (semilla 1, tick 1): el hash con las columnas es el del mismo estado con el arreglo de objetos', () => {
    const rng = new PrngCaianiRng(Rng.fromSeed(1));
    const s = initialize(rng);
    caianiTick(s, rng);
    expect(s.ledger.flowLog.length).toBeGreaterThan(100_000);
    const asObjects = { ...s, ledger: { ...s.ledger, flowLog: s.ledger.flowLog.toArray() } };
    const a = hashState(s);
    expect(hashState(asObjects)).toBe(a);
    expect(hashCaianiState(s)).toBe(a);
  }, 180_000);
});
