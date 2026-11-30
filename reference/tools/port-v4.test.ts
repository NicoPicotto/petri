/**
 * Una réplica de V4 del port (plan aprobado por Nico el 2026-11-17; plan-port-caiani.md, sec. 4; reglas-caiani.md, sec. 41).
 * Inicializa con SEED y corre TICKS trimestres con `caianiTick` en modo PRNG (sin registrador ni oráculo). Después del evento
 * 37 de cada tick calcula los 8 reportes (`caianiReports`) y además el ratio de capital de cada banco (el del evento 0;
 * para las rachas de bancos zombi, bank-streaks.py). Escribe en OUT/run-XX/data/ los CSV con el formato del .jar
 * (`<serie>1.csv`, sin encabezado, el tick en la primera columna), así analyze_baseline.py los lee igual que las réplicas
 * del .jar. En OUT/run-XX/run.log: semilla, commit, hash del código del motor (src/), tiempos y el error si lo hubo. Si
 * termina sin error, crea OUT/run-XX/DONE (el lanzador saltea las que lo tienen).
 * Correr desde packages/engine: SEED=1 TICKS=400 OUT=<carpeta> npx vitest run -c ../../reference/tools/vitest.tools.config.ts port-v4
 *
 * V5 (2026-11-21): con V5_SCENARIO=<escenario>, las reglas son {...RULES, ...cambios del escenario} (`v5_scenario.py
 * --port`, la misma tabla que el `.jar`; verificado en v5-port-scenario.test.ts) y run.log lo registra. Sin V5_SCENARIO,
 * todo queda como en V4.
 *
 * Enmienda 3 de V5 (2026-11-24): run.log anota "primer rescate con ratios no finitos en el tick T" la primera vez que el
 * contador `bailoutNonFiniteRatios` deja de ser 0 (después del evento 28 de ese tick). Solo lectura.
 *
 * Corte del criterio en γ1 = 0 (propuesta aprobada por Nico el 2026-11-29; plan-port-caiani.md, sec. 4): con
 * STOP_AT_EVENT=1, la réplica termina en el trimestre del evento T. El tick T corre completo (reportes escritos), run.log
 * anota "corte del criterio (enmienda 3): la réplica termina en el trimestre del evento (T)" y la réplica cierra normal
 * (hash del estado en T, contadores, DONE). No es un error. Sin evento corre los TICKS trimestres. No toca el motor.
 */
