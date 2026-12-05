/**
 * P6, paso 6b (para proponer la opción (b), pedido de Nico del 2026-12-03): qué funciones del motor asignan la memoria de un
 * trimestre, incluida la que se recolecta enseguida (la basura que hace crecer el pico en los navegadores). Perfil de
 * asignaciones por muestreo de V8 (`HeapProfiler.startSampling` del inspector de Node, con los objetos recolectados por las
 * recolecciones mayores y menores) sobre los ticks 201 y 202 de A desde el estado precalentado. Solo lee el motor.
 * Salida: reference/p0/runs/p6/alloc-profile-<TAG>.txt (la de antes de la opción (b): alloc-profile-antes-b.txt): bytes asignados (MiB, estimados por el muestreo) por función (la que asigna)
 * y por evento del tick (la pila que pasa por la función del evento), de los dos ticks juntos.
 * Correr desde packages/engine: TAG=<etiqueta> npx vitest run -c ../../reference/tools/vitest.tools.config.ts p6-alloc-profile
 */
import { it } from 'vitest';
import { Session } from 'node:inspector/promises';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';
import * as C from '../../packages/engine/src/caiani';
import { Rng } from '../../packages/engine/src/rng';

const FILE = fileURLToPath(new URL('../../packages/app/public/warm/caiani-s1-t200.json.gz', import.meta.url));
const OUT = fileURLToPath(new URL(`../p0/runs/p6/alloc-profile-${process.env.TAG ?? 'sin-etiqueta'}.txt`, import.meta.url));
const MiB = 2 ** 20;

interface Node {
  callFrame: { functionName: string; url: string; lineNumber: number };
  selfSize: number;
  children: Node[];
}

it('P6 6b: perfil de asignaciones de dos trimestres', async () => {
  const { state: s, rng: rs } = C.loadCaianiWarm(JSON.parse(gunzipSync(readFileSync(FILE)).toString('utf8')) as C.CaianiWarmFile);
  const rng = new C.PrngCaianiRng(new Rng(rs));
  const session = new Session();
  session.connect();
  await session.post('HeapProfiler.enable');
  await session.post('HeapProfiler.startSampling', { samplingInterval: 16384, includeObjectsCollectedByMajorGC: true, includeObjectsCollectedByMinorGC: true });
  for (let i = 0; i < 2; i++) {
    C.advanceCaiani(s, rng, []);
    await new Promise<void>((resolve) => setImmediate(resolve));
  }
  const { profile } = (await session.post('HeapProfiler.stopSampling')) as unknown as { profile: { head: Node } };
  session.disconnect();

  const byFn = new Map<string, number>();
  const byEvent = new Map<string, number>();
  let total = 0;
  const short = (cf: Node['callFrame']) => `${cf.functionName || '(anónima)'} ${cf.url.split('/').slice(-2).join('/')}:${cf.lineNumber + 1}`;
  const walk = (n: Node, event: string | null) => {
    const name = n.callFrame.functionName;
    const ev = /Event$/.test(name) && n.callFrame.url.includes('caiani') ? name : event;
    if (n.selfSize > 0) {
      total += n.selfSize;
      const k = short(n.callFrame);
      byFn.set(k, (byFn.get(k) ?? 0) + n.selfSize);
      byEvent.set(ev ?? '(fuera de un evento)', (byEvent.get(ev ?? '(fuera de un evento)') ?? 0) + n.selfSize);
    }
    for (const c of n.children) walk(c, ev);
  };
  walk(profile.head, null);
  const top = (m: Map<string, number>, n: number) =>
    [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, n).map(([k, v]) => `  ${(v / MiB).toFixed(1)} MiB (${((100 * v) / total).toFixed(1)}%)  ${k}`);
  const lines = [
    `ticks 201 y 202 de A desde el estado precalentado, ${new Date().toISOString()}; muestreo cada 16 KiB, con lo recolectado`,
    `asignado en total (estimado): ${(total / MiB).toFixed(0)} MiB en los dos ticks`,
    'por evento (la función del evento en la pila):',
    ...top(byEvent, 15),
    'por función que asigna (las 25 primeras):',
    ...top(byFn, 25),
  ];
  writeFileSync(OUT, lines.join('\n') + '\n');
  console.log(lines.join('\n'));
}, 600_000);
