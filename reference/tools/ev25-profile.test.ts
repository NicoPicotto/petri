/**
 * Perfil del evento 25 (dividendos) en modo PRNG (P5, pedido de Nico del 2026-11-19: "perfil, no intuición").
 *
 * Inicializa con SEED, corre TICK − 1 trimestres enteros con `caianiTick` y después, en los trimestres TICK … TICK + REPS − 1,
 * corre los eventos uno por uno (`CAIANI_TICK_EVENTS`): el 25 se perfila con el profiler de V8 en el mismo proceso
 * (`node:inspector`, muestreo cada INTERVAL µs) en los trimestres impares de la tanda, y se cronometra solo (sin profiler)
 * en los pares, para medir lo que agrega el profiler. Solo observa: el estado y los sorteos son los de una corrida normal.
 *
 * Salida (reference/p0/runs/oracle/ev25-profile-<TAG>.txt):
 *  - tiempo de cada evento del trimestre y del 25 con y sin profiler;
 *  - tamaños (pagadores, hogares, contratos por hogar, pagos del lote);
 *  - por función: tiempo propio e inclusivo (cada muestra suma una vez a cada función de su pila);
 *  - por línea del fuente (con el source map de vite-node): tiempo propio de las funciones más pesadas.
 * Correr desde packages/engine:
 *   TAG=s1-t20 SEED=1 TICK=20 REPS=4 npx vitest run -c ../../reference/tools/vitest.tools.config.ts ev25-profile
 */
import { it } from 'vitest';
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { performance } from 'node:perf_hooks';
import { Session } from 'node:inspector';
import * as C from '../../packages/engine/src/caiani';
import { Rng } from '../../packages/engine/src/rng';
// @ts-expect-error: módulo ESM de una dependencia de vite (sin tipos acá)
import { TraceMap, originalPositionFor } from '../../node_modules/.pnpm/@jridgewell+trace-mapping@0.3.31/node_modules/@jridgewell/trace-mapping/dist/trace-mapping.mjs';

const ORACLE = fileURLToPath(new URL('../p0/runs/oracle/', import.meta.url));
const TAG = process.env.TAG ?? 'sin-etiqueta';
const SEED = Number(process.env.SEED ?? 1);
const TICK = Number(process.env.TICK ?? 20);
const REPS = Number(process.env.REPS ?? 4);
const INTERVAL = Number(process.env.INTERVAL ?? 100);
/** ALLOC=1: en los trimestres "perfilados" se muestrean las asignaciones de memoria (HeapProfiler) en vez del CPU. */
const ALLOC = process.env.ALLOC === '1';

interface HeapNode { callFrame: CallFrame; selfSize: number; children: HeapNode[] }

interface CallFrame { functionName: string; url: string; lineNumber: number; columnNumber: number; scriptId: string }
interface ProfileNode { id: number; callFrame: CallFrame; hitCount?: number; children?: number[]; positionTicks?: { line: number; ticks: number }[] }
interface Profile { nodes: ProfileNode[]; startTime: number; endTime: number; samples: number[]; timeDeltas: number[] }

function post<T>(session: Session, method: string, params?: object): Promise<T> {
  return new Promise((resolve, reject) =>
    session.post(method, params ?? {}, (err, res) => (err ? reject(err) : resolve(res as T))),
  );
}