import { it } from 'vitest';
import { createHash } from 'node:crypto';
import { execFileSync, execSync } from 'node:child_process';
import { appendFileSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { performance } from 'node:perf_hooks';
import * as C from '../../packages/engine/src/caiani';
import { Rng } from '../../packages/engine/src/rng';
import { hashState } from '../../packages/engine/test/support/state-hash';

const SEED = Number(process.env.SEED ?? 1);
const TICKS = Number(process.env.TICKS ?? 400);
const OUT = process.env.OUT ?? fileURLToPath(new URL('../p0/runs/port-v4/', import.meta.url));
const SRC = fileURLToPath(new URL('../../packages/engine/src/', import.meta.url));
const V5_SCENARIO = process.env.V5_SCENARIO;
const STOP_AT_EVENT = process.env.STOP_AT_EVENT === '1';
const V5_CHANGES: Record<string, number> | undefined = V5_SCENARIO
  ? JSON.parse(execFileSync('python3', ['-I', fileURLToPath(new URL('./v5_scenario.py', import.meta.url)), '--port', V5_SCENARIO], { encoding: 'utf8' }))
  : undefined;

/** Hash del código del motor (todos los archivos de src/, en orden de ruta). */
function engineHash(): string {
  const h = createHash('sha256');
  const walk = (dir: string) => {
    for (const name of readdirSync(dir).sort()) {
      const p = join(dir, name);
      if (statSync(p).isDirectory()) walk(p);
      else h.update(p.slice(SRC.length) + '\0').update(readFileSync(p));
    }
  };
  walk(SRC);
  return h.digest('hex').slice(0, 16);
}

it('réplica de V4 del port', async () => {
  const dir = join(OUT, `run-${String(SEED).padStart(2, '0')}`);
  const data = join(dir, 'data');
  mkdirSync(data, { recursive: true });
  const log = join(dir, 'run.log');
  const git = (cmd: string) => {
    try {
      return execSync(cmd, { cwd: SRC, encoding: 'utf8' }).trim();
    } catch {
      return '?';
    }
  };
  writeFileSync(
    log,
    `semilla ${SEED}, ${TICKS} trimestres, inicio ${new Date().toISOString()}\ncommit ${git('git rev-parse HEAD')}` +
      `${git('git status --porcelain .') ? ' (con cambios sin commitear en src/)' : ''}\nhash del motor ${engineHash()}\n` +
      (V5_SCENARIO ? `escenario V5 ${V5_SCENARIO}: ${JSON.stringify(V5_CHANGES)}\n` : '') +
      (STOP_AT_EVENT ? 'corte del criterio en el trimestre del evento (STOP_AT_EVENT)\n' : ''),
  );
  const series = ['unemployment', 'cAvPrice', 'kAvPrice', 'hhAvNetIncome', 'cFirmsRealSales', 'cFirmsRealInvestment', 'aggCFBS', 'aggBBS', 'banksCapitalRatio'];
  for (const name of series) writeFileSync(join(data, `${name}1.csv`), '');
  const t0 = performance.now();
  const rng = new C.PrngCaianiRng(Rng.fromSeed(SEED));
  const s = C.initialize(rng, V5_CHANGES ? { rules: { ...C.RULES, ...V5_CHANGES } as C.RuleParams } : {});
  const banks = [...s.banks].sort((a, b) => a.id - b.id);
  // Enmienda 3 de V5 (Nico, 2026-11-24): trimestre del evento numérico = el primero en que el contador
  // `bailoutNonFiniteRatios` (rescate de un banco con algún ratio no finito entre los demás, evento 28) deja de ser 0.
  // Solo lectura: no cambia el estado.
  let nonFiniteBailoutTick: number | null = null;
  for (let t = 1; t <= TICKS; t++) {
    let ratios: number[] = [];
    let rep: C.CaianiReports | null = null;
    const a = performance.now();
    try {
      C.caianiTick(s, rng, {
        afterEvent: (id) => {
          if (id === 0) ratios = banks.map((b) => b.capitalRatio);
          if (id === 28 && nonFiniteBailoutTick === null && (s.adaptations?.bailoutNonFiniteRatios ?? 0) > 0) {
            nonFiniteBailoutTick = t;
            appendFileSync(log, `primer rescate con ratios no finitos en el tick ${t}\n`);
          }
          if (id === 37) rep = C.caianiReports(s);
        },
      });
    } catch (err) {
      appendFileSync(log, `ERROR en el tick ${t}: ${(err as Error).message}\nadaptaciones ${JSON.stringify(s.adaptations ?? {})}\nvigilancias ${JSON.stringify(s.watch ?? {})}\n`);
      // El ratio del evento 0 del tick que cortó (si llegó a correr): sin él, la racha cortada se contaría un tick más corta.
      if (ratios.length) appendFileSync(log, `ratios del evento 0 del tick ${t}: ${ratios.map(String).join(',')}\n`);
      return;
    }
    const r = rep as C.CaianiReports | null;
    if (!r) throw new Error(`tick ${t}: no se calcularon los reportes`);
    const row = (xs: readonly number[]) => [t, ...xs.map(String)].join(',') + '\n';
    appendFileSync(join(data, 'unemployment1.csv'), row([r.unemployment]));
    appendFileSync(join(data, 'cAvPrice1.csv'), row([r.cAvPrice]));
    appendFileSync(join(data, 'kAvPrice1.csv'), row([r.kAvPrice]));
    appendFileSync(join(data, 'hhAvNetIncome1.csv'), row([r.hhAvNetIncome]));
    appendFileSync(join(data, 'cFirmsRealSales1.csv'), row(r.cFirmsRealSales));
    appendFileSync(join(data, 'cFirmsRealInvestment1.csv'), row(r.cFirmsRealInvestment));
    appendFileSync(join(data, 'aggCFBS1.csv'), row(r.aggCFBS));
    appendFileSync(join(data, 'aggBBS1.csv'), row(r.aggBBS));
    appendFileSync(join(data, 'banksCapitalRatio1.csv'), row(ratios));
    if (t % 25 === 0 || t === TICKS) {
      appendFileSync(log, `tick ${t}: ${((performance.now() - a) / 1000).toFixed(1)} s, acumulado ${((performance.now() - t0) / 60000).toFixed(1)} min, desempleo ${(100 * r.unemployment).toFixed(2)}%\n`);
    }
    if (STOP_AT_EVENT && nonFiniteBailoutTick === t) {
      appendFileSync(log, `corte del criterio (enmienda 3): la réplica termina en el trimestre del evento (${t})\n`);
      break;
    }
    // Cede una macrotarea por tick (evita el "Timeout calling onTaskUpdate" de vitest; reglas-caiani.md, sec. 1).
    await new Promise<void>((resolve) => setImmediate(resolve));
  }
  appendFileSync(log, `fin ${new Date().toISOString()}, ${((performance.now() - t0) / 60000).toFixed(1)} min\n`);
  // Hash del estado final (pedido de Nico, 2026-11-18: control para reusar réplicas después de un cambio del motor) y
  // contadores de adaptaciones (reglas-caiani.md, sec. 1; ausentes si no pasaron).
  const finalHash = hashState(s);
  appendFileSync(log, `hash del estado final ${finalHash}\nadaptaciones ${JSON.stringify(s.adaptations ?? {})}\nvigilancias ${JSON.stringify(s.watch ?? {})}\n`);
  writeFileSync(join(dir, 'state-hash'), finalHash + '\n');
  writeFileSync(join(dir, 'DONE'), '');
}, 86_400_000);
