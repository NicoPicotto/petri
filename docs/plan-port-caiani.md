# Plan del port de Caiani et al. (2016)

Estado al 2026-11-12. Plan aprobado por Nico el 2026-11-12 (las siete decisiones de la sección 6). Motivos del cambio de enfoque: [cambio-de-enfoque.md](cambio-de-enfoque.md).

Todo lo que se afirma acá sobre las reglas de Caiani sale del **código**. El PDF del paper todavía no se leyó entero (faltaba `poppler`): la comparación paper ↔ código es parte de P0.

## 0. Qué es "el código de Caiani"

Hay tres versiones distintas, y no son iguales:

| Versión | Dónde | Qué es |
|---|---|---|
| **`.jar` del paper (referencia canónica)** | `reference/paper-launcher/benchmarkModel.jar` + `Model/modelFile.xml` | Archivo de lanzamiento que acompaña al paper (`BenchamarkModel_Baseline_Sensitivity.rar`, dentro de `S120/benchmark`). Clases compiladas en febrero–marzo de 2015, paquete `modellone`, firmas `CopyOf…2WagesEnd`. Corre **400 trimestres**, **25 réplicas** (`baseline.prop`). Es lo único que produjo las tablas publicadas. **No está en la historia de git** (que empieza en julio de 2015). |
| git 2016 | `reference/benchmark-pre-cleaning` (`a2c0ac3^`), `reference/benchmark-2016` (`2050cbe`), `reference/jmab-2016` (`213b281`) | El fuente legible más cercano. `modelBaseline.xml` se renombró a `modelBenchmark_full.xml` el 2016-02-19 ("Cleaning"); el encabezado del XML que dice *"Innovation, Demand, and Finance…"* es un comentario viejo. |
| git HEAD | `reference/benchmark` (2020), `reference/jmab` (2018) | Con cambios posteriores: PRNG (2017), corrección de la condición de obsolescencia del capital (sin efecto sin I+D), estrategias nuevas. **No usar como referencia del port.** |

**Decisión (Nico, 2026-11-12):** la referencia canónica es el `.jar` del paper. El fuente de git sirve para leerlo; toda diferencia entre el `.jar` descompilado y el fuente se documenta (P0).

**Resultado de V0 (2026-11-12):** el fuente equivalente al `.jar` es el primer commit de JMAB, `bef514f` (julio de 2015, trae `modellone` adentro), copiado en `reference/jmab-2015`. Las diferencias con el `.jar` no cambian el comportamiento. **El port se lee de ahí, no del código de 2016.** Detalle en [caiani-referencia.md](caiani-referencia.md).

`model/mainBaseline.xml`, la ruta que citaban CLAUDE.md y `cambio-de-enfoque.md`, **no existe en HEAD** (ver arriba).

## 1. Hallazgos que corrigen supuestos nuestros

1. **Quiebra de empresas por iliquidez, no por patrimonio.** En el código (las tres versiones), una empresa quiebra cuando no puede pagar **salarios**, el **servicio de la deuda** o los **impuestos**. El chequeo `patrimonio < 0` existe solo para los **bancos** (`Bank.determineBankruptcy`). El paper coincide: la sec. 2.1 dice *"firms may default when they run out of liquidity to pay wages or to honor the debt service while banks default if their net wealth turns negative"*; la frase general de la sec. 3.3 (*"run out of liquidity or … net-wealth turns negative"*) es ambigua (corregido el 2026-11-12 al leer el paper; ver [caiani-referencia.md](caiani-referencia.md)). Nuestra R12 decía "fiel a Caiani en el disparador": era falso.
2. **La empresa quebrada no sale.** La liquidez se reparte entre los bancos acreedores; los hogares (como dueños, en proporción a su riqueza) pagan a los bancos hasta el 50% del valor del capital (`haircut`); el resto es pérdida del banco. La empresa sigue con su capital: la población de empresas es fija (`NoEntryPopulationHandler`; `dead = true` está comentado).
3. **La tasa de los préstamos no depende del riesgo de la empresa.** `Bank.getInterestRate` devuelve `max(tasa del banco, tasa de bonos)`; el premio por empresa está comentado. El riesgo entra por el racionamiento (rendimiento esperado con probabilidad de default logística).
4. **La I+D está apagada en el escenario base** (`researchShare = 0`): no se porta. Hay que verificar que sus eventos no consuman números aleatorios (importa para V3).
5. **El PRNG de Caiani se siembra con la fecha** (`MersenneTwister64(new Date())`): sus corridas no son reproducibles. Igual nunca se iba a poder igualar número a número (otro generador).
6. **Dividendos a todos los hogares**, en proporción a su riqueza, cada trimestre (no a un dueño).

## 2. Mapa de reglas

| Petri (enfoque anterior) | Caiani (clase activa en la configuración del paper) | Destino |
|---|---|---|
| R1 precio y cantidad (CATS) | Producción = ventas esperadas + 10% de inventario objetivo − inventario (`TargetExpectedInventoriesOutputStrategy`). Precio = margen sobre el costo laboral unitario esperado; el margen sube o baja con un paso \|N(0; 0,0094)\| según inventario/ventas contra 0,1 (`AdaptiveMarkUpOnAC`) | Se reemplaza. Traslada costos a precios |
| R2 salarios (sin fuente) | Salario de reserva por hogar: si estuvo desocupado más de 0,49 de los últimos 4 trimestres, baja; si está ocupado y el desempleo agregado es ≤ 8%, sube; paso \|N(0; 0,0094)\| (`AdaptiveWageStrategy`). Así lo describe el paper; el código lo invierte para los desocupados (cuenta trimestres ocupado): ver [reglas-caiani.md](reglas-caiani.md), sec. 12 | Se reemplaza. Un salario por trabajador, no por empresa |
| R3 demanda de trabajo | Trabajadores según producción y añadas de capital (Leontief, relación capital/trabajo 6,4), rotación al azar del 5%, despido del excedente | Se reemplaza |
| R4 mercado de trabajo | La empresa toma a los más baratos de una muestra de 10 (`SelectCheapestWorkerStrategy`); el gobierno contrata 1.360 al azar | Se reemplaza |
| R5 consumo (SIMEX) | C real = 0,385808·YD/pᵉ + 0,25·riqueza/pᵉ (`ConsumptionFixedPropensitiesOOIWWithPersistency`, persistencia 0) | Se reemplaza |
| R6 mercado de bienes (fidelidad) | Más barato de 5; cambia con probabilidad 1 − e^{λ(p′−p)/p′}, λ = ln 2 / 0,2 (`CheapestGoodSupplierWithSwitching`) | Se reemplaza |
| R7 dividendos (anual, un dueño) | 90% de la ganancia neta positiva, cada trimestre, si alcanzan los depósitos; a todos los hogares según su riqueza; bancos 60% | Se reemplaza. El esquema anual de la Ley 19.550 queda como candidato a extensión |
| R8 Tesoro | 1.360 empleados públicos (rotación 5%, corregido en P2; arrancan en 0 y se contratan en el tick 1), seguro de desempleo = 40% del salario medio, impuesto 18% a ingresos y ganancias, déficit con bonos a 1 trimestre; los bancos compran, el banco central compra el resto; las ganancias del BC van al gobierno (`GovernmentAntiCyclical`) | Se reemplaza. La perilla `s` y la emisión se reformulan como extensión |
| R9 crédito | Demanda = salarios + inversión + servicio de la deuda + impuestos y dividendos esperados − ventas esperadas + colchón de una masa salarial; se usan primero los depósitos (`PeckingOrderTheory`); préstamos a 20 trimestres; banco más barato de 3, con cambio | Se reemplaza |
| R10 inversión | g = 0,01·(OCF/K − 0,043448)/0,043448 + 0,02·(uso − 0,8)/0,8 (`InvestmentCapacityOperatingCashFlowExpected`); proveedor de 5 por calidad-precio | Se vuelve a verificar contra el `.jar` |
| R11 capital | Añadas con vida y amortización de 20 trimestres; el sector de capital produce solo con trabajo, inventario objetivo 10%, margen adaptativo 0,075 | Se reemplaza |
| R12 quiebras y entrada | Ver hallazgos 1 y 2 | Se reemplaza |
| R13 banco | 10 bancos. Tasa de préstamos adaptativa según el ratio de capital contra el promedio; tasa de depósitos según la liquidez; oferta por rendimiento esperado con probabilidad logística (aversión al riesgo 3,922 para consumo y 21,513 para capital), recortando el pedido de a 1% (`ExpectedReturnCreditSupply`, `DeterministicLogisticCashFlowComputer`); Basilea (6%), adelantos del BC a 0,005; quiebra con patrimonio < 0 → rescate con quita a los depositantes hasta el ratio promedio + U(0; 0,1) (`BankBankruptcyBailoutCAR`) | Se reemplaza |
| Expectativas | Adaptativas, λ = 0,25 (`SimpleAdaptiveExpectation`) | Se mantiene |

