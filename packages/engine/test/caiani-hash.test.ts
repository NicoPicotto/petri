/**
 * SHA-256 en JavaScript puro (`src/caiani/sha256.ts`) y hash del estado del port (`src/caiani/hash.ts`; P6, 2026-12-02):
 * vectores del NIST (FIPS 180-4, ejemplos de la CSRC) y el mismo resumen que `node:crypto` (texto con UTF-8 de 1 a 4 bytes,
 * sustitutos sueltos y largos alrededor del bloque de 64 bytes) y que `test/support/state-hash.ts` (el hash de las réplicas
 * de P5) sobre el estado inicial y después de un tick.
 */
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { Rng } from '../src/rng';
import { PrngCaianiRng, Sha256, caianiTick, hashCaianiState, initialize } from '../src/caiani';
import { hashState } from './support/state-hash';

const node = (...parts: string[]) => {
  const h = createHash('sha256');
  for (const p of parts) h.update(p);
  return h.digest('hex');
};
const js = (...parts: string[]) => {
  const h = new Sha256();
  for (const p of parts) h.update(p);
  return h.digestHex();
};

describe('SHA-256 en JavaScript puro', () => {
  it('vectores del NIST', () => {
    expect(js('')).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
    expect(js('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
    expect(js('abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq')).toBe(
      '248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1',
    );
    expect(js('a'.repeat(1_000_000))).toBe('cdc76e5c9914fb9281a1c7e284d73e67f1809a48a497200e046d39ccc7112cd0');
  });

  it('igual que node:crypto: largos alrededor del bloque, UTF-8 de 1 a 4 bytes, sustitutos sueltos, texto partido', () => {
    for (let n = 0; n <= 130; n++) expect(js('x'.repeat(n))).toBe(node('x'.repeat(n)));
    const samples = ['ñandú', 'µ ≥ 0', '€', '😀 emoji', 'a\uD800b', '\uDC00x', 'fin\uD83D', '😀', '{"k":-1.5e-7}'];
    for (const t of samples) expect(js(t)).toBe(node(t));
    // Un par sustituto partido entre dos `update`: Node codifica cada parte por separado (dos U+FFFD).
    expect(js('a\uD83D', '\uDE00b')).toBe(node('a\uD83D', '\uDE00b'));
    expect(js(...samples)).toBe(node(...samples));
  });
});

describe('hash del estado del port', () => {
  it('igual al de test/support/state-hash.ts (node:crypto) en el estado inicial y después de un tick (semilla 1, PRNG)', () => {
    const rng = new PrngCaianiRng(Rng.fromSeed(1));
    const s = initialize(rng);
    expect(hashCaianiState(s)).toBe(hashState(s));
    caianiTick(s, rng);
    expect(s.ledger.flowLog.length).toBeGreaterThan(0);
    expect(hashCaianiState(s)).toBe(hashState(s));
  }, 120_000);

  it('Map, Set, no finitos, undefined y ciclos como el de test/support', () => {
    const cyc: Record<string, unknown> = { a: 1 };
    cyc.self = cyc;
    const x = { m: new Map([[1, 'a']]), s: new Set([2, 3]), n: [NaN, Infinity, -Infinity, -0, 0.1], u: undefined, b: true, z: null, cyc };
    expect(hashCaianiState(x)).toBe(hashState(x));
  });
});
