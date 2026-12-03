/**
 * Paso 2 de P6 (plan aprobado por Nico el 2026-12-02): A o B desde el estado precalentado de la app
 * (packages/app/public/warm/caiani-s1-t200.json.gz) hasta el tick 400, en Node, contra las réplicas de la semilla 1 de P5.
 * - SCENARIO=A: sin perillas. SCENARIO=B: `phase0Stimulus` antes del 201 (G1 + F-b, como `p5Knobs` en el escenario B).
 * - Escribe las 9 series de `port-v4.test.ts` (mismo formato: `<serie>1.csv`, tick en la primera columna; el ratio de capital
 *   de los bancos, el del evento 0) para los ticks 201–400 y las compara **byte a byte** con las líneas 201–400 de
 *   reference/p0/runs/p5/<A|B>/run-01/data/.
 * - Hash del estado entero (`hashCaianiState`, SHA-256 en JS puro) en los ticks 201, 202 (= `expected` del archivo), 210 y
 *   220 (referencia para el arnés del paso 3) y 400 (= `state-hash` de la réplica de P5).
 * - ms por trimestre (Node, con la Mac como esté).
 * Salida: reference/p0/runs/p6/warm-replay-<S>/ (informe.txt y data/). Código 0 solo si todo coincide.
 * Correr desde packages/engine: SCENARIO=A npx vitest run -c ../../reference/tools/vitest.tools.config.ts p6-warm-replay
 */
import { expect, it } from 'vitest';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { performance } from 'node:perf_hooks';
import { gunzipSync } from 'node:zlib';
import * as C from '../../packages/engine/src/caiani';
import { Rng } from '../../packages/engine/src/rng';

const SCENARIO = process.env.SCENARIO ?? 'A';
if (SCENARIO !== 'A' && SCENARIO !== 'B') throw new Error(`SCENARIO desconocido: ${SCENARIO}`);
const UNTIL = Number(process.env.UNTIL ?? 400);
const FILE = fileURLToPath(new URL('../../packages/app/public/warm/caiani-s1-t200.json.gz', import.meta.url));
const P5 = fileURLToPath(new URL(`../p0/runs/p5/${SCENARIO}/run-01/`, import.meta.url));
const OUT = fileURLToPath(new URL(`../p0/runs/p6/warm-replay-${SCENARIO}/`, import.meta.url));
const SERIES = ['unemployment', 'cAvPrice', 'kAvPrice', 'hhAvNetIncome', 'cFirmsRealSales', 'cFirmsRealInvestment', 'aggCFBS', 'aggBBS', 'banksCapitalRatio'];
const HASH_TICKS = new Set([201, 202, 210, 220, UNTIL]);