**Se descarta:** `PHASE1_INITIAL`, las variantes experimentales (`Phase1Experiments`), la base de pleno empleo de R8, el dueño único, la métrica de zombis. `model.ts` y `phase1.ts` quedan como registro hasta que el port pase sus criterios; la app siguió con la Fase 0 hasta P6 (desde el 2026-12-03 corre el port).

## 3. Infraestructura

**Se reutiliza tal cual:** `rng`, `step` y las etapas, `warmup`, perillas/log/`replay`, `hash`, `detmath` y `creditRisk` (logística, `expNeg`), los tests de infraestructura, la app (workers, lockstep, grilla), las métricas de `cambio-de-enfoque.md`.

**Se adapta:**
- **Ledger con contratos bilaterales** (diseño detallado: [ledger-contratos.md](ledger-contratos.md)). Hoy las posiciones son agregadas por agente y no dicen en qué banco está un depósito. Con 10 bancos: depósitos, préstamos (con tasa, plazo, edad y cuota), bonos y reservas son contratos (tenedor, emisor, monto). Un pago entre clientes de bancos distintos mueve reservas (como en JMAB). Las primitivas `issue`/`transfer`/`redeem` y `checkSfc` se conservan, a nivel de contrato.
- **Escala monetaria.** Caiani usa `double`: salario 5 por trimestre, precio 1,03. En centavos, el paso del margen (~0,3 centavos) se redondea a cero. Propuesta: precios, tasas y expectativas en `double` (deterministas con las cuatro operaciones), saldos enteros en una unidad mucho más chica (p. ej. 1 unidad de Caiani = 10⁶), verificando el techo de `MAX_SAFE_INTEGER`. A decidir en P1.
- **Normal plegada determinista.** Propuesta: tabla precalculada de la inversa de la normal con interpolación (o ziggurat con `expNeg`), documentada como adaptación y con test de momentos. Lo demás: `pow` con exponente entero → multiplicaciones; `log` en `thresholdMean` → constante precalculada; `exp` → `detmath`.
- **Archivo de corrida v3** (cambian el estado y el período).

**Nuevo:**
- **Invariante de flujos:** matriz de transacciones por tick (filas suman cero) y Δstock = flujo (Caiani: `TFMComputer`).
- **Módulo propio para el port**, separado de `phase0`/`phase1`.
- **Arnés del oráculo** (V3), fuera del motor.

## 4. Verificación

