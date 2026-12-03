/**
 * Prueba de punta a punta de la app del port (P6, pasos 5 y 6), en Chrome headless vía el protocolo DevTools.
 * Sin dependencias: solo Node ≥ 22 y Chrome. Con la app servida (`pnpm --filter @petri/app bench`, puerto 5174, o
 * `pnpm dev` con --url http://localhost:5173/):
 *   node packages/app/scripts/e2e-caiani.mjs [--until 203] [--label e2e] [--p5 1] [--url …] [--chrome …]
 * Qué hace:
 *   1. Abre la app y espera el estado precalentado (trimestre 200).
 *   2. Enciende la perilla de B (queda en el log antes del 201), fija la pausa automática en --until y da Play.
 *   3. Cuando las dos cápsulas pararon en --until, exporta la corrida con el botón (descarga).
 *   4. Reinicia, importa el archivo exportado (reproducción desde el 200) y lee el cartel de verificación.
 *   5. Con --p5 1: compara los hashes exportados con los de las réplicas de la semilla 1 de P5 (A y B, state-hash).
 * Guarda en reference/p0/runs/p6/app/<label>/: el archivo exportado, capturas, los ms por trimestre de las dos fases
 * (Play e importación) y un informe. Sale con código 1 si algo falla o hubo excepciones o console.error.
 */
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const args = Object.fromEntries(
  process.argv.slice(2).reduce((pairs, a, i, all) => (a.startsWith('--') ? [...pairs, [a.slice(2), all[i + 1]]] : pairs), []),
);
const URL_APP = args.url ?? 'http://localhost:5174/';
const CHROME = args.chrome ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const UNTIL = Number(args.until ?? 203);
const LABEL = args.label ?? `e2e-t${UNTIL}`;
const CHECK_P5 = args.p5 === '1';
const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const out = join(ROOT, 'reference/p0/runs/p6/app', LABEL);
const downloads = join(out, 'downloads');
const PORT = 9335;
const profile = mkdtempSync(join(tmpdir(), 'petri-e2e-caiani-'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
mkdirSync(downloads, { recursive: true });
for (const f of readdirSync(downloads)) rmSync(join(downloads, f));

const report = [];
const say = (x) => {
  console.log(x);
  report.push(x);
};
const chrome = spawn(
  CHROME,
  ['--headless=new', `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`, '--no-first-run', 'about:blank'],
  { stdio: 'ignore' },
);

let ws;
const problems = [];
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
  ws.addEventListener('message', (e) => {
    const m = JSON.parse(e.data);
    if (m.id && pending.has(m.id)) {
      pending.get(m.id)(m);
      pending.delete(m.id);
    }
    if (m.method === 'Page.javascriptDialogOpening') {
      problems.push(`diálogo: ${m.params.message}`);
      ws.send(JSON.stringify({ id: 1e9, method: 'Page.handleJavaScriptDialog', params: { accept: true } }));
    }
    if (m.method === 'Runtime.exceptionThrown') problems.push(`excepción: ${m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text}`);
    if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') {
      problems.push(`console.error: ${m.params.args.map((a) => a.value ?? a.description).join(' ')}`);
    }
  });
  const send = (method, params = {}) =>
    new Promise((r) => {
      const id = ++nextId;
      pending.set(id, r);
      ws.send(JSON.stringify({ id, method, params }));
    });
  const evaluate = async (expression) => {
    const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (r.result.exceptionDetails) throw new Error(JSON.stringify(r.result.exceptionDetails));
    return r.result.result.value;
  };
  const waitFor = async (expression, what, timeoutMs) => {
    const t0 = Date.now();
    while (!(await evaluate(expression))) {
      const err = await evaluate('window.__petri?.error ?? null');
      if (err) throw new Error(`error en la app esperando ${what}: ${err}`);
      if (Date.now() - t0 > timeoutMs) throw new Error(`se venció el tiempo esperando ${what}`);
      await sleep(500);
    }
  };
  const clickTestId = (id) => evaluate(`(() => { const b = document.querySelector('[data-testid=${id}]'); if (!b) throw new Error('falta ${id}'); b.click(); return true; })()`);
  const screenshot = async (name) => {
    const r = await send('Page.captureScreenshot', { format: 'png' });
    writeFileSync(join(out, `${name}.png`), Buffer.from(r.result.data, 'base64'));
  };
  const tickMs = () => evaluate('JSON.stringify({ A: window.__petri.views.A.tickMs, B: window.__petri.views.B.tickMs })').then(JSON.parse);
  const med = (xs) => (xs.length ? [...xs].sort((a, b) => a - b)[xs.length >> 1] : NaN);
  const quarters = Math.max(1, UNTIL - 200);

  await send('Runtime.enable');
  await send('Page.enable');
  await send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: downloads });
  await send('Emulation.setDeviceMetricsOverride', { width: 1300, height: 2000, deviceScaleFactor: 1, mobile: false });
  await send('Page.navigate', { url: URL_APP });
  await waitFor('window.__petri && !window.__petri.loading && window.__petri.tick === 200', 'el estado precalentado', 60_000);
  say(`cargado: trimestre ${await evaluate('window.__petri.tick')}; carga A ${Math.round(await evaluate('window.__petri.views.A.loadMs'))} ms`);
  await screenshot('cargado');

  await clickTestId('knob-B');
  await waitFor('window.__petri.views.B.log.length === 1', 'el log de B', 10_000);
  say(`log de B: ${JSON.stringify(await evaluate('window.__petri.views.B.log'))}`);
  await evaluate(`window.__petri.setStopAt(${UNTIL})`);
  await clickTestId('play');
  await waitFor(`!window.__petri.running && window.__petri.tick === ${UNTIL}`, `el trimestre ${UNTIL}`, quarters * 10_000 + 60_000);
  const played = await tickMs();
  say(`Play hasta el ${UNTIL}: ms por trimestre (Chrome, app abierta) mediana A ${med(played.A).toFixed(0)}, B ${med(played.B).toFixed(0)} (${played.A.length} trimestres)`);
  await screenshot('corrido');

  await clickTestId('export');
  const t0 = Date.now();
  let exported;
  while (!(exported = readdirSync(downloads).find((f) => f.endsWith('.json')))) {
    if (Date.now() - t0 > 60_000) throw new Error('No se descargó el archivo de corrida');
    await sleep(300);
  }
  await sleep(300);
  const exportedPath = join(downloads, exported);
  const run = JSON.parse(readFileSync(exportedPath, 'utf8'));
  say(`exportado: ${exported}; ticks ${run.capsules.map((c) => c.ticks)}; hashes A ${run.capsules[0].finalStateHash}, B ${run.capsules[1].finalStateHash}`);
  if (run.capsules.some((c) => c.ticks !== UNTIL)) problems.push(`el archivo no termina en ${UNTIL}`);

  if (CHECK_P5) {
    for (const [i, id] of ['A', 'B'].entries()) {
      const p5 = readFileSync(join(ROOT, `reference/p0/runs/p5/${id}/run-01/state-hash`), 'utf8').trim();
      const ok = run.capsules[i].finalStateHash === p5;
      say(`${id}: hash final ${ok ? '= P5' : `DISTINTO de P5 (${p5})`}`);
      if (!ok) problems.push(`hash de ${id} distinto de P5`);
    }
  }

  await evaluate('window.__petri.reset()');
  await waitFor('!window.__petri.loading && window.__petri.tick === 200', 'el reinicio', 60_000);
  const doc = await send('DOM.getDocument');
  const input = await send('DOM.querySelector', { nodeId: doc.result.root.nodeId, selector: 'input[type=file]' });
  await send('DOM.setFileInputFiles', { nodeId: input.result.nodeId, files: [exportedPath] });
  await waitFor('window.__petri.verification !== null', 'la verificación', quarters * 10_000 + 60_000);
  const replayed = await tickMs();
  say(`importación (reproducción desde el 200): ms por trimestre (Chrome, app abierta) mediana A ${med(replayed.A).toFixed(0)}, B ${med(replayed.B).toFixed(0)}`);
  const banner = await evaluate("document.querySelector('[data-testid=verified],[data-testid=mismatch]')?.textContent ?? '—'");
  say(`cartel: ${banner}`);
  await screenshot('importado');
  if (!banner.includes('verificada')) problems.push('la reproducción no quedó verificada');
  writeFileSync(join(out, 'tick-ms.json'), JSON.stringify({ unidad: 'ms por trimestre', play: played, importacion: replayed }));
} catch (err) {
  problems.push(err instanceof Error ? err.message : String(err));
} finally {
  ws?.close();
  chrome.kill();
  await sleep(300);
  rmSync(profile, { recursive: true, force: true });
}

if (problems.length > 0) say(`PROBLEMAS: ${JSON.stringify(problems)}`);
else say('OK');
writeFileSync(join(out, 'informe.txt'), report.join('\n') + '\n');
if (!existsSync(out)) mkdirSync(out, { recursive: true });
process.exit(problems.length > 0 ? 1 : 0);
