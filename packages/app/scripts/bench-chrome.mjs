/**
 * Arnés de medición de P6 (paso 3) en Chrome headless, vía el protocolo DevTools. Sin dependencias (Node ≥ 22).
 * Con `pnpm --filter @petri/app bench` corriendo (puerto 5174):
 *   node packages/app/scripts/bench-chrome.mjs [--ticks 20] [--mode parallel|solo] [--label chrome-parallel] [--gc 1] [--chrome <ruta>]
 * Abre bench.html con auto=1 y, mientras corre:
 * - se engancha a cada worker (Target.setAutoAttach) y cada 250 ms lee su heap de JS (`Runtime.getHeapUsage`: usedSize y
 *   totalSize, bytes): guarda el pico de cada worker;
 * - con --gc 1 (paso 6b), antes de cada lectura fuerza la recolección en el worker (`HeapProfiler.collectGarbage`): lo
 *   leído es el heap VIVO (sin basura). El worker corre cada trimestre sin ceder el hilo, así que la recolección y la lectura
 *   se atienden en la pausa entre trimestres (--pause, por defecto 1.500 ms con --gc): es la memoria viva al final de cada
 *   trimestre;
 * - muestrea la memoria residente (RSS, KiB, `ps`) de los procesos renderer de este Chrome (los workers viven ahí).
 * Espera el archivo de resultados que guarda el servidor (reference/p0/runs/p6/bench/<label>-result.json) y escribe al lado
 * <label>-chrome-memory.json. Sale con código 1 si la página informó un error, si hubo excepciones o si se vence el tiempo.
 */
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const args = Object.fromEntries(
  process.argv.slice(2).reduce((pairs, a, i, all) => (a.startsWith('--') ? [...pairs, [a.slice(2), all[i + 1]]] : pairs), []),
);
const TICKS = Number(args.ticks ?? 20);
const MODE = args.mode ?? 'parallel';
const FORCE_GC = args.gc === '1';
const LABEL = args.label ?? `chrome-${MODE}${FORCE_GC ? '-gc' : ''}`;
const CHROME = args.chrome ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const PAUSE_MS = Number(args.pause ?? (FORCE_GC ? 1500 : 0));
const URL_BENCH = `${args.url ?? 'http://localhost:5174/bench.html'}?ticks=${TICKS}&mode=${MODE}&label=${LABEL}&pause=${PAUSE_MS}&auto=1`;
const OUT = fileURLToPath(new URL('../../../reference/p0/runs/p6/bench/', import.meta.url));
const RESULT = join(OUT, `${LABEL}-result.json`);
const PORT = 9334;
const TIMEOUT_MS = 20 * 60 * 1000;
const profile = mkdtempSync(join(tmpdir(), 'petri-bench-'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

if (existsSync(RESULT)) rmSync(RESULT);
const chrome = spawn(
  CHROME,
  ['--headless=new', `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`, '--no-first-run', 'about:blank'],
  { stdio: 'ignore' },
);

const problems = [];
const workers = new Map(); // sessionId → { key, peakUsed, peakTotal }
const rendererSamples = []; // [ms, KiB]
let ws;
try {
  let targets = [];
  for (let i = 0; i < 50 && targets.length === 0; i++) {
    await sleep(200);
    targets = await fetch(`http://127.0.0.1:${PORT}/json/list`).then((r) => r.json(), () => []);
  }
  const page = targets.find((t) => t.type === 'page');
  if (!page) throw new Error('No se pudo conectar con Chrome');
  ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((r) => ws.addEventListener('open', r));
  let nextId = 0;
  const pending = new Map();
  let attached = 0;
  ws.addEventListener('message', (e) => {
    const m = JSON.parse(e.data);
    if (m.id && pending.has(m.id)) {
      pending.get(m.id)(m);
      pending.delete(m.id);
    }
    if (m.method === 'Target.attachedToTarget' && m.params.targetInfo.type === 'worker') {
      const info = m.params.targetInfo;
      attached += 1;
      workers.set(m.params.sessionId, { key: `${attached}: ${info.title || info.url}`, peakUsed: 0, peakTotal: 0, alive: true, samples: [] });
    }
    if (m.method === 'Target.detachedFromTarget' && workers.has(m.params.sessionId)) workers.get(m.params.sessionId).alive = false;
    if (m.method === 'Runtime.exceptionThrown') problems.push(`excepción: ${m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text}`);
  });
  const send = (method, params = {}, sessionId) =>
    new Promise((r) => {
      const id = ++nextId;
      pending.set(id, r);
      ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
    });
  await send('Runtime.enable');
  await send('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: false, flatten: true });
  await send('Page.navigate', { url: URL_BENCH });
  console.log(`[bench-chrome] ${URL_BENCH}`);

  const t0 = Date.now();
  while (!existsSync(RESULT)) {
    if (Date.now() - t0 > TIMEOUT_MS) throw new Error('se venció el tiempo esperando los resultados');
    for (const [sid, w] of workers) {
      if (!w.alive) continue;
      if (FORCE_GC) await Promise.race([send('HeapProfiler.collectGarbage', {}, sid), sleep(5000)]);
      const r = await Promise.race([send('Runtime.getHeapUsage', {}, sid), sleep(2000).then(() => null)]);
      if (r?.result) {
        w.peakUsed = Math.max(w.peakUsed, r.result.usedSize);
        w.peakTotal = Math.max(w.peakTotal, r.result.totalSize);
        w.samples.push([Date.now(), r.result.usedSize]);
      }
    }
    const ps = execFileSync('ps', ['-axo', 'pid=,rss=,command='], { encoding: 'utf8', maxBuffer: 1 << 26 });
    let kib = 0;
    for (const line of ps.split('\n')) if (line.includes(profile) && line.includes('--type=renderer')) kib += Number(line.trim().split(/\s+/)[1]);
    rendererSamples.push([Date.now(), kib]);
    await sleep(250);
  }
  await sleep(500);
  const result = JSON.parse(readFileSync(RESULT, 'utf8'));
  if (result.error) problems.push(`la página informó: ${result.error}`);
  const memory = {
    label: LABEL,
    mode: MODE,
    note: `heap de JS de cada worker (Runtime.getHeapUsage, bytes, pico cada 250 ms${FORCE_GC ? ', después de forzar la recolección: heap VIVO' : ''}); RSS de los procesos renderer de este Chrome (KiB, ps)`,
    forcedGc: FORCE_GC,
    workers: [...workers.values()].map((w) => ({ worker: w.key, 'pico usedSize (bytes)': w.peakUsed, 'pico totalSize (bytes)': w.peakTotal, 'usedSize [ms desde 1970, bytes]': w.samples })),
    'renderer RSS [ms desde 1970, KiB]': rendererSamples,
  };
  writeFileSync(join(OUT, `${LABEL}-chrome-memory.json`), JSON.stringify(memory, null, 1));
  for (const w of memory.workers) console.log(`[bench-chrome] ${w.worker}: pico usedSize ${w['pico usedSize (bytes)']} bytes, pico totalSize ${w['pico totalSize (bytes)']} bytes`);
  console.log(`[bench-chrome] pico RSS renderer: ${Math.max(...rendererSamples.map((s) => s[1]))} KiB`);
} catch (err) {
  problems.push(String(err));
} finally {
  ws?.close();
  chrome.kill();
  await sleep(300);
  rmSync(profile, { recursive: true, force: true });
}
if (problems.length) {
  console.log(`[bench-chrome] PROBLEMAS:\n${problems.join('\n')}`);
  process.exit(1);
}
