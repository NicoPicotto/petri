# Arquitectura y convenciones

Estado al 2026-12-03 (P6: la app corre el port de Caiani; la Fase 0 salió de la app y queda en el motor como registro). Lo que sigue describe cómo está armado el código y las convenciones que hay que respetar al extenderlo. Las reglas del port están en [reglas-caiani.md](reglas-caiani.md); las de la Fase 0, en [fase0-reglas.md](fase0-reglas.md); la contabilidad, en [sfc.md](sfc.md) y [ledger-contratos.md](ledger-contratos.md).

## Cómo correr

Requiere **Node ≥ 22.12** (Vite 7 no anda con Node 18). Ojo: si pnpm está instalado con Volta, corre con el Node con el que se instaló pnpm, no con el del proyecto; verificar con `pnpm exec node -v`.

| Comando (desde la raíz) | Qué hace |
|---|---|
| `pnpm install` | Instala el monorepo. |
| `pnpm test` | Tests del día a día (~70 s): todos los archivos, con el V3 del port de Caiani en modo rápido (solo el evento suelto, ticks 50 y 108; `caiani-v3.test.ts`). Sin `reference/`, el V3 se saltea. |
| `pnpm test:v3` | Suite completa para cerrar cada tanda de eventos del port: el V3 en todas las corridas de referencia, suelto y encadenado, de a un archivo por vez (`PETRI_V3=full`). Variables: `V3_EVENTS=26,27` (solo el suelto de esos eventos; el encadenado, hasta el último), `V3_TICKS=128` (solo esas corridas). Ver [reglas-caiani.md](reglas-caiani.md), sec. 1, "Suites". |
| `pnpm test:slow` | Suite lenta: archivos `*.slow.test.ts` (volatilidad según el tamaño y calentamiento con 2.000 hogares, ~75 s). Se separa con `PETRI_SLOW=1` en `packages/engine/vitest.config.ts`. |
| `pnpm typecheck` | `tsc` en engine (código y tests por separado) y en app. |
| `pnpm dev` | App en http://localhost:5173: dos cápsulas del port desde el estado precalentado (semilla 1, trimestre 200). |
| `pnpm --filter @petri/engine warm:caiani` | Regenera el estado precalentado de la app (`packages/app/public/warm/caiani-s1-t200.json.gz`, ~5,5 min); falla si el hash del tick 200 no es el de P5. Con `-- --check` no escribe: controla que el archivo siga al día con el motor. |
| `pnpm --filter @petri/app bench` | Servidor del arnés de medición (puerto 5174): `bench.html` y la app, más el punto donde las páginas guardan resultados (`reference/p0/runs/p6/bench/`). Lo usan `scripts/bench-chrome.mjs`, `bench-safari.sh` y `verify-safari.sh`. |
| `pnpm --filter @petri/engine report:fase0` | Reporte del criterio de salida: cola del calentamiento por semilla, distribución de la inflación de A y B, emisión acumulada (~15 s). |
| `pnpm --filter @petri/engine report:fase1` | Diagnóstico con G = 0 (paso 1a.0): liquidez contra demanda, ahorro forzoso, dinero contra masa salarial, en tres escenarios (~25 s). Con argumento: `report:fase1 g0`, `report:fase1 escala` (volatilidad según el tamaño, ~45 s) o `report:fase1 variantes [frio|g0|caliente]` (variantes experimentales, ~1–2 min por escenario). |
| `pnpm --filter @petri/app e2e` | Prueba de punta a punta de la app en Chrome headless (`scripts/e2e-caiani.mjs`; con `pnpm --filter @petri/app bench` corriendo, o `--url http://localhost:5173/` con `pnpm dev`): perilla de B, Play hasta `--until` (por defecto 203), exportar, reiniciar, importar y verificar. Con `--until 400 --p5 1` compara los hashes finales con los de P5. |

### Corridas largas (norma operativa, Nico, 2026-11-13)

- **No se edita un script mientras hay corridas largas usándolo** (réplicas del `.jar`, oráculo). Bash lee el script de a pedazos mientras lo ejecuta: si cambia en el medio, la corrida falla o hace otra cosa. Pasó el 2026-11-13 con `run-oracle.sh`: las simulaciones terminaron, pero el script cortó al final con un error de sintaxis.
- **Si hace falta cambiar un script, cada corrida usa una copia.** `reference/tools/run-oracle.sh` y `run-baseline.sh` ya lo hacen solos: al arrancar se copian a un archivo temporal y siguen desde la copia (variables `PETRI_SCRIPT_COPY` y `PETRI_REF`). Un script nuevo para corridas largas tiene que hacer lo mismo.
- Lo que las corridas leen además del script (el `.jar` del oráculo, el lanzador) también se copia a la carpeta de cada corrida.

