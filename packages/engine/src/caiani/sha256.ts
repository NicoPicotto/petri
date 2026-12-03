/**
 * SHA-256 (FIPS 180-4) en JavaScript puro, incremental, para el hash del estado del port en el navegador (P6, aprobado por
 * Nico el 2026-12-02). El motor no puede usar la criptografía del entorno (principio 4 y `test/no-math-random.test.ts`), y
 * el hash tiene que dar lo mismo en Node, Chrome y Safari: solo usa operaciones de bits y sumas módulo 2³², que son exactas
 * en todos los motores. `update` recibe texto y lo codifica en UTF-8 como `Buffer` de Node (un sustituto suelto pasa a
 * U+FFFD, EF BF BD), así el resumen es el mismo que el de `createHash('sha256').update(texto)`.
 * Verificado con los vectores del NIST y contra `node:crypto` en `test/caiani-hash.test.ts`.
 */

const K = new Int32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01,
  0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc,
  0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da, 0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147,
  0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070, 0x19a4c116, 0x1e376c08,
  0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208,
  0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

export class Sha256 {
  private readonly h = new Int32Array([
    0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
  ]);
  private readonly w = new Int32Array(64);
  private readonly block = new Uint8Array(64);
  private used = 0;
  /** Bytes procesados (hasta 2⁵³, exacto en un `number`). */
  private bytes = 0;
  /** Primera mitad de un par sustituto que quedó al final del texto anterior. */
  private pendingHigh = -1;
  private done = false;

  /** Agrega el texto codificado en UTF-8. */
  update(text: string): this {
    if (this.done) throw new Error('Sha256: update después de digest');
    for (let i = 0; i < text.length; i++) {
      let c = text.charCodeAt(i);
      if (this.pendingHigh >= 0) {
        const hi = this.pendingHigh;
        this.pendingHigh = -1;
        if (c >= 0xdc00 && c <= 0xdfff) {
          this.codePoint(0x10000 + ((hi - 0xd800) << 10) + (c - 0xdc00));
          continue;
        }
        this.codePoint(0xfffd);
      }
      if (c < 0x80) {
        this.byte(c);
      } else if (c >= 0xd800 && c <= 0xdbff) {
        // Mitad alta de un par: se combina con el carácter siguiente si es una mitad baja. Node codifica cada `update` por
        // separado, así que una mitad alta al final del texto es un sustituto suelto (U+FFFD).
        if (i + 1 < text.length) this.pendingHigh = c;
        else this.codePoint(0xfffd);
      } else {
        if (c >= 0xdc00 && c <= 0xdfff) c = 0xfffd;
        this.codePoint(c);
      }
    }
    if (this.pendingHigh >= 0) {
      this.pendingHigh = -1;
      this.codePoint(0xfffd);
    }
    return this;
  }

  /** Resumen en hexadecimal (64 caracteres). */
  digestHex(): string {
    if (this.done) throw new Error('Sha256: digest dos veces');
    this.done = true;
    const bits = this.bytes * 8;
    this.byte(0x80);
    while (this.used !== 56) this.byte(0);
    // Largo en bits, 64 bits big-endian (la parte alta, con división exacta: bits < 2⁵³ · 8).
    const hi = Math.floor(bits / 0x100000000);
    const lo = bits - hi * 0x100000000;
    for (const word of [hi, lo]) {
      this.byte((word >>> 24) & 0xff);
      this.byte((word >>> 16) & 0xff);
      this.byte((word >>> 8) & 0xff);
      this.byte(word & 0xff);
    }
    let out = '';
    for (let i = 0; i < 8; i++) out += (this.h[i]! >>> 0).toString(16).padStart(8, '0');
    return out;
  }

  private codePoint(cp: number): void {
    if (cp < 0x80) this.byte(cp);
    else if (cp < 0x800) {
      this.byte(0xc0 | (cp >> 6));
      this.byte(0x80 | (cp & 0x3f));
    } else if (cp < 0x10000) {
      this.byte(0xe0 | (cp >> 12));
      this.byte(0x80 | ((cp >> 6) & 0x3f));
      this.byte(0x80 | (cp & 0x3f));
    } else {
      this.byte(0xf0 | (cp >> 18));
      this.byte(0x80 | ((cp >> 12) & 0x3f));
      this.byte(0x80 | ((cp >> 6) & 0x3f));
      this.byte(0x80 | (cp & 0x3f));
    }
  }

  private byte(b: number): void {
    this.block[this.used++] = b;
    if (!this.done) this.bytes += 1;
    if (this.used === 64) {
      this.compress();
      this.used = 0;
    }
  }

  private compress(): void {
    const w = this.w;
    const m = this.block;
    for (let i = 0; i < 16; i++) {
      const j = i * 4;
      w[i] = (m[j]! << 24) | (m[j + 1]! << 16) | (m[j + 2]! << 8) | m[j + 3]!;
    }
    for (let i = 16; i < 64; i++) {
      const x = w[i - 15]!;
      const y = w[i - 2]!;
      const s0 = ((x >>> 7) | (x << 25)) ^ ((x >>> 18) | (x << 14)) ^ (x >>> 3);
      const s1 = ((y >>> 17) | (y << 15)) ^ ((y >>> 19) | (y << 13)) ^ (y >>> 10);
      w[i] = (w[i - 16]! + s0 + w[i - 7]! + s1) | 0;
    }
    const h = this.h;
    let a = h[0]!;
    let b = h[1]!;
    let c = h[2]!;
    let d = h[3]!;
    let e = h[4]!;
    let f = h[5]!;
    let g = h[6]!;
    let k = h[7]!;
    for (let i = 0; i < 64; i++) {
      const S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
      const ch = (e & f) ^ (~e & g);
      const t1 = (k + S1 + ch + K[i]! + w[i]!) | 0;
      const S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const t2 = (S0 + maj) | 0;
      k = g;
      g = f;
      f = e;
      e = (d + t1) | 0;
      d = c;
      c = b;
      b = a;
      a = (t1 + t2) | 0;
    }
    h[0] = (h[0]! + a) | 0;
    h[1] = (h[1]! + b) | 0;
    h[2] = (h[2]! + c) | 0;
    h[3] = (h[3]! + d) | 0;
    h[4] = (h[4]! + e) | 0;
    h[5] = (h[5]! + f) | 0;
    h[6] = (h[6]! + g) | 0;
    h[7] = (h[7]! + k) | 0;
  }
}