- **V0, referencia.** Descompilar el `.jar` y compararlo con el fuente de git (`benchmark-pre-cleaning` + `jmab-2016`). Documentar cada diferencia y las correcciones posteriores: expectativas (dic. 2015, según los autores no afecta a `SimpleAdaptiveExpectation`), `Collections.shuffle` y `Math.random` (mar. 2016), PRNG (jun. 2017), obsolescencia (2017). Leer el paper entero y anotar sus diferencias con el código.
- **V1, condiciones iniciales.** Portar `SFCSSMacroAgentInitialiser`; el balance del período 0 igual al de Java salvo redondeo.
- **V2, regla por regla.** Ecuación y línea de JMAB al lado del código; test calculado a mano (patrón de `test/rules-by-hand.test.ts`).
- **V3, oráculo con trazas.** JMAB instrumentado con semilla fija vuelca el estado y la secuencia de números aleatorios consumidos. El port recibe ese estado y un `Rng` que devuelve esa secuencia, calcula el tick siguiente y se compara etapa por etapa. **Tolerancias (decisión de Nico, 2026-11-13; reemplazan el 1e-9 relativo original, que con saldos en µ no se puede cumplir):** montos, unos pocos µ (tantos como redondeos tocaron esa cuenta en el tick); `double` calculados a partir de montos, 1e-6 relativo; `double` que no dependen de montos (expectativas de precios, márgenes), 1e-9 relativo. **Una decisión discreta que se da vuelta** (un umbral, la elección del más barato) por una diferencia dentro de la tolerancia no es falla: **se cuenta y se informa en cada corrida de V3** (pedido de Nico), con el lugar, el tick y las dos diferencias. De a un tick, desde estados en t = 1, 50, 200 y 399 (en trayectorias largas es esperable que algún umbral se dé vuelta). Obliga a respetar el orden de eventos y de sorteos de JMAB.
- **V4, reproducción estadística.** 100 réplicas × 400 trimestres por lado; se descartan las que colapsan (desempleo > 80%, como su script); filtro HP λ = 1600; últimos 100 trimestres (`startRound = simRounds − 100` en `BaselineAnalysis.R`).

  **Objetivo: la distribución del `.jar` del paper** (decisión de Nico, 2026-11-12: si las réplicas confirmaban la diferencia con la tabla publicada, "manda el código"). Se confirmó con 25 réplicas y se reconfirmó con 100 (detalle en [caiani-referencia.md](caiani-referencia.md), "Lote de 25 réplicas" y "Lote de 100 réplicas"). Archivo de referencia: `reference/p0/runs/resumen-100.json` (promedio de la tendencia en la ventana, por réplica).

  | Indicador | `.jar`: media de 100 réplicas (desvío entre réplicas) | Tabla publicada ("Summary Baseline", solo como registro) |
  |---|---|---|
  | PBI real | 36.947 (78) | 36.760 |
  | Desempleo | 7,52% (0,10) | 7,84% |
  | Inversión real | 6.908 (54) | 6.962 |
  | Consumo real | 30.039 (95) | 29.790 |
  | Inflación de bienes de consumo | 0,532% trimestral (0,022) | 0,4245% |
  | Inflación de bienes de capital | 0,572% trimestral (0,021) | 0,4607% |
  | Crecimiento del ingreso neto | 0,536% trimestral (0,021) | 0,4231% |
  | Apalancamiento de los bancos | 5,51 (0,75) | 5,049 |
  | Apalancamiento de las empresas de consumo | 0,831 (0,017) | 0,7456 |

  Más la volatilidad del ciclo y las correlaciones, también calculadas sobre las réplicas del `.jar` (las de `Summary Correlation Analysis Baseline.xlsx` quedan como registro).

  **Criterio de V4 (acordado con Nico el 2026-11-12, escrito antes de cualquier resultado del port).** Implementado en `reference/tools/v4_compare.py`; los estadísticos por réplica salen de `reference/tools/analyze_baseline.py`, con las mismas definiciones que `BaselineAnalysis.R`.
  - **Unidad de comparación:** un valor por réplica y por estadístico. Las réplicas del port usan semillas distintas entre sí, con la misma regla de descarte (desempleo > 0,8). El `.jar` no tuvo ninguna caída en 100; cualquier caída del port se investiga.
  - **Estadísticos (34 por réplica):**
    - los 9 promedios de la tendencia en la ventana (tabla de arriba);
    - los 9 desvíos del ciclo relativo a la tendencia en la ventana (`cycSD:`, lo que la fila "Standard Deviation Cycle" promedia);
    - los momentos del ciclo de toda la corrida, como en el análisis de correlaciones de `BaselineAnalysis.R` (ciclo HP de log PBI, log inversión, log consumo y desempleo en nivel; estimadores de `acf`/`ccf` de R):
      - volatilidad relativa al PBI de la inversión, el consumo y el desempleo;
      - correlaciones cruzadas con el PBI en los rezagos −1, 0 y +1;
      - autocorrelación de rezago 1 de las cuatro series.
  - **Medias:** prueba t de **Welch** (varianzas distintas). Tamaño: |media del port − media del `.jar`| < **0,5 desvíos entre réplicas del `.jar`**.
  - **Dispersión entre réplicas** (los 9 promedios de la tendencia): prueba de **Brown–Forsythe**, que es robusta a la falta de normalidad. Tamaño: |desvío del port − desvío del `.jar`| < 0,5 desvíos del `.jar`.
  - **Comparaciones múltiples:** corrección de **Holm** sobre la familia completa (34 pruebas de medias + 9 de dispersión = 43), con nivel conjunto **1%**.
  - **Un estadístico pasa** si Holm no rechaza **y** se cumple el tamaño.
  - **Resultado:**
    - 0 fallas: V4 cumplido;
    - **1 falla aislada: se investiga antes de concluir que hay un error** (se mira la regla que más pesa en ese estadístico, con V3 si hace falta);
    - 2 o más: hay una discrepancia, que se localiza con V3.
  - **Calibración (2026-11-12).** La condición de tamaño se evalúa sobre la diferencia observada, así que depende del número de réplicas. Con n réplicas por lado, la diferencia de medias entre dos lotes del mismo modelo tiene un desvío de s·√(2/n).
    - Con n = 25, cada estadístico falla por azar con probabilidad P(|Z| > 1,77) ≈ 8%: un port perfecto pasaría sin fallas solo ~6% de las veces.
    - Prueba empírica (`v4_compare.py --split`, el `.jar` contra sí mismo, 12 réplicas contra 13): 13 fallas de 43, todas por tamaño; Holm no rechazó ninguna.
    - Con **100 réplicas por lado** (las que dice el paper), la probabilidad de falla por azar en cada estadístico de medias es ~0,04%, y un port perfecto pasa ~99% de las veces.
    - **Decisión (Nico, 2026-11-12): 100 réplicas del `.jar` y 100 del port.** La tabla de arriba ya es la de las 100 del `.jar` (2026-11-13).
    - Prueba empírica con las 100 (`v4_compare.py --split`, 50 contra 50): **0 fallas de 43**; el tamaño más grande fue 0,34 desvíos (ccf+1 de la inversión). Con 100 contra 100 el margen es mayor todavía.
