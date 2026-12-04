/**
 * Página del arnés de medición de P6 (paso 3; plan aprobado por Nico el 2026-12-02). No es la app: se sirve con
 * `pnpm --filter @petri/app bench` (vite.bench.config.ts, puerto 5174) en /bench.html.
 * Parámetros (URL): `ticks` (trimestres desde el 200; por defecto 20), `mode` (`parallel`: A y B a la vez, como en la app;
 * `solo`: A sola y después B sola, cada una en su worker, para medir la memoria de cada worker), `label` (para el
 * archivo de resultados), `pause` (ms de pausa entre trimestres; paso 6b), `auto=1` (arranca solo) y `blank=1` (al terminar
 * va a about:blank, para que la pestaña libere la memoria).
 * Avisa al servidor cuando arranca y termina cada worker (`/__p6-bench/mark`, para alinear la memoria que mide el script de
 * afuera) y le manda los resultados (`/__p6-bench/result`), que el servidor guarda en reference/p0/runs/p6/bench/.
 */
import type { BenchCapsule, BenchDone, BenchToMain } from './protocol';

const params = new URLSearchParams(location.search);
const TICKS = Number(params.get('ticks') ?? 20);
const MODE = params.get('mode') === 'solo' ? 'solo' : 'parallel';
const LABEL = params.get('label') ?? 'manual';
const PAUSE_MS = Number(params.get('pause') ?? 0);
const WARM_URL = '/warm/caiani-s1-t200.json.gz';
const out = document.getElementById('out')!;
const show = (line: string) => {
  out.textContent += line + '\n';
};

async function post(path: string, body: unknown): Promise<void> {
  await fetch(`/__p6-bench/${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
}

function runCapsule(capsule: BenchCapsule): Promise<BenchDone> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./bench.worker.ts', import.meta.url), { type: 'module', name: `bench-${capsule}` });
    void post('mark', { label: LABEL, event: `${capsule}-start` });
    worker.onmessage = (e: MessageEvent<BenchToMain>) => {
      const m = e.data;
      if (m.type === 'progress') show(`${capsule} tick ${m.tick}: ${m.ms.toFixed(0)} ms`);
      else {
        void post('mark', { label: LABEL, event: `${capsule}-end` });
        worker.terminate();
        if (m.type === 'done') resolve(m);
        else reject(new Error(`${capsule}: ${m.message}`));
      }
    };
    worker.onerror = (e) => reject(new Error(`${capsule}: ${e.message}`));
    worker.postMessage({ capsule, url: WARM_URL, ticks: TICKS, pauseMs: PAUSE_MS });
  });
}

async function main(): Promise<void> {
  show(`${navigator.userAgent}\nmodo ${MODE}, ${TICKS} trimestres desde el 200`);
  const started = Date.now();
  try {
    let results: BenchDone[];
    if (MODE === 'parallel') results = await Promise.all([runCapsule('A'), runCapsule('B')]);
    else results = [await runCapsule('A'), await runCapsule('B')];
    for (const r of results) {
      const sorted = [...r.tickMs].sort((x, y) => x - y);
      show(`${r.capsule}: mediana ${sorted[sorted.length >> 1]!.toFixed(0)} ms por trimestre; hashes ${JSON.stringify(r.hashes)}`);
    }
    await post('result', { label: LABEL, mode: MODE, ticks: TICKS, userAgent: navigator.userAgent, wallMs: Date.now() - started, results });
    show('resultados enviados');
    // blank=1: libera la memoria de la pestaña (Safari la retiene aunque los workers terminen; una pestaña abierta con
    // `open` no se puede cerrar desde la página).
    if (params.get('blank') === '1') location.replace('about:blank');
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    show(`ERROR: ${message}`);
    await post('result', { label: LABEL, mode: MODE, ticks: TICKS, userAgent: navigator.userAgent, error: message });
  }
}

if (params.get('auto') === '1') void main();
else document.getElementById('start')!.addEventListener('click', () => void main(), { once: true });
