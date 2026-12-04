/**
 * Guardar y cargar el estado del port (`src/caiani/serialize.ts`) y perillas de la app (`src/caiani/knobs.ts`; P6,
 * aprobado por Nico el 2026-12-02).
 */
import { describe, expect, it } from 'vitest';
import { Rng } from '../src/rng';
import {
  PHASE0_STIMULUS_RULES,
  PrngCaianiRng,
  advanceCaiani,
  caianiTick,
  deserializeCaianiState,
  hashCaianiState,
  initialize,
  serializeCaianiState,
  validateCaianiKnobLog,
  type CaianiKnobChange,
  type CaianiState,
  type SerializedCaianiState,
} from '../src/caiani';
import { hashState } from './support/state-hash';

/** Un "estado" mínimo con ledger, para los casos a mano (el serializador no mira más que `round` y `ledger.flowLog`). */
const fake = (extra: Record<string, unknown>) => ({ round: 3, ledger: { flowLog: [{ x: 1 }], movements: [0] }, ...extra }) as unknown as CaianiState;
const roundTrip = (s: CaianiState) => deserializeCaianiState(JSON.parse(JSON.stringify(serializeCaianiState(s, [1, 2, 3, 4]))) as SerializedCaianiState);

describe('serializeCaianiState / deserializeCaianiState (casos a mano)', () => {
  it('repone Infinity, −Infinity, NaN y −0; vacía flowLog; conserva el orden de las claves y el generador', () => {
    const s = fake({ a: { 10: Infinity, 2: -Infinity }, b: [NaN, -0, 0, 1.5e-300], c: 'texto', d: true, e: null });
    const ser = serializeCaianiState(s, [1, 2, 3, 4]);
    expect(ser.special).toEqual([
      { path: ['a', '2'], value: '-Infinity' },
      { path: ['a', '10'], value: 'Infinity' },
      { path: ['b', 0], value: 'NaN' },
      { path: ['b', 1], value: '-0' },
    ]);
    const { state, rng } = roundTrip(s);
    const t = state as unknown as Record<string, unknown>;
    expect(t.a).toEqual({ 2: -Infinity, 10: Infinity });
    const b = t.b as number[];
    expect(Number.isNaN(b[0])).toBe(true);
    expect(Object.is(b[1], -0)).toBe(true);
    expect(Object.is(b[2], 0)).toBe(true);
    expect(b[3]).toBe(1.5e-300);
    expect(state.ledger.flowLog.toArray()).toEqual([]);
    expect(Object.keys(t)).toEqual(Object.keys(s));
    expect(rng).toEqual([1, 2, 3, 4]);
    // El original no cambia.
    expect(s.ledger.flowLog).toEqual([{ x: 1 }]);
  });

  it('error explícito con lo que JSON rompería sin cambiar el hash', () => {
    const shared = { v: 1 };
    class K {
      v = 1;
    }
    expect(() => serializeCaianiState(fake({ u: undefined }), [0, 0, 0, 0])).toThrow(/undefined en \$\.u/);
    expect(() => serializeCaianiState(fake({ h: [1, , 3] }), [0, 0, 0, 0])).toThrow(/hueco en \$\.h\[1\]/);
    expect(() => serializeCaianiState(fake({ p: shared, q: [shared] }), [0, 0, 0, 0])).toThrow(/dos caminos en \$\.q\[0\]/);
    expect(() => serializeCaianiState(fake({ k: new K() }), [0, 0, 0, 0])).toThrow(/no plano en \$\.k/);
    expect(() => serializeCaianiState(fake({ m: new Map() }), [0, 0, 0, 0])).toThrow(/no plano en \$\.m/);
    expect(() => serializeCaianiState(fake({ f: () => 1 }), [0, 0, 0, 0])).toThrow(/no serializable/);
  });

  it('al cargar, rechaza otro formato, otra versión, una ruta que no lleva a null y una ronda distinta', () => {
    const ok = JSON.parse(JSON.stringify(serializeCaianiState(fake({ a: [Infinity] }), [0, 0, 0, 0]))) as SerializedCaianiState;
    expect(() => deserializeCaianiState({ ...ok, format: 'x' as never })).toThrow(/no es un estado/);
    expect(() => deserializeCaianiState({ ...ok, version: 2 as never })).toThrow(/versión/);
    expect(() => deserializeCaianiState({ ...ok, special: [{ path: ['round'], value: 'NaN' }] })).toThrow(/no lleva a un null/);
    expect(() => deserializeCaianiState({ ...ok, round: 4 })).toThrow(/ronda/);
  });
});