- **Resultado de V4 (2026-11-19): cumplido** (Nico). 100 réplicas del port (94 de las semillas 1–100 y los reemplazos 101–106 de las 6 que alcanzan una rama del base que no se porta; reglas-caiani.md, sec. 1) contra las 100 del `.jar`: 1 falla en 43, `cycSD:netIncomeGrowth`, por tamaño (1,05; Welch p = 0,37). Se investigó como pide el criterio: es un artefacto del estadístico en una réplica (tendencia HP de la tasa cerca de 0 al borde de la ventana; el mismo mecanismo aparece en el `.jar`; sin diferencia con medidas robustas). Con las 94 originales, lo mismo. Salidas: `reference/p0/runs/v4-compare-100.txt`, `v4-compare-94.txt`; detalle en pendientes.md.
- **V5, sensibilidades.** No se corrió en P4 (P4 se cerró con V4). **Decisión de Nico (2026-11-19): se corre en P5, port contra `.jar`, con el criterio fijado antes de correr.** Los experimentos del paper (sec. 5.3 y cuadro 3): aversión al riesgo de los bancos (ςc, ςk), pesos de la inversión (γ1, γ2) y depósitos precautorios (σ).

  **Criterio de V5 (fijado con Nico el 2026-11-20, antes de cualquier corrida de V5).** Tamaño elegido por Nico el 2026-11-20 (opción b); el resto, aprobado el 2026-11-19.
  - **Escenarios (10):** los extremos de cada barrido, un parámetro por vez; el resto, como el base (`Model/modelFile.xml` del lanzador del paper).

    | Escenario | Parámetro (bean y línea de `modelFile.xml`) | Base | Valores |
    |---|---|---|---|
    | ςc | `bankPrototype.riskAversionC` (2286) | 3,922445 | 1 y 8 (`sensitivity.prop`, 1:1:8; el cuadro 3 dice 1:1:10: manda el código, [caiani-referencia.md](caiani-referencia.md)) |
    | ςk | `bankPrototype.riskAversionK` (2287) | 21,513347 | 5 y 40 |
    | γ1 | `consumptionInvestmentStrategy.cashFlowRateWeight` (2128) | 0,01 | 0 y 0,04 |
    | γ2 | `consumptionInvestmentStrategy.capacityWeight` (2127) | 0,02 | 0 y 0,04 |
    | σ (escenarios `sc05`, `sc15`) | `consumptionFirmPrototype.shareOfExpIncomeAsDeposit` (2013), **solo las empresas de consumo** (enmienda 2) | 1 | 0,5 y 1,5 |

    σ no cambia los stocks de partida en JMAB: el inicializador no lo lee (caiani-referencia.md).
    En el port, cada escenario cambia el parámetro de `RuleParams` que corresponde a esa línea del XML (`v5_scenario.py --port`: `riskAversionC`, `riskAversionK`, `investmentCashFlowWeight`, `investmentCapacityWeight`, `shareOfExpIncomeAsDepositConsumption`); lo verifica `reference/tools/v5-port-scenario.test.ts`.
  - **Réplicas:** **50 por lado y por escenario**, de 400 trimestres. `.jar`: el lanzador del paper sin semilla fija, como en V4. Port: semillas 1, 2, … en cada escenario.
  - **Estadísticos:** por réplica, los 9 promedios de la tendencia de V4 (filtro HP λ = 1600, últimos 100 trimestres, `analyze_baseline.py`); por escenario, la fracción de colapsos.
  - **Colapsos** (desempleo > 0,8, como `BaselineAnalysis.R` y `SensitivityExperimentAnalysis.R`): se descartan en los dos lados, sin reemplazo; su fracción se compara con la prueba exacta de **Fisher**. **Modificado por la enmienda 3** (abajo): se descartan también las réplicas con el evento numérico, y Fisher compara la frecuencia del evento.
  - **Pruebas:** **Welch** por escenario y estadístico (90) y Fisher por escenario (10); **Holm al 1%** sobre las 100 (101 con la enmienda 3 y 92 con la aclaración del 2026-11-29, abajo).
  - **Tamaño:** |media del port − media del `.jar`| < **0,7 desvíos entre réplicas del `.jar` en el escenario**.
  - **Un estadístico pasa** si Holm no rechaza **y** se cumple el tamaño (los colapsos, solo Holm).
  - **Resultado,** como en V4:
    - 0 fallas: V5 cumplido;
    - 1 falla aislada: se investiga antes de concluir que hay un error;
    - 2 o más: hay una discrepancia, que se localiza con V3.
  - **Cortes del port:** la rama del base que no se porta (depósito de hogar negativo al cerrar el evento 20 o 21; reglas-caiani.md, sec. 1) se reemplaza con la semilla siguiente del escenario (51, 52, …), como en V4; con más de 3 reemplazos en un escenario, se para y se consulta. Cualquier otro error: se para.
  - **Lo que se sabe de antemano** (`reference/p0/runs/v5-size-calc.txt`):
    - falla por azar ~0,1% por estadístico y ~9% en las 90;
    - detecta con 80% de probabilidad una diferencia real de 0,87 desvíos.
    - El `.jar` contra sí mismo solo informa la tasa de falsas fallas; no se usa para ajustar el umbral (Nico).
  - **Orden:** primero las 25 primeras réplicas del `.jar` por escenario, de noche y sin nada en paralelo (Nico, 2026-11-20); después las otras 25; el port, después del `.jar` y nunca en paralelo con él.
  - **Enmienda 1 (Nico, 2026-11-21; reemplazada por la enmienda 3 el 2026-11-24):** trimestre de colapso (desempleo > 0,8) en γ1 = 0, con Welch y tamaño < 0,7 desvíos; Holm sobre 101. Antes de correr el port en γ1 = 0, vigilancia con el oráculo en 3 semillas (hecha: `reference/p0/runs/oracle/v5-g1w`).
  - **Enmienda 3 (Nico, 2026-11-24): eventos numéricos. Reemplaza la enmienda 1.**
    - **Motivo:** los "colapsos" del `.jar` (desempleo > 0,8) son fallas numéricas. En las 50 réplicas de γ1 = 0 y en los 7 colapsos de los otros escenarios, los reportes agregados se vuelven no finitos antes de que el desempleo pase de 0,8 (`reference/p0/runs/v5-jar/resumen/colapsos-nan.txt`; vigilancia del oráculo en γ1 = 0, `oracle/v5-g1w`). Mecanismo identificado: el rescate de un banco (evento 28, `BankBankruptcyBailoutCAR`) toma el ratio de capital ±∞ de otro banco sin préstamos y da un objetivo ±∞ y depósitos ±∞. El port no lo reproduce: por la adaptación del 2026-11-18 promedia solo los ratios finitos. El criterio anterior descartaba solo del lado del `.jar`.
    - **Evento:** el rescate de un banco cuando algún otro banco tiene ratio no finito.
      - Port: `bailoutNonFiniteRatios` > 0. Trimestre del evento: el primero en que el contador deja de ser 0 (`port-v4.test.ts` lo anota en `run.log`: "primer rescate con ratios no finitos en el tick T").
      - `.jar`: el primer trimestre con algún reporte agregado no finito (`reference/tools/jar-collapse-nan.py`, conjunto AGG).
      - **Limitación:** 4 réplicas del `.jar` (γ1 = 0,04 réplicas 11 y 35, γ2 = 0,04 réplica 25, σ = 0,5 réplica 45) tienen agregados no finitos sin un banco con ratio infinito antes. Su origen no se identificó con los reportes del `.jar`. Cuentan como evento.
    - **Descarte:** las réplicas con el evento se descartan de las medias en los dos lados, la corrida entera.
    - **Colapso sin falla numérica** (desempleo > 0,8 sin el evento): se descarta de las medias en los dos lados, como antes, y se informa aparte.
    - **Fisher** compara, por escenario, la frecuencia del evento (réplicas con evento sobre réplicas), no la del desempleo > 0,8.
    - **γ1 = 0:** Welch, y tamaño < 0,7 desvíos del `.jar`, sobre el trimestre del evento.
      - Port: el trimestre del primer rescate con ratios no finitos.
      - `.jar`: el trimestre del primer agregado no finito, menos el desfasaje medido con el oráculo: **0 trimestres, constante** (γ1 = 0, semillas 1–3: rescate y primer agregado no finito en los ticks 230, 238 y 247; confirmado en la vigilancia de ςk = 40, semilla 34: los dos en el 309).
      - Las réplicas sin evento en 400 trimestres entran solo en Fisher.
    - **Familia:** Holm al 1% sobre 101 pruebas (90 Welch, 10 Fisher y la de γ1 = 0). **Pasa a 92 por la aclaración del 2026-11-29** (abajo).
    - **Aclaración del criterio (Nico, 2026-11-29, antes de ver resultados de V5): γ1 = 0 no tiene las 9 pruebas de Welch de las medias.**
      - **Motivo:** las 50 réplicas del `.jar` en γ1 = 0 tienen el evento (arriba, "Motivo"); por el descarte, no queda ninguna réplica del `.jar` para las medias y esas 9 pruebas no existen, haga lo que haga el port. Se decide sin datos del port.
      - **Se sacan de la familia;** no entran con p = 1, porque eso inflaría Holm con pruebas que no existen.
      - **Familia:** Holm al 1% sobre **92** pruebas: 81 Welch (9 escenarios × 9 estadísticos), 10 Fisher y la del trimestre del evento en γ1 = 0.
      - Si en otro escenario una prueba de la familia no se puede hacer (menos de 2 réplicas para las medias en algún lado), el criterio no lo prevé: no se da resultado y se consulta. Lo aplica `reference/tools/v5_compare.py`.
    - **Corte de las réplicas del port en γ1 = 0 (Nico, 2026-11-29): en el trimestre del evento.**
      - Es un corte del criterio, no un error, y está en las herramientas (`port-v4.test.ts` con `STOP_AT_EVENT=1`, que pone `run-v5-port-neg.py` en γ1 = 0). El motor no cambia.
      - El trimestre del evento corre completo y la réplica termina con DONE. Sin evento, corre los 400 trimestres.
      - **Motivo:** después del evento, el port puede llegar a una rama del rescate que no está portada: una quita mayor que los depósitos del banco, que solo se alcanza por la adaptación del rescate con ratios finitos, que JMAB no tiene (pendientes.md). Lo que pasa después del evento no entra en el criterio de γ1 = 0, que usa solo el trimestre del evento y la frecuencia.
      - **Réplicas del 2026-11-26:**
        - las semillas 1 y 2 cortaron con ese error después del evento: valen tal como están;
        - la semilla 3 corrió los 400 trimestres: vale tal como está.
    - **Se decidió sin ninguna comparación port contra `.jar`:** no se calcularon medias, desvíos ni pruebas del port en V5. Del port se vio solo el estado de las corridas y el conteo de réplicas con `bailoutNonFiniteRatios` > 0 (ςk = 5: 1; ςk = 40: 1; el resto: 0).
  - **Enmienda 2 (Nico, 2026-11-21): σ solo de las empresas de consumo.**
    - **Motivo:** el barrido publicado de σ cambia solo `consumptionFirmPrototype.shareOfExpIncomeAsDeposit` (carpeta *Consumption Firms Precautionary Deposits Sensitivity*; caiani-referencia.md). `sensitivity.prop` lo tiene en dos líneas separadas (13 y 15), y JABM combina las líneas activas en grilla.
    - **Cambio:** los escenarios de σ pasan a ser `sc05` y `sc15` (solo la línea 2013 del XML; en el port, `shareOfExpIncomeAsDepositConsumption`).
    - **Las 50 réplicas de la primera tanda con σ en las 120 empresas** (`reference/p0/runs/v5-jar/s05`, `s15`, escenarios de `LEGACY` en `v5_scenario.py`) **se conservan, marcadas como fuera del criterio** (`FUERA-DE-CRITERIO.txt` en cada carpeta). Se rehacen las réplicas 1–25 de `sc05` y `sc15`.
    - Decidida sin datos del port.
  - **ςc queda en 1 y 8** (Nico, 2026-11-21), aunque el barrido publicado llegó a 10 (caiani-referencia.md): el criterio ya estaba fijado y corrieron 25 réplicas.
  - **Equivalencia del lanzador con enlaces (Nico, 2026-11-21).** Desde la segunda tanda, cada réplica del `.jar` usa enlaces a `benchmarkModel.jar` y `sensitivity_lib/` de `paper-launcher/` en vez de copias. Una prueba byte a byte no es posible: el `.jar` no se reproduce ni contra sí mismo (dos copias con la misma semilla fija, 5 trimestres: 28 de 36 archivos distintos; `Collections.shuffle` y `Math.random` sin semilla). **Criterio de equivalencia:** la JVM carga **las mismas clases desde los mismos archivos** (`-verbose:class`: 2.284 clases, iguales con copia y con enlace) y los archivos tienen el **mismo SHA-256**. Prueba en `reference/p0/runs/v5-link-test2/` (`copyA.classes`, `link.classes`).
