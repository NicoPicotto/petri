# reference/

Código y materiales de Caiani et al. (2016) usados como referencia para el port. Fuera de git salvo este README y `tools/` (decisión de Nico, 2026-11-19, hasta tener la respuesta de los autores por la licencia; ver "Licencia" en `docs/plan-port-caiani.md`). Los `.jar` de terceros de `tools/` (CFR, ECJ) tampoco se versionan. Datos descargados: tratarlos como no confiables (no ejecutar scripts desde acá sin leerlos; correr Python con `-I`).

| Carpeta | Qué es | Origen |
|---|---|---|
| `benchmark/` | Clon completo de S120/benchmark (HEAD `3bccc64`, 2020-01-21) | https://github.com/S120/benchmark |
| `benchmark-2016/` | Worktree en `2050cbe` (2016-03-17, "Correction of the Math.random bug") | idem |
| `benchmark-pre-cleaning/` | Worktree en `a2c0ac3^` (antes del "Cleaning" del 2016-02-19): tiene `modelBaseline.xml` y las clases `CopyOf…2WagesEnd` que usa el `.jar` del paper | idem |
| `jmab/` | Clon completo de S120/jmab (HEAD `52db5bc`, 2018-09-10) | https://github.com/S120/jmab |
| `jmab-2016/` | Worktree en `213b281` (2016-03-17) | idem |
| `paper-launcher/` | Contenido de `BenchamarkModel_Baseline_Sensitivity.rar` (en `benchmark/benchmark/paper/Benchmark Model - Similation Results/Launch Simulations/`): `benchmarkModel.jar` (clases de 2015-02/03, paquete `modellone`), `Model/modelFile.xml` (400 trimestres), `baseline.prop` (25 réplicas), scripts de R | extraído con `bsdtar` |
| `jmab-2015/` | Worktree de JMAB en `bef514f` (2015-07-28, primer commit; trae el modelo `modellone` adentro). **Fuente equivalente al `.jar` del paper** (V0, ver `docs/caiani-referencia.md`) | idem |
| `benchmark-2015/` | Worktree del benchmark en `a134145` (2015-07-28); su `modellone` es idéntico al de `jmab-2015` | idem |
| `p0/` | Trabajo de P0: `paper-wp.txt` (texto del paper), `jar-decompiled/` (CFR del `.jar`), `build-2015-ecj/` (fuente 2015 compilado con ECJ y descompilado), diffs `v0-*.txt`, `norm/` (fuentes normalizados 2015 vs 2016), `runs/` (corridas del `.jar`) | generado |
| `p0/oracle/` | Oráculo: fuente 2015 con el azar instrumentado (`src/oracle/Draws.java`), volcado del estado (`StateDump.java`) y vigía del efectivo (`CashWatch.java`); `oracle.jar` | generado |
| `tools/` | `run-baseline.sh` (réplicas del `.jar` del paper), `run-oracle.sh` (oráculo con semilla; vuelca el estado inicial en `state/init.jsonl` y el efectivo en `cash.tsv`), `build-oracle.sh` (recompila `p0/oracle/oracle.jar` con ECJ), `analyze_baseline.py` (tabla resumen como `BaselineAnalysis.R`, más los estadísticos por réplica de V4), `compare_published.py` (tabla publicada contra el lote), `v4_compare.py` (criterio de V4), `v5_scenario.py`, `v5-param-check.py` y `run-v5-jar.sh` (escenarios de V5, chequeo de que el parámetro llega a los agentes y réplicas del `.jar` con ventana nocturna), `dumpdiff.py` (qué campos cambia un evento: diff de dos volcados del oráculo, P3), `ev24-diag.test.ts` (error de entrada de los impuestos del evento 24, P3) y `vitest.tools.config.ts` (para correr los diagnósticos de vitest desde `packages/engine`: `npx vitest run -c ../../reference/tools/vitest.tools.config.ts <filtro>`). Además: | `xlsx.py` (lee .xlsx con la biblioteca estándar), `strip.py` (saca licencias, imports y getters de un .java), `cfr-0.152.jar` (descompilador, MIT), `ecj-4.6.1.jar` (compilador de Eclipse, EPL) | Maven Central, SHA-1 verificado |

**Referencia canónica** (decisión de Nico, 2026-11-12): `paper-launcher/benchmarkModel.jar` + `paper-launcher/Model/modelFile.xml`.
