/**
 * Paso 2 de P6 (determinismo en JavaScriptCore, el motor de Safari, sin el navegador): carga el estado precalentado (el
 * JSON ya descomprimido, con `readFile` del shell `jsc`), corre A o B (`phase0Stimulus` antes del 201) hasta el 220 e
 * imprime el hash del estado entero en los ticks 201, 202, 210 y 220 y los ms por trimestre (`preciseTime`). Lo empaqueta
 * y lo corre `p6-jsc-check.sh`; los hashes de Node están en reference/p0/runs/p6/warm-replay-<A|B>/informe.txt.
 */
import * as C from '../../packages/engine/src/caiani';
import { Rng } from '../../packages/engine/src/rng';

declare const readFile: (path: string) => string;
declare const print: (...xs: unknown[]) => void;
declare const preciseTime: () => number;

const [path, scenario, untilArg] = (globalThis as unknown as { arguments: string[] }).arguments;
if (!path || (scenario !== 'A' && scenario !== 'B')) throw new Error('uso: jsc bundle.js -- <archivo.json> <A|B> [hasta]');
const until = Number(untilArg ?? 220);
let a = preciseTime();
const { state: s, rng: rs, storedHash } = C.loadCaianiWarm(JSON.parse(readFile(path)) as C.CaianiWarmFile);
print(`escenario ${scenario}: cargado tick ${s.round}, storedHash ${storedHash}, ${((preciseTime() - a) * 1000).toFixed(0)} ms`);
const rng = new C.PrngCaianiRng(new Rng(rs));
const log: C.CaianiKnobChange[] = scenario === 'B' ? [{ tick: 201, knob: 'phase0Stimulus', from: false, to: true }] : [];
const ms: number[] = [];
while (s.round < until) {
  a = preciseTime();
  const t = C.advanceCaiani(s, rng, log);
  ms.push((preciseTime() - a) * 1000);
  if (t === 201 || t === 202 || t === 210 || t === 220 || t === until) {
    a = preciseTime();
    const h = C.hashCaianiState(s);
    print(`hash del estado entero en el tick ${t}: ${h} (hash ${((preciseTime() - a) * 1000).toFixed(0)} ms)`);
  }
}
const sorted = [...ms].sort((x, y) => x - y);
print(`ms por trimestre (jsc): mediana ${sorted[sorted.length >> 1]!.toFixed(0)}, media ${(ms.reduce((x, y) => x + y, 0) / ms.length).toFixed(0)}, máximo ${sorted[sorted.length - 1]!.toFixed(0)}`);