- **Resultado de V5 (2026-11-30): cumplido** (Nico). **0 fallas en 92 pruebas** (81 Welch, 10 Fisher y el trimestre del evento en γ1 = 0), con el criterio y la herramienta (`reference/tools/v5_compare.py`) fijados en el commit `db9d473` antes de ver resultados; salida `reference/p0/runs/v5-compare-db9d473/`. Réplicas descartadas por el evento: γ1 = 0, 50 y 50; ςk = 5, 1 y 1; ςk = 40, 1 y 2; γ1 = 0,04, 0 y 2; γ2 = 0,04, 0 y 1; σ = 0,5, 0 y 1 (port y `.jar`); ningún colapso sin evento. Control de cordura (`reference/tools/v5_sanity.py`): el `.jar` contra sí mismo (25 contra 25) da, en los escenarios sin la observación 1, tamaños de hasta 0,73 y p de hasta 0,009; el resultado de V5 está dentro de lo esperable. **Observaciones abiertas** (pendientes.md): (1) en ςc = 1, las réplicas 1–25 del `.jar` difieren de las 26–50 (realGDP, realcons, leverageC; p ≈ 3·10⁻⁵); no afecta el resultado de V5; sin indicios de semillas repetidas (`jar-seed-check.py`); (2) depósito de hogar negativo al cerrar el evento en γ2 = 0, port 13/50 contra JMAB 19/40 (p = 0,046), con medidas no equivalentes: hace falta que el contador del port separe los eventos 20 y 21.
- **Después (P5, en este orden):** el criterio de la Fase 0 (emisión ⇒ inflación) y el de G = 0 sobre el port.

## 5. Unidad de tiempo

**Decisión (Nico, 2026-11-12): trimestral primero; mensual después, como extensión documentada.**

- V3 y V4 solo funcionan con el mismo período que Caiani.
- Pasar a mensual no es solo reescalar parámetros: los pasos de margen y salario por período, los umbrales, los rezagos y la gestación del capital cambian la dinámica. Hacer las dos cosas a la vez impide atribuir una discrepancia.
- **Conversión, cuando toque:** tasas equivalentes mensuales; λ de expectativas 1 − 0,75^{1/3}; propensión a consumir de la riqueza ajustada al mes; plazos y vidas ×3; rezagos 4 → 12; inventario objetivo 0,3 de las ventas mensuales; ruido σ/√3; probabilidades de cambio 1 − (1−p)^{1/3}; colchón de una masa salarial trimestral = tres mensuales. **Criterio:** la versión mensual agregada a trimestres reproduce los momentos de la trimestral.
- **Mientras tanto:** el tick del motor, de la app y del log es un trimestre. Los indicadores mensuales tipo INDEC esperan a esa extensión.

## 6. Decisiones (Nico, 2026-11-12)

1. Período trimestral primero.
2. 10 bancos.
3. Bonos ahora (son el financiamiento del gobierno en el modelo base). Roadmap actualizado en CLAUDE.md: los bonos pasan de la Fase 2 a la base de la Fase 1.
4. El gobierno de Caiani es el base; `s` y el gasto se reformulan como extensiones después de reproducir.
5. Tamaño: 8.000 hogares, 100 empresas de consumo, 20 de capital, 10 bancos, 1.360 empleados públicos.
6. Se instala un JDK (Temurin 8) para el oráculo, y `poppler` para leer el paper.
7. Referencia canónica: el `.jar` del paper.

## 7. Orden de trabajo