## Paquetes

- `packages/engine`: TypeScript puro, sin DOM (`lib: ES2022`, `types: []`). Lo consume la app como código fuente (`exports: ./src/index.ts`), sin build.
- `packages/app`: React + Vite. Un Web Worker por cápsula. Importa el port por la subruta `@petri/engine/caiani` (sus nombres chocan con los de la Fase 0, que siguen en `src/index.ts`).
- `packages/data`: vacío (Fase 3).

## Motor (`packages/engine/src`)

**El port de Caiani** está en `caiani/` (exportado por la subruta `@petri/engine/caiani`); sus reglas y su verificación, en [reglas-caiani.md](reglas-caiani.md), [ledger-contratos.md](ledger-contratos.md) e [inicializacion.md](inicializacion.md). Lo que agregó P6:

| Archivo (`caiani/`) | Contenido |
|---|---|
| `sha256.ts`, `hash.ts` | SHA-256 en JS puro y `hashCaianiState` (el mismo recorrido que `test/support/state-hash.ts`): el mismo hash en Node, Chrome y Safari. |
| `serialize.ts`, `warm.ts` | Guardar y cargar el estado entre trimestres (sin el registro de flujos; números especiales con su ruta) y el archivo precalentado con sus controles. |
| `knobs.ts`, `capsule.ts`, `indicators.ts` | Perilla `phase0Stimulus` y su log, la cápsula de la app (`CaianiCapsule`) e indicadores y estado de los hogares para la vista. |
| `ledger.ts` (`FlowLog`) | Registro de flujos del período en columnas de arreglos tipados (2026-12-03): ~70 MiB en lugar de ~440 MiB por trimestre, con el mismo texto de hash que el arreglo de objetos de antes (`test/caiani-flowlog.test.ts`). |

**La Fase 0 y el tramo 1a** (registro; la app ya no los usa):

| Archivo | Contenido |
|---|---|
| `rng.ts` | PRNG xoshiro128** sembrado con splitmix32. Estado = 4 enteros de 32 bits, guardado dentro de `SimState`. |
| `money.ts` | `Cents` (enteros seguros) y helpers. Toda la plata va en centavos. |
| `ledger.ts` | Instrumentos, primitivas `transfer` / `issue` / `redeem`, `checkAgentsSfc`. Ver [sfc.md](sfc.md). |
| `flows.ts` | Flujos compuestos: pagos entre privados, pagos al y del Tesoro, adelantos del BCRA, y los flujos del crédito (préstamos, cancelación, intereses, castigos, financiamiento del BCRA al banco). Ver [sfc.md](sfc.md). |
| `state.ts` | Tipos del estado, `createInitialState`, `cloneState` (copia escrita a mano, sin `structuredClone`), `PHASE0_CONFIG` (500 hogares, la usa la app hasta el paso 1c.6) y `PHASE1_CONFIG` (2.000 hogares y 120 empresas, decisión del 2026-11-11). |
| `params.ts` | Parámetros del modelo, cada uno con su fuente o marcado como supuesto. |
| `model.ts` | Las reglas de la Fase 0 como **etapas** (`Stage`) de un tick, en `PHASE0_STAGES`. |
| `phase1.ts` | **Registro del enfoque anterior** (ver `cambio-de-enfoque.md`; se reemplaza por el port de Caiani). Reglas de la Fase 1, tramo 1a (R9 crédito, R13 banco, R12 quiebras y entrada, R11 capital), en `PHASE1_STAGES` y `makePhase1Stages(credit, experiments, dividends, market, capital)`. Reusa las etapas de la Fase 0 que no cambian. Necesita empresas de capital (`SimConfig.capitalFirms > 0`; van al final de la lista de empresas). |
| `step.ts` | `step(state, knobs, options)`: puro, clona, corre las etapas, avanza el reloj y verifica SFC. |
| `warmup.ts` | `createWarmState`: estado inicial + calentamiento. |
| `knobs.ts` | Perillas, log (`KnobChange`), validación. |
| `replay.ts` | `replay(seed, initialState, log, ticks, { onTick })`. |
| `hash.ts` | `hashState`: FNV-1a doble (64 bits) sobre `JSON.stringify(state)`. |
| `snapshot.ts` | Snapshot plano para la visual (hoy la app arma el suyo en el worker). |

### Convenciones del motor