const shortUrl = (u: string) => u.replace(/^.*\/Petri\//, '').replace(/^file:\/\//, '');

it('perfil del evento 25 en modo PRNG', async () => {
  const lines: string[] = [];
  const log = (s: string) => lines.push(s);
  const session = new Session();
  session.connect();
  await post(session, 'Debugger.enable');
  await post(session, 'Profiler.enable');
  await post(session, 'Profiler.setSamplingInterval', { interval: INTERVAL });

  const rng = new C.PrngCaianiRng(Rng.fromSeed(SEED));
  const s = C.initialize(rng);
  const t0 = performance.now();
  for (let t = 1; t < TICK; t++) {
    C.caianiTick(s, rng);
    await new Promise<void>((r) => setImmediate(r));
  }
  log(`semilla ${SEED}; ${TICK - 1} trimestres previos en ${((performance.now() - t0) / 1000).toFixed(1)} s; muestreo ${INTERVAL} µs`);

  const profiles: Profile[] = [];
  const heaps: HeapNode[] = [];
  const evTimes: number[][] = [];
  const ev25: { tick: number; profiled: boolean; ms: number; payments: number; payers: number }[] = [];
  for (let r = 0; r < REPS; r++) {
    const profiled = r % 2 === 0;
    s.round += 1;
    C.beginPeriod(s.ledger);
    const times: number[] = [];
    for (const ev of C.CAIANI_TICK_EVENTS) {
      if (ev.id === 25) {
        // Tamaños antes del evento (solo lectura).
        const L = s.ledger;
        const hh = s.populations.households.length;
        let contracts = 0;
        for (const id of s.populations.households) {
          const a = C.agentOf(L, id);
          for (const l of a.assets) contracts += l.length;
          for (const l of a.liabilities) contracts += l.length;
        }
        if (profiled && !ALLOC) await post(session, 'Profiler.start');
        if (profiled && ALLOC) {
          await post(session, 'HeapProfiler.enable');
          await post(session, 'HeapProfiler.startSampling', { samplingInterval: 4096, includeObjectsCollectedByMajorGC: true, includeObjectsCollectedByMinorGC: true });
        }
        const a = performance.now();
        const rep = ev.run(s, rng) as C.SettleReport;
        const ms = performance.now() - a;
        if (profiled && !ALLOC) profiles.push((await post<{ profile: Profile }>(session, 'Profiler.stop')).profile);
        if (profiled && ALLOC) heaps.push((await post<{ profile: { head: HeapNode } }>(session, 'HeapProfiler.stopSampling')).profile.head);
        times.push(ms);
        const payers = Math.round(rep.payments / hh);
        ev25.push({ tick: s.round, profiled, ms, payments: rep.payments, payers });
        log(`tick ${s.round}: evento 25 ${ms.toFixed(0)} ms ${profiled ? '(con profiler)' : '(sin profiler)'}; ${rep.payments} pagos (~${payers} pagadores × ${hh} hogares); contratos por hogar ${(contracts / hh).toFixed(2)}`);
      } else {
        const a = performance.now();
        ev.run(s, rng);
        times.push(performance.now() - a);
      }
    }
    evTimes.push(times);
    await new Promise<void>((res) => setImmediate(res));
  }

  log('\n== Tiempo por evento (ms), por trimestre perfilado o no ==');
  log(['evento', ...ev25.map((e) => `t${e.tick}${e.profiled ? 'P' : ''}`)].join('\t'));
  C.CAIANI_TICK_EVENTS.forEach((ev, k) => log([ev.id, ...evTimes.map((t) => t[k]!.toFixed(1))].join('\t')));
  log(['total', ...evTimes.map((t) => t.reduce((x, y) => x + y, 0).toFixed(0))].join('\t'));
  const noProf = evTimes.filter((_, i) => !ev25[i]!.profiled);
  if (noProf.length) {
    const tot = noProf.map((t) => t.reduce((x, y) => x + y, 0));
    const e25 = noProf.map((t) => t[C.CAIANI_TICK_EVENTS.findIndex((e) => e.id === 25)]!);
    log(`sin profiler: trimestre medio ${(tot.reduce((x, y) => x + y, 0) / tot.length).toFixed(0)} ms; evento 25 medio ${(e25.reduce((x, y) => x + y, 0) / e25.length).toFixed(0)} ms (${((100 * e25.reduce((x, y) => x + y, 0)) / tot.reduce((x, y) => x + y, 0)).toFixed(1)}%)`);
  }

  if (ALLOC) {
    const self = new Map<string, number>();
    const incl = new Map<string, number>();
    let total = 0;
    const key = (n: HeapNode) => `${n.callFrame.functionName || '(anónima)'} @ ${shortUrl(n.callFrame.url)}:${n.callFrame.lineNumber + 1}`;
    const walk = (n: HeapNode, stack: string[]): number => {
      const k = key(n);
      self.set(k, (self.get(k) ?? 0) + n.selfSize);
      total += n.selfSize;
      let sub = n.selfSize;
      const st = stack.includes(k) ? stack : [...stack, k];
      for (const c of n.children) sub += walk(c, st);
      if (!stack.includes(k)) incl.set(k, (incl.get(k) ?? 0) + sub);
      return sub;
    };
    for (const h of heaps) walk(h, []);
    const H = heaps.length;
    const top = (m: Map<string, number>, k: number) => [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, k);
    log(`\n== Asignaciones (muestreo cada 4 KiB, incluye lo ya recolectado): ${H} ejecuciones, ${(total / H / 1048576).toFixed(0)} MiB por ejecución ==`);
    log('\n-- Inclusivo por función (MiB por ejecución, %) --');
    for (const [k, v] of top(incl, 30)) log(`${(v / H / 1048576).toFixed(1).padStart(8)}  ${((100 * v) / total).toFixed(1).padStart(5)}%  ${k}`);
    log('\n-- Propio por función (MiB por ejecución, %) --');
    for (const [k, v] of top(self, 30)) log(`${(v / H / 1048576).toFixed(1).padStart(8)}  ${((100 * v) / total).toFixed(1).padStart(5)}%  ${k}`);
  }

  // ---- Agregado de los perfiles ----
  const fnSelf = new Map<string, number>();
  const fnIncl = new Map<string, number>();
  const lineSelf = new Map<string, number>(); // "fn | url:línea generada | scriptId"
  let totalMs = 0;
  for (const p of profiles) {
    const byId = new Map(p.nodes.map((n) => [n.id, n]));
    const parent = new Map<number, number>();
    for (const n of p.nodes) for (const c of n.children ?? []) parent.set(c, n.id);
    const key = (n: ProfileNode) => `${n.callFrame.functionName || '(anónima)'} @ ${shortUrl(n.callFrame.url)}:${n.callFrame.lineNumber + 1}`;
    const durations = new Map<number, number>(); // tiempo propio por nodo (ms)
    const N = p.samples.length;
    for (let i = 0; i < N; i++) {
      const d = (i + 1 < N ? p.timeDeltas[i + 1]! : 0) / 1000;
      totalMs += d;
      const leaf = p.samples[i]!;
      durations.set(leaf, (durations.get(leaf) ?? 0) + d);
      const seen = new Set<string>();
      for (let id: number | undefined = leaf; id !== undefined; id = parent.get(id)) {
        const k = key(byId.get(id)!);
        if (!seen.has(k)) {
          seen.add(k);
          fnIncl.set(k, (fnIncl.get(k) ?? 0) + d);
        }
      }
      const lk = key(byId.get(leaf)!);
      fnSelf.set(lk, (fnSelf.get(lk) ?? 0) + d);
    }
    for (const n of p.nodes) {
      const d = durations.get(n.id) ?? 0;
      const ticks = (n.positionTicks ?? []).reduce((x, y) => x + y.ticks, 0);
      if (!d || !ticks) continue;
      for (const pt of n.positionTicks!) {
        const lk = `${n.callFrame.functionName || '(anónima)'}\t${n.callFrame.scriptId}\t${pt.line}`;
        lineSelf.set(lk, (lineSelf.get(lk) ?? 0) + (d * pt.ticks) / ticks);
      }
    }
  }
  const P = profiles.length;
  log(`\n== Perfil: ${P} ejecuciones del evento 25, ${(totalMs / P).toFixed(0)} ms muestreados por ejecución ==`);
  const top = (m: Map<string, number>, k: number) => [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, k);
  log('\n-- Inclusivo por función (ms por ejecución, % del evento) --');
  for (const [k, v] of top(fnIncl, 45)) log(`${(v / P).toFixed(1).padStart(8)}  ${((100 * v) / totalMs).toFixed(1).padStart(5)}%  ${k}`);
  log('\n-- Propio por función (ms por ejecución, % del evento) --');
  for (const [k, v] of top(fnSelf, 35)) log(`${(v / P).toFixed(1).padStart(8)}  ${((100 * v) / totalMs).toFixed(1).padStart(5)}%  ${k}`);

  // Líneas del fuente: source map de cada script (vite-node lo deja en línea).
  const maps = new Map<string, { map: unknown; url: string } | null>();
  const mapFor = async (scriptId: string) => {
    if (maps.has(scriptId)) return maps.get(scriptId)!;
    let entry: { map: unknown; url: string } | null = null;
    try {
      const { scriptSource } = await post<{ scriptSource: string }>(session, 'Debugger.getScriptSource', { scriptId });
      const m = /\/\/# sourceMappingURL=data:application\/json;(?:charset=utf-8;)?base64,([A-Za-z0-9+/=]+)\s*$/m.exec(scriptSource);
      if (m) entry = { map: new TraceMap(Buffer.from(m[1]!, 'base64').toString('utf8')), url: '' };
    } catch {
      entry = null;
    }
    maps.set(scriptId, entry);
    return entry;
  };
  log('\n-- Propio por línea del fuente (ms por ejecución, % del evento) --');
  const byLine = new Map<string, number>();
  for (const [k, v] of lineSelf) {
    const [fn, scriptId, line] = k.split('\t') as [string, string, string];
    const mp = await mapFor(scriptId);
    let where = `script ${scriptId}, línea generada ${line}`;
    if (mp) {
      const o = originalPositionFor(mp.map, { line: Number(line), column: 0 }) as { source: string | null; line: number | null };
      // La columna 0 puede no tener mapeo: probar algunas columnas.
      let pos = o;
      for (let col = 1; pos.line == null && col < 200; col += 4) pos = originalPositionFor(mp.map, { line: Number(line), column: col });
      if (pos.line != null) where = `${shortUrl(pos.source ?? '?')}:${pos.line}`;
    }
    const lk = `${fn} — ${where}`;
    byLine.set(lk, (byLine.get(lk) ?? 0) + v);
  }
  for (const [k, v] of top(byLine, 50)) log(`${(v / P).toFixed(1).padStart(8)}  ${((100 * v) / totalMs).toFixed(1).padStart(5)}%  ${k}`);

  await post(session, 'Profiler.disable');
  await post(session, 'Debugger.disable');
  session.disconnect();
  const out = `${ORACLE}ev25-profile-${TAG}.txt`;
  writeFileSync(out, lines.join('\n') + '\n');
  console.log(`escrito ${out}`);
}, 3_600_000);