1. **P0, referencia y oráculo (fuera del motor):** leer el paper; descompilar el `.jar` y compararlo con git (V0); correr el `.jar` con 25+ semillas fijas y guardar la distribución de referencia; instrumentar JMAB para volcar estados y sorteos.
2. **P1, infraestructura:** ledger de contratos con varios bancos, escala monetaria, normal determinista, invariante de flujos, módulo nuevo. **Hecho (2026-11-13):** `packages/engine/src/caiani/`; diseño y registro en [ledger-contratos.md](ledger-contratos.md).
3. **P2, inicialización** (V1). **Hecho (2026-11-13):** `caiani/init.ts`, con V1 verificado contra el volcado del oráculo; registro en [inicializacion.md](inicializacion.md).
4. **P3, reglas en el orden del tick de JMAB** (en curso desde el 2026-11-13; método de V3 por evento y registro en [reglas-caiani.md](reglas-caiani.md)): expectativas → precios → inversión → crédito y depósitos → trabajo → producción → consumo → pagos (salarios, intereses, impuestos, dividendos) → quiebras → bonos y reservas. Cada una con V2 y V3.
5. **P4, reproducción** (V4). **Cerrado el 2026-11-19 (Nico)** con V4 cumplido; V5 pasó a P5.
6. **P5 (en curso desde el 2026-11-19). Orden de Nico (2026-11-19):** (1) rendimiento, primero el evento 25 sin cambiar un bit (abarata V5 y lo que sigue); (2) V5, port contra `.jar` (**cumplido el 2026-11-30**, Nico; sec. 4); (3) criterio de la Fase 0 sobre el port; (4) G = 0 sobre el port. Detalle en pendientes.md ("P5").
   - **Decisiones de Nico (2026-11-30) para (3) y (4):**
     - **(3) "Más emisión" = más gasto público financiado por el banco central:** la cápsula B gasta más que la A y el banco central compra el déficit extra. "Con el mismo déficit, ¿importa quién financia?" pasa a la Fase 2 (en Caiani no hay canal de la emisión a los precios que no pase por la demanda —expectativas atadas a la emisión, dolarización, demanda de dinero—; entraría como perilla de teoría, con fuente).
     - **(4) G = 0 como retiro gradual del Estado:** G = empleo público + seguro de desempleo; base de Caiani hasta el trimestre 200; del 200 al 220, gasto e impuestos bajan en línea recta hasta 0; los empleados públicos buscan trabajo como cualquier desocupado; cola del 220 al 400. "Sin colapso" = desempleo > 0,8 (`BaselineAnalysis.R`). 20 semillas; pasa si ninguna colapsa; se informa la trayectoria (pico, tiempo de recuperación, nivel final). La deuda que queda se trata con una regla propuesta con su fuente. Si falla, es un hallazgo: se investiga antes de decidir. Criterio en el `CLAUDE.md` (Fase 1).
     - **Antes de correr:** las reglas nuevas (perillas, financiamiento del BC, deuda) como extensiones documentadas con su fuente y el OK de Nico; con las perillas apagadas, el hash del estado final idéntico al de hoy en las semillas 1, 3 y 4 de V4 (así V4 y V5 siguen valiendo); los dos criterios fijados antes de correr. Propuesta del 2026-11-30 en pendientes.md ("P5").
     - **Criterios de (3) y (4), escritos el 2026-11-30 antes de correr** (decisiones de Nico sobre la propuesta de ese día). **Fijados por Nico el 2026-12-01**, después de ver la potencia (`reference/tools/p5-power.py`, salida `reference/p0/runs/p5-power.txt`: con 20 pares, 80% de potencia para un efecto de 0,026 pp trimestrales en a) y para una brecha de nivel de ~2,8% en b); con 15, 0,031 pp y ~3,4%; sin efecto pasa con probabilidad ≤ 0,0096). Lo de G = 0 sobre el impuesto negativo se agregó el mismo día, también antes de correr:
       - **Escenarios** (perillas movidas desde la herramienta antes de cada tick, como un log de perillas: `reference/tools/port-v4.test.ts`, `P5_SCENARIO`; cada movimiento en `run.log` y `knobs.tsv`). Semillas 1–20, 400 trimestres, base de Caiani hasta el 200:
         - **A:** el base, sin movimientos.
         - **B:** desde el 201, empleo público 1.360 → 1.632 (+20%, G1) financiado con el **adelanto del BC al Tesoro por el gasto extra bruto** (F-b: contrato aparte, sin interés como supuesto explícito; `treasuryAdvanceEvent`, reglas-caiani.md, sec. 42). F-b vuelve alcanzable el racionamiento del evento 35, portado como en JMAB el 2026-12-01 con el OK de Nico (reglas-caiani.md, sec. 34).
         - **B′:** el mismo empleo público, financiado con la regla de Caiani (F-a, sin regla nueva).
         - **G = 0:** del 201 al 220 (con k = 220 − t): empleo público 68·k, seguro de desempleo 0,4·k/20, impuesto a los ingresos de los hogares 0,18·k/20 e impuesto a las ganancias de empresas y bancos 0,18·k/20; los empleados públicos con la regla de Caiani (`computeLaborDemand` despide el excedente y `fireAgent` los pone a buscar trabajo); la deuda con la regla de Caiani (D1: los bonos se renuevan, los intereses se pagan con bonos nuevos, el BC compra el residuo y devuelve sus ganancias).
       - **Homogeneidad:** el hash del estado al final del tick 200 idéntico en A, B, B′ y G = 0 de cada semilla (`state-hash-200`); el hash final de A contra el de V4 en las semillas que lo tienen guardado (1, 2, 3, 4, 9 y 19; corrección del 2026-12-01: las otras réplicas de V4 son anteriores a que la herramienta guardara el hash) y, en las demás, las 9 series de A contra las de V4, byte a byte (la semilla 12 no tiene réplica en V4); determinismo: el B de la semilla 1 corrido dos veces da el mismo hash.
       - **Fase 0 (criterio, dos partes; las dos con Wilcoxon de rangos con signo, una cola, p < 0,01, por pares A/B de la misma semilla; pasa si pasan las dos):**
         - **a)** inflación de bienes de consumo (100 × variación de `cAvPrice`) de B mayor que la de A **en la transición**: promedio de la tendencia HP (λ = 1.600, sobre toda la serie de la réplica, como `analyze_baseline.py`) en los trimestres 201–300;
         - **b)** nivel de precios de bienes de consumo de B mayor que el de A en 301–400: promedio de log(`cAvPrice`) en los trimestres 301–400 (sin filtro). Por qué así: el log hace de la diferencia una brecha relativa (d ≈ brecha en %), que no depende de la escala de precios; el promedio de 100 trimestres saca el ruido de un solo trimestre; sin filtro porque el nivel ya es una serie suave y el promedio de la tendencia HP daría casi lo mismo. En el par, A y B tienen el mismo precio en el 200, así que d mide solo lo acumulado desde el 201.
         - **Motivo (Nico, 2026-11-30):** la perilla es un escalón (+20% de empleo público desde el 201), así que en Caiani se espera un efecto sobre el **nivel** de precios, con inflación más alta en la transición; el efecto persistente sobre el **ritmo** necesita un canal de la emisión a los precios que no pase por la demanda, que Caiani no tiene (Fase 2, pendientes). **La inflación de 301–400 se informa, no es criterio.**
         - **Se informa además:** cuántos pares dan B > A en a) y en b); la diferencia media con su intervalo; la inflación anualizada; la inflación de 301–400 (promedio de la tendencia, como V4); desempleo, salario real (salario medio de los ocupados / `cAvPrice`), PBI real, inflación de bienes de capital, deuda por tenedor (bonos de los bancos, bonos del BC, adelanto del BC al Tesoro) sobre el PBI, quiebras, eventos de la enmienda 3 y depósitos negativos.
         - **Si B no supera a A (en a, en b o en las dos): se reporta tal cual, no se ajusta** (ni la dosis, ni la ventana, ni las reglas) y se investiga como hallazgo.
         - **Pares excluidos:** un error en una rama no portada deja ese par sin resultado, sin reemplazo, y se consulta; los pares con colapso (desempleo > 0,8 en algún trimestre) o con el evento de la enmienda 3 salen de la prueba y se informan aparte; con menos de 15 pares no hay resultado y se consulta.
       - **B contra B′** (Nico, 2026-11-30): las mismas medidas, como evidencia para la pregunta de la Fase 2 ("con el mismo gasto, ¿importa quién financia?"). **No es criterio.**
       - **Resultado de la Fase 0: cumplido (decisión de Nico, 2026-12-02).** Commit `ccb745f`, con `p5_compare.py` y este plan sin cambios respecto de HEAD; salida `reference/p0/runs/p5/p5-compare-ccb745f.txt`. **19 pares válidos** (semilla 2 fuera: evento de la enmienda 3 en A, tick 384; ningún error ni colapso; ningún evento en B ni en B′).
         - **a)** inflación 201–300: A 0,585, B 0,745 pp trimestrales (anualizada 2,36% y 3,01%); d medio +0,160 [0,151; 0,170]; B > A en 19/19; Wilcoxon p = 1,91·10⁻⁶ (el mínimo con 19 pares): pasa.
         - **b)** log(`cAvPrice`) 301–400: d medio +0,256 [0,245; 0,267] (brecha de nivel 29,2%); 19/19; p = 1,91·10⁻⁶: pasa.
         - **La inflación de 301–400 también quedó más alta en B** (0,733 contra 0,537 pp trimestrales; d +0,195 [0,184; 0,207]; 19/19): el criterio original, el del ritmo, también habría pasado. Informado además: desempleo 201–300 0,0746 → 0,0222 y 301–400 0,0754 → 0,0354 (cociente); salario real 4,401 → 4,395 (u. Caiani / `cAvPrice`; 8/19); PBI real 36.923 → 37.307; deuda / PBI 2,470 → 3,139 (en B todo adelanto del BC; bonos de los bancos y del BC 0); quiebras 201–400 415,6 → 438,5 (13/19); un depósito de hogar negativo al cerrar el evento en A (semilla 12, tick 223, −800 u. Caiani, cubierto por el impuesto negativo), ninguno en B.
         - **B contra B′** (20 pares, dos colas, no es criterio): **el financiamiento (BC contra bancos) no cambia inflación, precios, PBI ni desempleo en Caiani** (a: d −0,0014 pp trimestrales, p = 0,053; b: d −0,0017, p = 0,058; PBI real −22, p = 0,39; desempleo 301–400 +0,0008, p = 0,090); sí la composición de la deuda y las quiebras (+37,1, p = 0,0017). Evidencia para la pregunta de la Fase 2.
         - **Dato agregado después del resultado (Nico, 2026-12-02; no toca el criterio):** deuda neta del gobierno / PBI (adelanto + bonos − saldo de la cuenta del gobierno en el BC, después del evento 28) en `p5_compare.py`: A 2,472, B 2,126, B′ 2,249 (`p5-compare-ccb745f-deuda-neta.txt`; el resto del informe, idéntico). Notas abiertas en pendientes.md ("P5").
       - **G = 0 (criterio de la Fase 1):** colapso = desempleo > 0,8 en algún trimestre (`BaselineAnalysis.R`, l. 40; `analyze_baseline.py`, l. 123). **Pasa si no colapsa ninguna de las 20.** Si alguna colapsa, es un hallazgo y se investiga antes de decidir nada. El evento de la enmienda 3 se informa, no es colapso. Un error en una rama no portada deja la semilla sin resultado y se consulta. **Trayectoria** (definida antes de correr): pico (desempleo máximo entre el 201 y el 400, y su trimestre); recuperación (primer trimestre después del pico con la media móvil de 4 trimestres por debajo de la media de 101–200 de la misma réplica, o "no vuelve"); estabilización (primer trimestre con esa media móvil a ±1 punto del nivel final); nivel final (media de 301–400, cruda y de la tendencia HP); todo junto al A de la misma semilla, más la deuda y los intereses sobre el PBI.
         - **Impuesto negativo (Nico, 2026-12-01, antes de correr):** el impuesto negativo del evento 24 (el gobierno cubre el depósito negativo de un hogar) queda como regla de Caiani. **El resultado de G = 0 se informa siempre junto con ese flujo:** su monto como % del PBI en cada trimestre y su evolución de 201 a 400 (`negTaxAmount` de `data/p5.csv`), al lado del de A de la misma semilla, **sin umbral**. Se interpreta como un **rescate del Estado que sigue existiendo con G = 0**: la economía de G = 0 no es una economía sin Estado.