- **Etapas, no fases.** Las sub-etapas de un tick se llaman `Stage` para no confundirlas con las fases del roadmap. Una regla nueva = una etapa nueva (o un cambio en una existente) en la lista ordenada.
- **Pureza.** `step` no modifica el estado que recibe. Las etapas mutan la copia y solo pueden usar el `Rng` que reciben como fuente de azar.
- **Dos relojes.** `tick` es el mes visible: vuelve a 0 al terminar el calentamiento y es el tick del log de perillas. `elapsedTicks` cuenta todos los meses desde la creación y no se reinicia. Lo que dependa de "¿es el primer mes de vida?" usa `elapsedTicks`.
- **Semántica del log.** Un cambio con `tick = t` se aplica antes de calcular el paso t → t+1. El log tiene que estar ordenado y cada `from` tiene que coincidir con el valor vigente (si no, `replay` falla: el log no corresponde a esa corrida).
- **`replay` no resiembra el PRNG.** Sigue con el estado del generador de `initialState` y exige que `seed === initialState.seed`. Resembrar después del calentamiento repetiría la misma secuencia de números.
- **Determinismo entre navegadores.** Prohibido en `src/`: `Math.random`, `Date`, `performance.now`, `crypto`, funciones trascendentales (`exp`, `log`, `pow`, `sqrt`, trigonométricas) y el operador `**`. Lo verifica `test/no-math-random.test.ts`. Los tests y scripts sí pueden usarlas.
- **Orden de iteración.** Los agentes se recorren por ID o en un orden mezclado con el `Rng`. Los `sort` tienen que tener desempate total (ej.: precio y después ID).
- **Agregar campos al estado cambia el hash.** Cualquier campo nuevo en `SimState` invalida los hashes de los archivos de corrida existentes: hay que subir la versión del formato (ver abajo).

## App (`packages/app/src`)

Desde P6 (2026-12-03) la app corre el **port de Caiani**; la de la Fase 0 está en la etiqueta de git `fase0-app` (commit `8f77726`). El código de la Fase 0 sigue en el motor como registro (`model.ts`, `phase1.ts`, informes `report:fase0` y `report:fase1`).

- **Cápsulas precalentadas.** Las dos arrancan del estado del trimestre 200 de la semilla 1 (`public/warm/caiani-s1-t200.json.gz`, en git; formato en `caiani/warm.ts`): el de las réplicas de P5, verificado por su hash (`58a8c2cb…`). Al cargar, el worker controla `storedHash` (hash de lo guardado: el estado sin el registro de flujos del tick 200, que el tick 201 vacía antes de leer nada). Solo la semilla 1 en la v1.
- **Un worker por cápsula** (`worker/caiani.worker.ts`, protocolo en `worker/caianiProtocol.ts`), con la lógica en el motor (`caiani/capsule.ts`, `CaianiCapsule`, testeable en Node). El worker es la **fuente de verdad del log**: un cambio pedido cuando la cápsula terminó el tick t queda con `tick = t + 1` (se aplica antes del tick t + 1, como `knobs.tsv` de P5). Todo pedido lleva `requestId` y recibe una sola respuesta final (`ready`, `batch`, `run` o `error`); durante una importación, además, un `progress` por trimestre.
- **Perilla** (solo en B, solo de ida en la v1): `phase0Stimulus`, empleo público +20% financiado por el BC (G1 + F-b; `caiani/knobs.ts`).
- **Lockstep** (`capsule/caianiCoordinator.ts`): se pide un trimestre a A y a B y no se pide el siguiente hasta que respondieron las dos. La pausa actúa al terminar el trimestre en curso. Velocidad = espera entre trimestres (máxima, 1 s o 3 s). **Pausa automática** en un trimestre (por defecto el 400, el largo de las réplicas). Las respuestas de una época anterior (antes de reiniciar o importar) se descartan; React en desarrollo monta la app dos veces, y el coordinador descartado no informa errores (`disposed`).
- **Snapshot por trimestre:** indicadores (`caiani/indicators.ts`, calculados después del evento 37 como las réplicas: precio medio de consumo, desempleo, salario medio de los ocupados / precio, PBI real como `analyze_baseline.py`) y un byte por hogar para la grilla (privado, público, desocupado; `HOUSEHOLD_STATUS`), transferible. La inflación interanual (P_t / P_t−4 − 1) se calcula en la vista; no entra al motor ni al hash.
- **Grilla**: Canvas 2D, los 8.000 hogares en el orden de creación (PixiJS en la Fase 5). **Gráficos**: uPlot, A y B superpuestos, con la historia 1–200 del archivo precalentado.
- **Solo en desarrollo:** `window.__petri` (el coordinador, para los scripts de prueba) y `?verify=<url>&report=<etiqueta>&blank=1` (importa una corrida al cargar, manda el resultado al servidor del arnés y libera la pestaña).
- **Arnés de medición** (`bench.html`, `src/bench/`; no es la app): corre el port desde el archivo en workers y mide ms por trimestre y por evento, hashes y memoria (P6, pasos 3 y 6b). En Safari necesita la pantalla encendida: Safari congela las páginas que no se ven, y `caffeinate -d` no enciende una pantalla ya apagada (2026-12-04).

