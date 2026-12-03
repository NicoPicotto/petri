/**
 * Cápsula del port en la app (`src/caiani/capsule.ts`; P6, paso 4): desde el archivo precalentado (semilla 1, tick 200),
 * la perilla de B queda en el log con el tick siguiente, el tick 201 da el hash del archivo (`expected.B`), la grilla cuenta
 * los empleados públicos como el gobierno, y reproducir el log desde el archivo da el mismo estado.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { CaianiCapsule, HOUSEHOLD_STATUS, type CaianiWarmFile } from '../src/caiani';

const FILE = fileURLToPath(new URL('../../app/public/warm/caiani-s1-t200.json.gz', import.meta.url));
const read = () => JSON.parse(gunzipSync(readFileSync(FILE)).toString('utf8')) as CaianiWarmFile;

describe('CaianiCapsule desde el estado precalentado', () => {
  it('perilla de B, tick 201, grilla y reproducción del log', () => {
    const file = read();
    const b = CaianiCapsule.fromWarm(file);
    expect(b.tick).toBe(200);
    expect(b.setKnob('phase0Stimulus', false)).toBeNull();
    expect(b.setKnob('phase0Stimulus', true)).toEqual({ tick: 201, knob: 'phase0Stimulus', from: false, to: true });
    expect(b.setKnob('phase0Stimulus', true)).toBeNull();
    expect(() => b.setKnob('phase0Stimulus', false)).toThrow(/solo de ida/);
    expect(b.log).toEqual(file.control.expected.B.log);
    const ind = b.advance();
    expect(ind.tick).toBe(201);
    for (const v of Object.values(ind)) expect(Number.isFinite(v)).toBe(true);
    expect(b.hash()).toBe(file.control.expected.B.hashes[201]);
    const status = b.householdStatus();
    expect(status.length).toBe(8000);
    expect(status.filter((x) => x === HOUSEHOLD_STATUS.PUBLIC).length).toBe(b.state.government.employees.length);
    expect(status.filter((x) => x === HOUSEHOLD_STATUS.UNEMPLOYED).length / 8000).toBeCloseTo(ind.unemployment, 12);

    const replay = CaianiCapsule.fromWarm(read());
    replay.loadLog(b.log);
    expect(replay.knobs.phase0Stimulus).toBe(false);
    replay.advance();
    expect(replay.knobs.phase0Stimulus).toBe(true);
    expect(replay.hash()).toBe(file.control.expected.B.hashes[201]);
    expect(() => replay.loadLog([])).toThrow(/ya avanzó/);
  }, 120_000);
});