7. **P6:** conectar la app (ticks trimestrales) y archivar las reglas viejas. **Requisitos (Nico, 2026-12-02):** determinismo entre navegadores (la verificación en Safari, que venía de la Fase 0) y rendimiento en el navegador (cada cápsula en un Web Worker); detalle en pendientes.md, "P6".
   - **Cerrado el 2026-12-04 (Nico pidió cerrarlo después de la verificación larga de la opción (b)).** La app corre el port: un Web Worker por cápsula, A y B desde el estado precalentado (semilla 1, trimestre 200, en git, controlado por hash) y la perilla de la Fase 0 (G1 + F-b) en B. Con la perilla antes del 201, la app hasta el 400 da en Chrome los hashes finales de P5 (`37570be9…`, `5183adc8…`) y el archivo exportado se verifica en Safari. El hash del estado es el mismo en Node, JavaScriptCore, Chrome y Safari. Rendimiento con la app abierta: ~0,8–1,0 s por trimestre por cápsula. Memoria viva ~100 MiB por cápsula, después del registro de flujos en columnas (opción (a)) y menos basura por tick (opción (b)); las dos sin cambiar un bit (`test:v3`, control de las anotaciones y hash en el 400 de las semillas 1, 3 y 4 iguales a P5). **El pico de Safari (2,1–4,0 GiB por pestaña) queda registrado como límite del navegador**, sin más optimizaciones (Nico, 2026-12-04).
   - Las reglas viejas: la Fase 0 salió de la app (paso 7; etiqueta de git `fase0-app` sobre `8f77726`); su motor y el del tramo 1a (`model.ts`, `phase1.ts`) quedan en el repo como registro.