it(`P6 paso 2: ${SCENARIO} desde el estado precalentado hasta el ${UNTIL}`, async () => {
  mkdirSync(join(OUT, 'data'), { recursive: true });
  const report: string[] = [`escenario ${SCENARIO}, del tick 201 al ${UNTIL}, ${new Date().toISOString()}`];
  const say = (x: string) => {
    report.push(x);
    writeFileSync(join(OUT, 'informe.txt'), report.join('\n') + '\n');
  };
  const file = JSON.parse(gunzipSync(readFileSync(FILE)).toString('utf8')) as C.CaianiWarmFile;
  let a = performance.now();
  const { state: s, rng: rngState, storedHash } = C.loadCaianiWarm(file);
  say(`archivo cargado: tick ${s.round}, storedHash ${storedHash} (= el del archivo), carga + control ${(performance.now() - a).toFixed(0)} ms`);
  const rng = new C.PrngCaianiRng(new Rng(rngState));
  const log: C.CaianiKnobChange[] = SCENARIO === 'B' ? [{ tick: 201, knob: 'phase0Stimulus', from: false, to: true }] : [];
  C.validateCaianiKnobLog(log, s.round);
  say(`log de perillas (tick = antes del tick): ${JSON.stringify(log)}`);
  const banks = [...s.banks].sort((x, y) => x.id - y.id);
  const rows: Record<string, string[]> = Object.fromEntries(SERIES.map((n) => [n, []]));
  const hashes: Record<number, string> = {};
  const tickMs: number[] = [];
  while (s.round < UNTIL) {
    let ratios: number[] = [];
    let rep: C.CaianiReports | null = null;
    a = performance.now();
    const t = C.advanceCaiani(s, rng, log, {
      afterEvent: (id) => {
        if (id === 0) ratios = banks.map((b) => b.capitalRatio);
        if (id === 37) rep = C.caianiReports(s);
      },
    });
    tickMs.push(performance.now() - a);
    const r = rep as C.CaianiReports | null;
    if (!r) throw new Error(`tick ${t}: sin reportes`);
    const row = (xs: readonly number[]) => [t, ...xs.map(String)].join(',');
    rows.unemployment!.push(row([r.unemployment]));
    rows.cAvPrice!.push(row([r.cAvPrice]));
    rows.kAvPrice!.push(row([r.kAvPrice]));
    rows.hhAvNetIncome!.push(row([r.hhAvNetIncome]));
    rows.cFirmsRealSales!.push(row(r.cFirmsRealSales));
    rows.cFirmsRealInvestment!.push(row(r.cFirmsRealInvestment));
    rows.aggCFBS!.push(row(r.aggCFBS));
    rows.aggBBS!.push(row(r.aggBBS));
    rows.banksCapitalRatio!.push(row(ratios));
    if (HASH_TICKS.has(t)) {
      hashes[t] = C.hashCaianiState(s);
      say(`hash del estado entero en el tick ${t}: ${hashes[t]}`);
    }
    if (t % 25 === 0) say(`tick ${t}: acumulado ${(tickMs.reduce((x, y) => x + y, 0) / 60000).toFixed(1)} min`);
    await new Promise<void>((resolve) => setImmediate(resolve));
  }
  const sorted = [...tickMs].sort((x, y) => x - y);
  say(`ms por trimestre (Node): mediana ${sorted[sorted.length >> 1]!.toFixed(0)}, media ${(tickMs.reduce((x, y) => x + y, 0) / tickMs.length).toFixed(0)}, máximo ${sorted[sorted.length - 1]!.toFixed(0)}`);

  const failures: string[] = [];
  const exp = SCENARIO === 'A' ? file.control.expected.A : file.control.expected.B.hashes;
  for (const t of [201, 202]) {
    const ok = hashes[t] === exp[t];
    say(`tick ${t}: ${ok ? 'igual' : 'DISTINTO'} al expected del archivo (${exp[t]})`);
    if (!ok) failures.push(`hash ${t}`);
  }
  for (const n of SERIES) {
    writeFileSync(join(OUT, 'data', `${n}1.csv`), rows[n]!.join('\n') + '\n');
    const p5 = readFileSync(join(P5, 'data', `${n}1.csv`), 'utf8').split('\n').slice(200, UNTIL);
    const mine = rows[n]!;
    let firstDiff = -1;
    for (let i = 0; i < Math.max(p5.length, mine.length); i++) {
      if (p5[i] !== mine[i]) {
        firstDiff = i;
        break;
      }
    }
    say(`serie ${n}: ${firstDiff < 0 ? `idéntica byte a byte en los ${mine.length} ticks` : `DISTINTA desde el tick ${201 + firstDiff}`}`);
    if (firstDiff >= 0) failures.push(`serie ${n}`);
  }
  if (UNTIL === 400) {
    const p5Hash = readFileSync(join(P5, 'state-hash'), 'utf8').trim();
    const ok = hashes[400] === p5Hash;
    say(`hash final: ${ok ? 'igual' : 'DISTINTO'} al de P5 (${p5Hash})`);
    if (!ok) failures.push('hash final');
  }
  say(failures.length ? `RESULTADO: no coincide (${failures.join(', ')})` : 'RESULTADO: todo coincide con P5');
  expect(failures).toEqual([]);
});