describe('ida y vuelta del estado del port (semilla 1, PRNG)', () => {
  it('después del tick 2: el hash de lo cargado es el del estado sin flowLog, y el tick 3 da el mismo estado que sin guardar', async () => {
    const rng = new PrngCaianiRng(Rng.fromSeed(1));
    const s = initialize(rng);
    caianiTick(s, rng);
    caianiTick(s, rng);
    const text = JSON.stringify(serializeCaianiState(s, rng.rng.toState()));
    const ser = JSON.parse(text) as SerializedCaianiState;
    expect(ser.special.length).toBeGreaterThan(0); // los Infinity de los bancos (state-size-s1-t2.txt: 50)
    const loaded = deserializeCaianiState(ser);
    expect(hashCaianiState(loaded.state)).toBe(hashCaianiState({ ...s, ledger: { ...s.ledger, flowLog: [] } }));
    await new Promise<void>((resolve) => setImmediate(resolve));
    caianiTick(s, rng);
    await new Promise<void>((resolve) => setImmediate(resolve));
    const rng2 = new PrngCaianiRng(new Rng(loaded.rng));
    caianiTick(loaded.state, rng2);
    expect(loaded.state.round).toBe(3);
    expect(hashState(loaded.state)).toBe(hashState(s));
    expect(rng2.rng.toState()).toEqual(rng.rng.toState());
  }, 120_000);
});

describe('perillas del port', () => {
  const on = (tick: number): CaianiKnobChange => ({ tick, knob: 'phase0Stimulus', from: false, to: true });

  it('validateCaianiKnobLog: orden, from, solo de ida, después de la ronda de partida', () => {
    expect(validateCaianiKnobLog([], 200)).toEqual({ phase0Stimulus: false });
    expect(validateCaianiKnobLog([on(201)], 200)).toEqual({ phase0Stimulus: true });
    expect(() => validateCaianiKnobLog([on(200)], 200)).toThrow(/fuera de orden/);
    expect(() => validateCaianiKnobLog([on(201), on(202)], 200)).toThrow(/from = false/);
    expect(() => validateCaianiKnobLog([{ tick: 201, knob: 'phase0Stimulus', from: true, to: false }], 200, { phase0Stimulus: true })).toThrow(/solo de ida/);
    expect(() => validateCaianiKnobLog([{ ...on(201), knob: 'x' as never }], 200)).toThrow(/desconocida/);
  });

  it('advanceCaiani aplica el cambio antes del tick (como p5Knobs del escenario B) y solo en su tick', () => {
    const rng = new PrngCaianiRng(Rng.fromSeed(1));
    const s = initialize(rng);
    const base = s.rules;
    const seen: number[] = [];
    advanceCaiani(s, rng, [on(2)], { afterEvent: (id, x) => (id === 0 ? seen.push(x.rules.governmentLaborDemand) : undefined) });
    expect(s.rules).toBe(base);
    advanceCaiani(s, rng, [on(2)], { afterEvent: (id, x) => (id === 0 ? seen.push(x.rules.governmentLaborDemand) : undefined) });
    expect(seen).toEqual([base.governmentLaborDemand, 1632]);
    expect(s.rules).toEqual({ ...base, ...PHASE0_STIMULUS_RULES });
    expect(base.treasuryAdvanceLaborThreshold).toBeUndefined();
  }, 120_000);
});