8. **Experimento R3.15: G = 0 con el salario de reserva del paper** (pendientes.md, "Después de P5", ítem 1). **Decisiones de Nico (2026-12-05), sobre la propuesta del mismo día; criterio escrito antes de correr:**
   - **Regla:** extensión R3.15 (reglas-caiani.md, sec. 43; cambio-de-enfoque.md): la ec. 3.15 completa para todos los hogares (con D4), umbral literal S > 2. Rige **desde el 201**, sobre el estado del 200 del base (perilla del log antes del tick 201). La comparación con el código se describe siempre como **"regla del paper contra código"**, no como "efecto de la inversión" (difieren en D1–D4).
   - **Escenarios** (semillas 1–20, 400 trimestres, base de Caiani hasta el 200; `port-v4.test.ts` con `P5_SCENARIO`): **Ao** = A de P5 y **G0o** = G = 0 de P5, corridos otra vez con las columnas del mecanismo (`P5_SCENARIO` = A y G0); **Ac** = A con R3.15 desde el 201; **G0c** = G = 0 con R3.15 desde el 201 (la recta de G = 0 de P5 sin cambios). Más G0c de la semilla 1 otra vez (determinismo): 81 réplicas.
   - **Orden y compuerta:** primero Ao de las semillas 1, 3 y 4; su hash del estado final (400) tiene que ser idéntico al de `port-v4-check-p5`. Si no da, la tanda para (`run-rw-night.sh`).
   - **Homogeneidad** (la informa `rw_compare.py`): `state-hash-200` idéntico en Ao, G0o, Ac y G0c de cada semilla e igual al de P5; hash final de Ao y G0o igual al de P5 (A y G0) en las 20 semillas y las 9 series de `data/` idénticas byte a byte (así son las réplicas de P5); determinismo: G0c-det = G0c en la semilla 1; vigilancia del punto 5a (desocupados del evento 11 con `LAG_EMPLOYED`(t−1) = 1) en 0 en las 81: si aparece alguno, se consulta.
   - **Medida principal:** desempleo medio crudo de 301–400 (cociente).
     - **M1** = u(G0c) − u(Ac): cuánto desempleo agrega retirar el Estado con la regla del paper.
     - **M2** = u(G0o) − u(G0c): regla del paper contra código en G = 0 (cuánto del ~23% de G = 0 se debe a la regla del código).
     - Cada una con **Wilcoxon de rangos con signo exacto, de dos colas** (no se fija un signo esperado), por pares de la misma semilla; **Holm sobre las 2 al 1%**. Se informa la diferencia media con su intervalo del 95% (t), los pares con cada signo y la d de cada semilla.
     - **Pares válidos, por comparación:** las dos réplicas con `DONE`, sin error, sin colapso y sin el evento de la enmienda 3 (ya se sabe: G0o semilla 7, tick 337, sale de M2; Ao semilla 2, tick 384, sale de lo que use Ao). Un error en una rama no portada deja el par sin resultado, sin reemplazo, y se consulta. Con menos de 15 pares, sin resultado: se consulta.
   - **Se informa, sin prueba:**
     - la identidad por par u(G0o) − u(Ao) = M2 + M1 + [u(Ac) − u(Ao)] (semillas válidas en los cuatro) y la fracción del exceso de G0o sobre Ao explicada por la regla, M2 / (u(G0o) − u(Ao)): mediana por par y cociente de medias;
     - **Ac contra Ao** (la economía corregida ya no es Caiani validado; Wilcoxon de dos colas solo como información): desempleo, inflación de consumo (tendencia HP), salario real (salario medio de los ocupados / `cAvPrice`) y PBI real, en 201–300 y 301–400; los 9 promedios de V4 de Ac y Ao en 301–400 en desvíos del `.jar` (`resumen-100.json`), con la marca de 0,5 desvíos de V4 solo como regla visual (Ac viene de una transición desde el 201, no de un estacionario);
     - la trayectoria con las definiciones de G = 0 de P5 (colapso, pico, recuperación, estabilización, nivel final crudo y de tendencia, deuda e intereses / PBI), G0c junto a Ac y G0o junto a Ao; un colapso es un hallazgo que se investiga;
     - **el impuesto negativo del evento 24** como % del PBI por trimestre, de G0c y de G0o, siempre junto al resultado (como en P5);
     - mecanismo, por escenario, en 201–220 y 301–400: hogares por rama del salario en el evento 11 (baja, sube, igual), ocupados y desocupados por separado; desocupados con S > 2; salario pedido medio de los desocupados / salario medio de los ocupados; **empleo privado y público** (cantidad; pedido de Nico, punto 5c).
   - **Se reporta tal cual:** no se ajustan reglas, ventanas ni medidas después de ver resultados.
   - **Herramientas:** `reference/tools/run-rw-night.sh` (lanzador con la compuerta; 17:00–07:45, de a 4, `caffeinate -is`; salida `reference/p0/runs/rw/`) y `reference/tools/rw_compare.py` (informe; probado con las réplicas de P5 en lugar de los cuatro escenarios). Se fijan en un commit de Nico antes de correr.
   - **Costo estimado:** ~4–5 h de ventana (ritmo de P5: ~3–3,5 min por réplica de a 4) y ~75–80 MB de disco (~0,9 MB por réplica; `reference/` hoy 16.373.672 KB de `du -k`, ~15,6 GiB, contra el tope de 20 GB).

Después: extensiones (período mensual, particularidades argentinas, perillas).

## 8. Licencia

**Lo verificado (2026-11-12):**
- **Fuentes de JMAB y del benchmark:** 306 de 307 archivos `.java` tienen el encabezado *"Copyright (C) 2013 Alessandro Caiani and Antoine Godin … GNU General Public License … version 3 … or (at your option) any later version"*.
- **READMEs de ambos repos** (agregados el 2016-02-18): *"Copyright (c) 2016 Alessandro Caiani and Antoine Godin"* + el texto de la **licencia MIT**. No hay archivo `LICENSE` en ninguno de los dos repos.
- **`.jar` del paper:** sin archivo de licencia ni fuentes; es código compilado de los mismos autores (2015, antes del README con MIT). Trae dependencias de terceros (Colt, Spring, log4j, JABM) que **no se portan**.
- **Petri hoy no tiene licencia** (ni `LICENSE` ni campo `license` en los `package.json`): por defecto, todos los derechos reservados.

**Lectura:** las señales son contradictorias (GPL-3.0-or-later por archivo; MIT en el README). Los autores pueden licenciar bajo las dos, pero no está claro cuál quisieron. Lo prudente es tomar la más restrictiva, **GPL-3.0-or-later**, hasta que los autores confirmen otra cosa.

**¿Petri es obra derivada?** Implementar las ecuaciones del paper no lo es (las ideas y la matemática no tienen copyright). Una traducción fiel del código, línea por línea y respetando su estructura y el orden de sorteos, sí lo es: la traducción está cubierta por el derecho de autor. Con el proceso del plan (V2, V3), hay que tratar el port como **obra derivada**.

**Qué implica bajo GPL-3.0-or-later:**
- El motor, y la app que lo empaqueta y lo entrega al navegador (eso es "distribuir"), tienen que licenciarse bajo **GPL-3.0-or-later** (o una compatible, como AGPL-3.0).
- Hay que publicar el código fuente (ya es el plan: open source), conservar el aviso de copyright de Caiani y Godin en los archivos portados, marcar que fueron modificados y no agregar restricciones.
- Las dependencias actuales (React, uPlot, Vite, PixiJS: MIT) son compatibles con GPL.
- `reference/` no se sube a git, así que no se redistribuye el código ni el `.jar` de ellos. **Decisión de Nico (2026-11-19):** el `.jar`, el paper y las corridas quedan fuera de git hasta tener la respuesta de los autores por la licencia; al repo de Petri van solo `reference/tools` (herramientas propias, sin los `.jar` de terceros) y `reference/README.md`.

**Si los autores confirman MIT:** alcanza con incluir su aviso de copyright y el texto de la MIT; Petri podría elegir cualquier licencia.

**Recomendación (a decidir por Nico):** licenciar Petri bajo **GPL-3.0-or-later** antes de escribir la primera línea del port. Cumple con las dos lecturas (el código MIT se puede incluir en un proyecto GPL) y encaja con un proyecto open source sin fines de lucro. Opcional: escribirles a Caiani y Godin para aclarar la licencia (**hecho: Nico les mandó el mail, 2026-11-19**). Esto no es asesoramiento legal.