## Archivo de corrida (`run/caianiRunFile.ts`), versión 3

```json
{
  "format": "petri-run", "version": 3, "model": "caiani2016", "seed": 1,
  "start": { "warmFile": "caiani-s1-t200", "tick": 200, "storedHash": "7a9d…", "hash200": "58a8…" },
  "capsules": [
    { "id": "A", "log": [], "ticks": 400, "finalStateHash": "37570be9…" },
    { "id": "B", "log": [{ "tick": 201, "knob": "phase0Stimulus", "from": false, "to": true }],
      "ticks": 400, "finalStateHash": "5183adc8…" }
  ]
}
```

- `ticks`: último trimestre terminado (ronda de JMAB, absoluta). Un cambio del log con `tick = t` se aplica antes del tick t.
- `finalStateHash`: hash del estado entero (`hashCaianiState`, SHA-256 en JS puro; el mismo que el `state-hash` de las réplicas).
- Al importar, cada cápsula arranca del estado precalentado (no rehace los 200 trimestres), aplica el log hasta `ticks` y compara el hash: "Reproducción verificada ✓" o el detalle de la diferencia. `start.storedHash` tiene que ser el del archivo precalentado de la app.
- Las corridas de la Fase 0 (versiones 1 y 2) se rechazan con un mensaje que apunta a la etiqueta `fase0-app`.

## Licencia y avisos

Petri es **GPL-3.0-or-later** (decisión de Nico, 2026-11-12; motivos en `plan-port-caiani.md`, sección 8). Texto en `LICENSE`; avisos de terceros en `NOTICE`.

**Todo archivo que porte código de JMAB o del modelo Benchmark lleva este encabezado** (con las clases de origen que correspondan):

```ts
/*
 * Petri — Copyright (C) 2026 Nicolas Picotto
 * SPDX-License-Identifier: GPL-3.0-or-later
 *
 * Traducción a TypeScript, MODIFICADA, de código de:
 *   JMAB / modelo Benchmark — Copyright (C) 2013 Alessandro Caiani and Antoine Godin
 *   (GNU GPL v3 o posterior). https://github.com/S120/jmab, https://github.com/S120/benchmark
 * Clases de origen: jmab.strategies.AdaptiveMarkUpOnAC (referencia: benchmarkModel.jar del paper).
 * Modificaciones: ver docs/ (cada diferencia con el original está documentada como adaptación).
 */
```

Los archivos propios de Petri no necesitan encabezado (los cubre `LICENSE`).

## Cómo se verificó lo que no cubren los tests

- **Port en el navegador (P6, 2026-12-02 y 03):** A y B, semilla 1, la perilla de B antes del 201, corridos en la app hasta el 400 en Chrome dan los hashes finales de P5; el archivo exportado en Chrome, importado en Safari, queda verificado. Los hashes del estado en los ticks 201, 202, 210 y 220 son iguales en Node, JavaScriptCore (`jsc`, `reference/tools/p6-jsc-check.sh`), Chrome y Safari. Detalle en [pendientes.md](pendientes.md), "P6".

- **Entre motores JS (Fase 0)**: se empaquetó el motor con esbuild y se corrió la misma corrida en Node (V8, el de Chrome) y en JavaScriptCore (el de Safari; en macOS está en `/System/Library/Frameworks/JavaScriptCore.framework/Versions/A/Helpers/jsc`). Los hashes coincidieron, incluido un archivo exportado desde Chrome. Nico verificó en Safari la importación de un archivo v1 exportado en Chrome.
- **Interfaz de punta a punta (Fase 0; el script quedó en la etiqueta `fase0-app`)**: `packages/app/scripts/e2e-cdp.mjs` levanta Chrome headless y lo maneja vía el protocolo DevTools: Play, mover una perilla de B, exportar, reset, importar y leer el cartel de verificación. Con `pnpm dev` corriendo: `pnpm --filter @petri/app e2e` (opciones `--url`, `--chrome`, `--extra-import <archivo>`). Sale con código 1 si la reproducción no verifica o hay errores en la consola. No usar `--virtual-time-budget`: la app pide cuadros sin parar y Chrome nunca termina.
