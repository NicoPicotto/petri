/**
 * Genera el estado precalentado de la app (P6; aprobado por Nico el 2026-12-02; formato en src/caiani/warm.ts):
 * semilla 1, modo PRNG, el base de Caiani hasta el tick 200 (A, B, B′ y G = 0 de P5 son idénticos hasta ahí).
 * 1. Corre 200 trimestres guardando los indicadores de cada uno (`caianiIndicators`, después del evento 37).
 * 2. Hash del estado entero (SHA-256 en JS puro y el de node:crypto de test/support, que tienen que coincidir): tiene que
 *    ser `hash200` de P5 (reference/p0/runs/p5/*\/run-01/state-hash-200). Si no, falla sin escribir nada.
 * 3. Guarda el estado sin flowLog (`serializeCaianiState`), lo vuelve a cargar y toma su hash (`storedHash`).
 * 4. `expected.A`: sigue la corrida original (sin guardar) en los ticks 201 y 202 y toma el hash del estado entero.
 *    `expected.B`: desde una copia cargada, `phase0Stimulus` antes del 201, ticks 201 y 202.
 * 5. Escribe packages/app/public/warm/caiani-s1-t200.json.gz (gzip nivel 9).
 * Con `--check` no escribe: compara `storedHash` y `expected` con los del archivo que existe (control completo de que el
 * archivo sigue al día con el motor, ~5 minutos). Sale con código 1 si algo no coincide.
 * Correr: pnpm --filter @petri/engine warm:caiani [--check]
 */
import { execSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { performance } from 'node:perf_hooks';
import { gunzipSync, gzipSync } from 'node:zlib';
import { Rng } from '../src/rng';
import {
  CAIANI_WARM_FORMAT,
  CAIANI_WARM_VERSION,
  PrngCaianiRng,
  advanceCaiani,
  caianiIndicators,
  caianiReports,
  deserializeCaianiState,
  hashCaianiState,
  initialize,
  serializeCaianiState,
  type CaianiIndicators,
  type CaianiKnobChange,
  type CaianiWarmFile,
  type SerializedCaianiState,
} from '../src/caiani';
import { hashState } from '../test/support/state-hash';

const SEED = 1;
const TICK = 200;
/** `state-hash-200` de las réplicas de la semilla 1 de P5 (A, B, B′ y G = 0; commit ccb745f). */
const P5_HASH_200 = '58a8c2cb21e181c6f9f4d4cc5313ea3d7b529e0834876c126b9ae95ff7ea309e';
const HASH_200_SOURCE = 'reference/p0/runs/p5/{A,B,Bp,G0}/run-01/state-hash-200 (P5, semilla 1)';
const OUT = fileURLToPath(new URL('../../app/public/warm/caiani-s1-t200.json.gz', import.meta.url));
const CHECK = process.argv.includes('--check');
const B_LOG: CaianiKnobChange[] = [{ tick: TICK + 1, knob: 'phase0Stimulus', from: false, to: true }];

const git = (cmd: string) => {
  try {
    return execSync(cmd, { cwd: dirname(OUT), encoding: 'utf8' }).trim();
  } catch {
    return '?';
  }
};
const say = (x: string) => console.log(`[warm:caiani] ${x}`);

const t0 = performance.now();
const rng = new PrngCaianiRng(Rng.fromSeed(SEED));
const s = initialize(rng);
const history: CaianiIndicators[] = [];
const record = { afterEvent: (id: number) => (id === 37 ? history.push(caianiIndicators(s, caianiReports(s))) : undefined) };
for (let t = 1; t <= TICK; t++) {
  advanceCaiani(s, rng, [], record);
  if (t % 25 === 0) say(`tick ${t}: ${((performance.now() - t0) / 1000).toFixed(0)} s`);
}
if (history.length !== TICK) throw new Error(`indicadores: ${history.length} ticks, se esperaban ${TICK}`);

let a = performance.now();
const hash200 = hashCaianiState(s);
const jsMs = performance.now() - a;
a = performance.now();
const hash200Node = hashState(s);
const nodeMs = performance.now() - a;
say(`hash del tick ${TICK}: ${hash200} (JS puro ${jsMs.toFixed(0)} ms; node:crypto ${nodeMs.toFixed(0)} ms)`);
if (hash200 !== hash200Node) throw new Error(`el SHA-256 en JS puro (${hash200}) no coincide con node:crypto (${hash200Node})`);
if (hash200 !== P5_HASH_200) throw new Error(`el hash del tick ${TICK} (${hash200}) no es el de P5 (${P5_HASH_200}): no se escribe nada`);

const snapshotText = JSON.stringify(serializeCaianiState(s, rng.rng.toState()));
const loadCopy = () => deserializeCaianiState(JSON.parse(snapshotText) as SerializedCaianiState);
const storedHash = hashCaianiState(loadCopy().state);
say(`storedHash (sin flowLog): ${storedHash}`);

const expectedA: Record<string, string> = {};
for (const t of [TICK + 1, TICK + 2]) {
  advanceCaiani(s, rng, []);
  expectedA[t] = hashCaianiState(s);
}
const copy = loadCopy();
const rngB = new PrngCaianiRng(new Rng(copy.rng));
const expectedB: Record<string, string> = {};
for (const t of [TICK + 1, TICK + 2]) {
  advanceCaiani(copy.state, rngB, B_LOG);
  expectedB[t] = hashCaianiState(copy.state);
}
say(`expected A ${JSON.stringify(expectedA)}; B ${JSON.stringify(expectedB)}`);

const file: CaianiWarmFile = {
  format: CAIANI_WARM_FORMAT,
  version: CAIANI_WARM_VERSION,
  model: 'caiani2016',
  seed: SEED,
  tick: TICK,
  createdWith: { commit: git('git rev-parse HEAD'), uncommittedChanges: git('git status --porcelain ../../engine/src') !== '' },
  control: { hash200, hash200Source: HASH_200_SOURCE, storedHash, expected: { A: expectedA, B: { log: B_LOG, hashes: expectedB } } },
  history,
  snapshot: JSON.parse(snapshotText) as SerializedCaianiState,
};

if (CHECK) {
  if (!existsSync(OUT)) throw new Error(`--check: no existe ${OUT}`);
  const old = JSON.parse(gunzipSync(readFileSync(OUT)).toString('utf8')) as CaianiWarmFile;
  const same = old.control.storedHash === storedHash && JSON.stringify(old.control.expected) === JSON.stringify(file.control.expected);
  say(same ? 'el archivo está al día con el motor (storedHash y expected iguales)' : 'el archivo está DESACTUALIZADO: storedHash o expected distintos');
  say(`total ${((performance.now() - t0) / 60000).toFixed(1)} min`);
  process.exit(same ? 0 : 1);
}

const json = JSON.stringify(file);
const gz = gzipSync(json, { level: 9 });
mkdirSync(dirname(OUT), { recursive: true });
writeFileSync(OUT, gz);
say(`escrito ${OUT}: JSON ${json.length} bytes, gzip ${gz.length} bytes; total ${((performance.now() - t0) / 60000).toFixed(1)} min`);
