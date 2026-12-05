# Petri — simulador de economía política (nombre de trabajo)

## Estado actual (2026-12-04)

- **Modelo base: Caiani et al. (2016)**, portado fielmente y verificado contra su código (JMAB, el `.jar` del paper); las particularidades argentinas entran después como extensiones documentadas ([docs/cambio-de-enfoque.md](docs/cambio-de-enfoque.md)). La Fase 0 está cerrada; desde P6 (2026-12-03) **la app corre el port** (la app de la Fase 0 quedó en la etiqueta de git `fase0-app`, commit `8f77726`; su motor sigue como registro).
- **P0 (referencia y oráculo), P1 (ledger en µ), P2 (inicialización, V1), P3 (reglas, V3 por evento contra el oráculo) y P4 (reproducción, V4): cerrados.** **P4 cerrado el 2026-11-19 (Nico):** V4 cumplido. Se compararon 100 réplicas × 400 trimestres del port en PRNG contra 100 del `.jar`, con el criterio de [docs/plan-port-caiani.md](docs/plan-port-caiani.md), sec. 4. Hubo 1 falla en 43 pruebas, investigada y aceptada como artefacto del estadístico. Las 6 semillas que alcanzan una rama del base que no se porta (depósito de hogar negativo al cerrar el evento 20 o 21) se reemplazaron con una regla fijada antes de correr (reglas-caiani, sec. 1). **V5 (sensibilidades) cumplido el 2026-11-30 (Nico):** 0 fallas en 92 pruebas (commit `db9d473`), con dos observaciones abiertas (pendientes "P5").
- **P6 (conectar la app): cerrado el 2026-12-04** ([docs/pendientes.md](docs/pendientes.md), sección "P6"; plan, sec. 7). La app arranca dos cápsulas del estado precalentado (semilla 1, trimestre 200, en git: `packages/app/public/warm/`; controlado por hash), un Web Worker por cápsula. Con la perilla de la Fase 0 (G1 + F-b) en B antes del 201, la app da en Chrome los hashes finales de P5 y el archivo exportado se verifica en Safari. El hash del estado es el mismo en Node, JavaScriptCore, Chrome y Safari. Con la app abierta: ~0,97 s por trimestre en Chrome y ~0,83 s en Safari. Memoria (paso 6b), sin cambiar un bit: (a) el registro de flujos en columnas (`FlowLog`) bajó la memoria viva de una cápsula de 472 a 101 MiB en Node; (b) menos basura por tick (`applyPaymentArrays`, `selectSellers`, `payDividendsTo`) bajó lo asignado un 31%. Verificaciones largas de las dos con código 0: test:v3, control de las anotaciones, hash en el 400 de las semillas 1, 3 y 4 igual a P5, Chrome y Safari. **El pico de memoria en Safari (2,1–4,0 GiB por pestaña) queda registrado como límite del navegador** (Nico, 2026-12-04: sin más optimizaciones). Lo que sigue lo decide Nico.
- **Experimento R3.15 (primero de "Después de P5"; decisiones de Nico, 2026-12-05):** G = 0 con el salario de reserva según la ec. 3.15 del paper, como extensión documentada (`reservationWageRule` = 'paper', ausente en el base; reglas-caiani sec. 43), desde el 201. Implementada con casos a mano y controles de perilla apagada; criterio (M1 = G0c − Ac, M2 = G0o − G0c, desempleo de 301–400, Wilcoxon exacto de dos colas, Holm al 1%) en el plan, sec. 7, punto 8; herramientas `run-rw-night.sh` y `rw_compare.py`. Falta el commit de Nico y la tanda de 81 réplicas.
- **P5: cerrado (Nico, 2026-12-02)** ([docs/pendientes.md](docs/pendientes.md), sección "P5"; plan, sec. 7). Orden que se siguió (Nico, 2026-11-19):
  1. **rendimiento: primero el evento 25, sin cambiar un bit** (abarata V5 y todo lo que sigue). **Cerrado el 2026-11-20 (Nico):** O1–O4 sin cambiar un bit (las tres condiciones en verde); trimestre 3,95 → 1,52 s (Mac en uso). No se sigue optimizando: el costo en el navegador se mide en P6 (pendientes "P5");
  2. **V5 (sensibilidades): cumplido el 2026-11-30 (Nico).** Port contra `.jar`, 10 escenarios, 50 réplicas por lado, con el criterio del plan, sec. 4 (enmiendas 2 y 3 y la aclaración del 2026-11-29: familia de 92), fijado junto con la herramienta (`reference/tools/v5_compare.py`) en el commit `db9d473` antes de ver resultados: **0 fallas en 92 pruebas** (salida `reference/p0/runs/v5-compare-db9d473/`). En γ1 = 0 las réplicas del port se cortan en el trimestre del evento de la enmienda 3 (herramienta, no motor). Control de cordura en `reference/tools/v5_sanity.py`. **Dos observaciones abiertas** (pendientes "P5"): (1) en ςc = 1 las réplicas 1–25 del `.jar` difieren de las 26–50 (no afecta el resultado; sin indicios de semillas repetidas, `reference/tools/jar-seed-check.py`); (2) depósito de hogar negativo al cerrar el evento en γ2 = 0 (port 13/50, JMAB 19/40, p = 0,046, medidas no equivalentes: falta que el contador del port separe los eventos 20 y 21). Pendientes para después de V5: la rama del rescate con quita mayor que los depósitos, junto con la guarda de `Bank.onTicArrived`;
  3. **criterio de la Fase 0 sobre el port** (más emisión ⇒ inflación emerge). **Decisión de Nico (2026-11-30): "más emisión" = más gasto público financiado por el banco central**: la cápsula B gasta más que la A y el banco central compra el déficit extra. "Con el mismo déficit, ¿importa quién financia?" queda para la Fase 2 (en Caiani no hay canal de la emisión a los precios que no pase por la demanda; hay que agregarlo como perilla de teoría, con fuente; pendientes, "Fase 2"). **Aprobado por Nico (2026-11-30, noche):** B = +20% de empleo público desde el 201 financiado con un adelanto del BC al Tesoro (extensión F-b, reglas-caiani sec. 42); B′ = el mismo gasto con la regla de Caiani (no es criterio: evidencia para la Fase 2). **Criterio en dos partes** (inflación en la transición 201–300 y nivel de precios en 301–400; Wilcoxon por pares, una cola, p < 0,01): la perilla es un escalón, así que en Caiani se espera efecto de nivel, no de ritmo. Criterios completos en el plan, sec. 7, escritos antes de correr y **fijados por Nico el 2026-12-01** con la potencia de `reference/tools/p5-power.py`. F-b vuelve alcanzables el racionamiento del evento 35 (**portado como en JMAB el 2026-12-01**; reglas-caiani sec. 34) y la emisión de 0 bonos de un superávit en los eventos 22 y 29 (**ausencia de acción, portada el 2026-12-02**; sec. 28), con el OK de Nico. **Cumplido el 2026-12-02 (Nico; commit `ccb745f`, salida `reference/p0/runs/p5/p5-compare-ccb745f.txt`):** 19 pares (semilla 2 fuera por el evento de la enmienda 3 en A); a) y b) con B > A en 19/19, p = 1,91·10⁻⁶ en las dos. La inflación de 301–400 también quedó más alta en B (0,733 contra 0,537 pp trimestrales): el criterio original, el del ritmo, también habría pasado. B contra B′: el financiamiento (BC contra bancos) no cambia inflación, precios, PBI ni desempleo en Caiani (evidencia para la Fase 2). Notas abiertas en pendientes ("P5");
  4. **G = 0 sobre el port**: **retiro gradual del Estado** (decisión de Nico, 2026-11-30; criterio en "Fase 1", abajo). G en Caiani = empleo público + seguro de desempleo. La deuda que queda (bonos e intereses) sigue la regla de Caiani (D1). **Aprobado por Nico tal cual (2026-11-30, noche)**; perillas movidas desde la herramienta como log; criterio y trayectoria en el plan, sec. 7. El impuesto negativo del evento 24 queda como regla de Caiani: **el resultado de G = 0 se informa siempre junto con ese flujo** (% del PBI por trimestre, sin umbral), como un rescate del Estado que sigue existiendo (Nico, 2026-12-01). **Resultado (2026-12-02, tanda del 2026-12-01): pasa, 0 colapsos en 20**; desempleo persistente (mediana ~23% en 301–400 contra 7,6% de A); el impuesto negativo es ~0 (residuos de 1 µ). Queda informado tal cual; primer experimento después de la Fase 0: G = 0 con el salario de reserva del paper (eq. 3.15; pendientes).
  - **Tanda de P5:** A, B′ y G = 0 corrieron el 2026-12-01 (60 réplicas, `reference/tools/run-p5-night.sh`, controles en verde); B y su determinismo el 2026-12-02 (21 réplicas, controles en verde). Con eso, los puntos 3 y 4 de P5 tienen resultado; lo que sigue lo decide Nico.
  - Las corridas largas (réplicas de 400 trimestres: ~24 min sola, ~50 min de a 6; desde el 2026-11-24, de a 4 como máximo) van **fuera del horario de trabajo de Nico, de 17:00 a 07:45** (o cuando Nico diga; Nico, 2026-12-02): con la Mac en uso se vuelven lentas y la traban.
  - Describir cada regla contra JMAB y esperar el OK de Nico antes de portarla. Una rama que no corre en el base se porta solo si es ausencia de acción o comparte función con otra que un V3 verifica; si no, error explícito confirmado con el oráculo (reglas-caiani, sec. 1).
- **Detalle:** plan en [docs/plan-port-caiani.md](docs/plan-port-caiani.md); reglas, método del V3 y para retomar en [docs/reglas-caiani.md](docs/reglas-caiani.md) (sec. 1, 2 y 15); pendientes en [docs/pendientes.md](docs/pendientes.md); historia del estado en [docs/bitacora-port.md](docs/bitacora-port.md).
- **Licencia:** GPL-3.0-or-later; encabezado obligatorio en los archivos portados (plantilla en `docs/arquitectura.md`). El código de Caiani está en `reference/` (`reference/README.md`), **fuera de git hasta tener la respuesta de los autores por la licencia** (el mail a Caiani y Godin ya se mandó, 2026-11-19); al repo de Petri van solo `reference/tools` y `reference/README.md` (Nico, 2026-11-19; `.gitignore` aplicado el 2026-11-20 con su OK: entran `reference/README.md` y los fuentes de `reference/tools`, sin los `.jar` de terceros ni `__pycache__`).

## Cómo arrancar una sesión

- Al arrancar una sesión, leer en este orden:
  1. [docs/plan-port-caiani.md](docs/plan-port-caiani.md): plan del port, versiones del código de Caiani, mapa de reglas, verificación, decisiones, licencia. Junto con [docs/caiani-referencia.md](docs/caiani-referencia.md): qué código es la referencia, diferencias paper ↔ código, corridas y oráculo (P0); [docs/inicializacion.md](docs/inicializacion.md) (P2, V1) y [docs/reglas-caiani.md](docs/reglas-caiani.md) (P3: método de V3 por evento, mapa del tick, reglas portadas).
  2. [docs/cambio-de-enfoque.md](docs/cambio-de-enfoque.md): por qué Caiani es el modelo base, estado de cada regla del enfoque anterior, lo aprendido, infraestructura reutilizable.
  3. [docs/pendientes.md](docs/pendientes.md): qué quedó abierto y qué extensiones argentinas están identificadas.
  4. [docs/arquitectura.md](docs/arquitectura.md): cómo correr el proyecto, estructura del motor y de la app, convenciones (etapas, relojes, log, replay, determinismo), formato del archivo de corrida.
  5. [docs/sfc.md](docs/sfc.md): matriz de balances y primitivas contables.
  6. Registro histórico, cuando haga falta: [docs/fase1-reglas.md](docs/fase1-reglas.md) (tramo 1a con el enfoque anterior: mediciones, errores, revisión contra fuentes) y [docs/fase0-reglas.md](docs/fase0-reglas.md) (reglas R1–R8 de la Fase 0).
- Comandos: `pnpm test` (día a día, con el V3 rápido), `pnpm test:v3` (V3 completo: obligatorio para cerrar una tanda de eventos), `pnpm test:v3-chain` (V3 que cruza ticks, ~17 minutos), `pnpm test:slow`, `pnpm typecheck`, `pnpm dev`, `pnpm --filter @petri/engine report:fase0`, `pnpm --filter @petri/engine report:fase1` (registro de la Fase 0), `pnpm --filter @petri/engine warm:caiani [-- --check]` (estado precalentado de la app), `pnpm --filter @petri/app bench` (servidor del arnés de medición, puerto 5174) y `pnpm --filter @petri/app e2e` (punta a punta en Chrome headless). Requiere Node ≥ 22.12.

## Visión

Un simulador de economía política que funciona como una **cápsula de Petri**: se aplica un "tratamiento" (políticas económicas) a una sociedad simulada y se observa qué emerge. No es un juego donde uno encarna a un ciudadano. El usuario es un científico/gobernante que observa la cápsula y, si quiere, interviene moviendo perillas.

Combina lo mejor de **Democracy 4** (perillas de política, grupos con reclamos y aprobación) y **Victoria 3** (población por estratos con necesidades y nivel de vida, industrias que crecen o quiebran, grupos de interés). Le suma algo que ninguno de los dos tiene: rigor de modelo basado en agentes y validación contra la historia económica argentina.

- Proyecto **open source, sin fines de lucro**. Hoy es una herramienta personal de exploración y aprendizaje.
- Tiene que correr liviano en una MacBook, en el navegador.
- Está gamificado: los agentes se ven (pixel art o baja resolución). No es solo gráficos.

## Principios de diseño (no negociables)

1. **Los resultados emergen, no se programan.** No puede existir código del tipo "emisión → inflación". La inflación, el desempleo, la brecha cambiaria y demás tienen que surgir de la interacción entre agentes.
2. **Lo que tiene consenso es regla fija; lo que se discute es perilla.** Las reglas de comportamiento con amplio consenso empírico se implementan como reglas. Lo que está en disputa entre escuelas económicas se implementa como **perilla de teoría** visible y conmutable (ej.: inflación monetarista vs. estructuralista). El simulador no puede tener sesgos ideológicos escondidos.
   - Ejemplo de referencia: la relación entre emisión e inflación es fuerte en países con inflación alta, pero débil con inflación baja (De Grauwe & Polan, 2005). Lo que se discute son los mecanismos: si el déficit es causa o síntoma, el peso de la inercia, la indexación y las expectativas, el traslado de la devaluación a precios, y si conviene desinflar con shock o de manera gradual.
3. **Contabilidad stock-flujo consistente (SFC).** Cada peso es activo de alguien y pasivo de otro. Nunca aparece ni desaparece dinero de la nada. Esto tiene que verificarse con un invariante en cada tick (en tests y en modo debug).
4. **Determinismo total.** Generador de números aleatorios con semilla (PRNG seedeado). **Prohibido `Math.random`** en el motor. Misma semilla + mismo log de perillas = misma corrida, exacta, **también entre navegadores**: por eso el motor tampoco usa funciones trascendentales (`Math.exp`, `log`, `pow`, `sqrt`, trigonométricas) ni el operador `**`, que el estándar deja aproximar distinto a cada motor JS. Solo se usan las cuatro operaciones, `floor`, `ceil`, `round`, `min`, `max` e `imul`, que son exactas. Un test lo verifica.
5. **Cada regla de comportamiento se documenta con su fuente** (paper, modelo de referencia o supuesto explícito). Nada de números mágicos sin explicación.
6. **Sin agentes LLM.** Los agentes son reglas simples. Los LLM son caros y terminan moviendo los resultados más que las políticas que se quieren probar.
7. **El motor está separado de la visual.** El motor es TypeScript puro, sin DOM. La visual solo consume snapshots del estado.

## Modelo: agentes y capas

### Capa económica

- **Hogares**: ingreso, sector donde trabajan, condición formal o informal, empleo o desempleo, ahorro en **pesos o en dólares**, estrato.
- **Empresas** por sector: **agro, industria, servicios, comercio**. Cada una tiene perfil **exportador o importador**. Fijan precios, contratan, invierten, pueden abrir o quebrar.
- **Bancos**: depósitos, crédito, encajes.
- **Tesoro**: recauda, gasta, se endeuda.
- **BCRA**, separado del Tesoro: emite, fija la tasa, administra las reservas y el régimen cambiario. La separación Tesoro/BCRA es clave para simular déficit financiado con emisión.
- **Resto del mundo** (el "clima" de la cápsula): precios de commodities, tasa internacional (Fed), acceso a crédito externo. Admite shocks: sequías, suba de tasas, caída de commodities.

### Capa social (inspirada en Victoria 3)

- Los hogares se agrupan en **estratos** con **necesidades** (alimentos, vivienda, servicios, etc.) y un **nivel de vida**.
- Los **reclamos surgen de necesidades insatisfechas**.

### Capa política (inspirada en Democracy 4 y Victoria 3)

- **Grupos de interés**: sindicatos, industriales, campo, jubilados (extensible). Cada uno tiene un nivel de aprobación o enojo hacia las políticas vigentes.
- **Retroalimentación**: la cápsula genera reclamos y el usuario decide si responde moviendo perillas. No hay elecciones ni cambios de gobierno automáticos.
- **Ignorar reclamos tiene consecuencias económicas**, con reglas visibles y documentadas igual que las perillas:
  - Sindicato enojado → paros → cae la producción.
  - Industriales enojados → frenan la inversión.
  - Ahorristas desconfiados → se pasan al dólar (presión cambiaria, corridas).
- Si el usuario prefiere solo observar, no mueve ninguna perilla y la cápsula sigue su curso, con sus consecuencias.

### Log de perillas

- **Cada movimiento de perilla queda registrado** con el tick/fecha simulada, la perilla, el valor anterior y el valor nuevo.
- **Una corrida = semilla + condiciones iniciales + log.** Esto permite:
  - Reproducir cualquier corrida de forma exacta.
  - **Reaplicar el mismo log en otra cápsula con otro contexto mundial** (con sequía o sin sequía, por ejemplo) para separar las buenas decisiones de la suerte.
  - Exportar, importar y compartir corridas.

## Perillas

Tipos de control:
- **Discretas** para los regímenes grandes, porque cambiar de régimen es un evento: régimen cambiario, default.
- **Deslizadores continuos** para las magnitudes: alícuotas, tasas, montos (al estilo Democracy).
- **Perillas de teoría**: seleccionan qué mecanismo en disputa usa el modelo (ver principio 2).

| Área | Perillas |
|---|---|
| **Fiscal: impuestos** | IVA, Ganancias, retenciones a exportaciones |
| **Fiscal: gasto** | Jubilaciones, planes sociales, empleo público, obra pública |
| **Fiscal: subsidios** | Energía y transporte; subsidios a industrias puntuales |
| **Monetaria** | Financiamiento del BCRA al Tesoro (emisión), tasa de interés, encajes bancarios |
| **Deuda** | Tomar deuda interna o externa, en pesos o en dólares; default o reestructuración (discreta) |
| **Cambiaria** (discreta) | Libre, fijo tipo convertibilidad, crawling peg, cepo, dolarización |
| **Comercio exterior** | Aranceles, cupos o licencias de importación |
| **Regulación** | Control de precios, salario mínimo, paritarias, costo de despido |

## Indicadores

**Los indicadores se calculan con la misma metodología que el INDEC** (por ejemplo, pobreza e indigencia por canasta básica y no por un umbral inventado), para poder comparar con las series reales.

- **Macro**: inflación, PBI, desempleo, salario real, déficit fiscal (primario y financiero), deuda/PBI, reservas, brecha cambiaria, riesgo país, balanza comercial.
- **Social**: pobreza e indigencia, Gini, informalidad, nivel de vida por estrato.
- **Sectorial**: empresas por sector, aperturas y quiebras, inversión, empleo por sector.
- **Político**: aprobación por grupo de interés, conflictividad (paros, cortes, corridas al dólar).

## Cápsulas en paralelo

Esto es un **requisito central**, no un extra. Varias cápsulas corren en simultáneo con la **misma población inicial y la misma semilla** pero distintas políticas (o distinto contexto mundial), y se ven lado a lado en cámara rápida para comparar contrafácticos.

## Fuentes

### Modelo base: Caiani et al. (2016)

**El modelo de comportamiento es Caiani, Godin, Caverzasi, Gallegati, Kinsella & Stiglitz (2016)**, *Agent based-stock flow consistent macroeconomics: Towards a benchmark model*, Journal of Economic Dynamics and Control 69 (decisión de Nico, 2026-11-12; motivos en `docs/cambio-de-enfoque.md`).
- **Se porta fielmente y se verifica contra su código publicado:** [`S120/benchmark`](https://github.com/S120/benchmark) (agentes, estrategias) y [`S120/jmab`](https://github.com/S120/jmab). **Referencia canónica:** el `.jar` y el `Model/modelFile.xml` del archivo de lanzamiento del paper (`BenchamarkModel_Baseline_Sensitivity.rar`, dentro de `S120/benchmark`), copiados en `reference/paper-launcher/` (decisión de Nico, 2026-11-12). La configuración que estaba en git como `Model/modelBaseline.xml` se renombró a `Model/modelBenchmark_full.xml` en 2016; no usar la de HEAD. Si el paper y el código difieren, manda el código, y la diferencia se documenta.
- **Toda diferencia con Caiani es una extensión documentada:** qué cambia, por qué (particularidad argentina, determinismo, período mensual, etc.), con fuente y con test. No se mezclan reglas de otros modelos en el núcleo sin pasar por esa vía.
- **Proceso por regla:** en `docs/`, la ecuación de Caiani (y la línea de JMAB) al lado de la implementación, término por término; y un test con un caso calculado a mano (patrón de `test/rules-by-hand.test.ts`).
- **Otros modelos como referencia, no como fuente de reglas del núcleo:** CATS (Delli Gatti et al.; Assenza et al., 2015), K+S (Dosi et al.), Mark-0 (Gualdi, Bouchaud et al.). Sirven para contrastar resultados, para candidatos a perillas de teoría (principio 2) y para extensiones, cada una documentada como tal.

### Datos (condiciones iniciales y validación)

- **EPH (INDEC)**: microdatos públicos de la Encuesta Permanente de Hogares. Sirven para generar una población sintética que sea una "Argentina en miniatura" (distribución de ingresos, informalidad, sectores).
- **BCRA**: base monetaria, reservas, tipo de cambio, tasas.
- **Ministerio de Economía**: ejecución presupuestaria, deuda.
- **Contexto mundial**: precios de commodities (Banco Mundial, Pink Sheet), tasa de la Fed (FRED).
- ⚠️ **El IPC del INDEC de 2007 a 2015 está intervenido.** Para ese período hay que usar series alternativas (IPC provinciales como San Luis o CABA).

### Para qué sirven los datos históricos

**No son las condiciones iniciales de la cápsula limpia.** Sirven para **validar la "física" del simulador**: si el modelo, arrancando con la Argentina de un año dado y con las políticas que se aplicaron de verdad, reproduce lo que pasó, entonces es creíble lo que diga sobre políticas nunca probadas. Es lo mismo que hacen los modelos climáticos con tormentas pasadas. De paso, quedan escenarios históricos jugables.

**Episodios de validación:**
1. Final de la convertibilidad (1998–2001)
2. Salida con devaluación (2002–2003)
3. Alta inflación con cepo (2012–2023)

## Stack

- **Lenguaje**: TypeScript en todo el proyecto (modo `strict`).
- **Build/dev**: **Vite**. No usar Next.js.
- **Monorepo**: pnpm workspaces, con tres paquetes:
  - `packages/engine`: motor de simulación. TypeScript puro, sin DOM y sin dependencias de UI. Recibe estado + perillas y devuelve el siguiente estado. Se tiene que poder testear solo y portar a Rust/WASM en el futuro sin tocar el resto.
  - `packages/app`: interfaz con React + Vite.
  - `packages/data`: scripts que procesan la EPH y las series históricas y generan datos de entrada (JSON).
- **Concurrencia**: **un Web Worker por cápsula**, para aprovechar los núcleos y que la UI no se trabe.
- **Visual de agentes**: **PixiJS** (WebGL), a partir de la Fase 5. La grilla de la Fase 0 usa **Canvas 2D a propósito**: para 500 puntos alcanza y no suma dependencias.
- **UI** (perillas, paneles, log, reclamos): **React**.
- **Gráficos**: **uPlot** (liviano, series de tiempo largas).
- **Azar**: PRNG con semilla, implementación propia de **xoshiro128\*\*** (sembrado con splitmix32) en `packages/engine/src/rng.ts`. Nunca `Math.random` en el motor.
- **Tests**: Vitest. Como mínimo: invariante SFC, determinismo (misma semilla + log = mismo resultado) y los criterios de cada fase.
- **Plataforma**: web app en el navegador. No hay planes de app de escritorio.

## Roadmap

Cada fase tiene un **criterio de salida**. **Ninguna fase arranca si la anterior no cumple el suyo.**

### Fase 0: MVP
- Economía **cerrada** (sin resto del mundo).
- ~**500 hogares**, ~**30 empresas** de un solo sector, **1 banco**, **Tesoro**, **BCRA**.
- Contabilidad SFC desde el día uno.
- **Dos perillas**: gasto público y **déficit estructural financiado con emisión** (`s`: la parte del gasto que los impuestos no cubren a pleno empleo). El déficit cíclico, por debajo del pleno empleo, también se emite automáticamente porque en esta fase no hay bonos; el indicador **emisión efectiva** muestra el total emitido (estructural + cíclico). Detalle en `docs/fase0-reglas.md`.
- **Cuatro indicadores**: inflación, desempleo, salario real, pobreza.
- **Dos cápsulas lado a lado** con la misma semilla.
- **Log de perillas** y reproducción de corridas.
- **Visual simple**: grilla de puntitos coloreados según ingreso o empleo (el pixel art llega en la Fase 5). Sirve para resolver temprano cómo el motor le pasa datos a la visual. Se dibuja con **Canvas 2D a propósito**; PixiJS entra en la Fase 5.
- Sin capa política.
- **Criterio de salida**: con más emisión en la cápsula B, **la inflación emerge sola** (sin una regla que la programe), y misma semilla + mismo log = misma corrida, exacta.
- **Estado: criterio cumplido** (2026-11-10, 20 semillas: inflación anual de A entre 0,31% y 0,70%, de B entre 3,32% y 3,57%; ver "Resultados" en `docs/fase0-reglas.md`). Además de lo pedido, la Fase 0 sumó un calentamiento de 240 meses, una regla provisoria (R7, colchón de liquidez) y el indicador de emisión efectiva. Después de corregir R1, eliminar el colchón de R7 y pasar a 420 meses de calentamiento (2026-11-11), se sigue cumpliendo: A entre 0,18% y 0,55%, B entre 1,46% y 2,31%, B > A en las 20 semillas.
- **Sobre el port de Caiani: cumplido el 2026-12-02 (Nico)**: B = +20% de empleo público desde el 201 financiado por el BC (F-b); inflación de 201–300 y nivel de precios de 301–400 de B mayores que los de A en 19/19 pares (p = 1,91·10⁻⁶); detalle en el plan, sec. 7.

### Fase 1: Economía interna completa
- **Base:** el port fiel de Caiani et al. (2016) (hogares, empresas de consumo y de capital, bancos, gobierno, banco central, crédito, inversión y quiebras), verificado contra JMAB. Primer criterio: reproducir sus resultados publicados. Lo que sigue son extensiones sobre esa base.
  - Incluye lo que el modelo base trae (decisión de Nico, 2026-11-12): **10 bancos**, **bonos del gobierno** (que compran los bancos y el banco central), empleo público y seguro de desempleo, 8.000 hogares. Período **trimestral**; el paso a mensual es una extensión con su propia validación. Plan en `docs/plan-port-caiani.md`.
- Sectores agro, industria, servicios y comercio.
- Formalidad e informalidad.
- Estratos con necesidades y nivel de vida.
- Todas las perillas **fiscales** y de **regulación**.
- Indicadores sociales con metodología INDEC.
- **Criterio de salida**: sin tocar perillas, la economía se mantiene estable durante décadas simuladas (no explota ni colapsa), y cada perilla produce efectos en la dirección esperada.
  - Verificar que con más agentes la volatilidad mensual del desempleo y la inflación baja a niveles plausibles (ver "Limitaciones conocidas" en `docs/fase0-reglas.md`).
  - **G = 0: retiro gradual del Estado (decisión de Nico, 2026-11-30; reemplaza la formulación anterior).** Motivo de fondo, que sigue valiendo: con el enfoque anterior el modelo dependía del gasto público como única demanda autónoma (propiedad del SIM), un supuesto con carga ideológica; hay que ver si la economía privada de Caiani (con inversión y crédito) se sostiene sola.
    - **G** en Caiani = empleo público + seguro de desempleo.
    - **Trayectoria:** calentamiento como el base de Caiani hasta el trimestre 200; del 200 al 220, el gasto (empleo público y seguro de desempleo) y los impuestos bajan en línea recta hasta 0; los empleados públicos pasan a buscar trabajo como cualquier desocupado; cola del 220 al 400.
    - **"Sin colapso"** = la definición del propio Caiani (`BaselineAnalysis.R`): desempleo > 0,8 en algún trimestre.
    - **20 semillas. Pasa si ninguna réplica colapsa;** además se informa la trayectoria (pico, tiempo de recuperación, nivel final).
    - **La deuda que queda** (bonos e intereses): se trata con una regla propuesta con su fuente, sin inventar.
    - **Si falla, es un hallazgo, no un error a arreglar:** se investiga antes de decidir nada.

### Fase 2: Sector externo y dólar
- Resto del mundo, exportadores e importadores.
- Regímenes cambiarios, aranceles, cupos, retenciones.
- Ahorro en dólares, deuda externa, default o reestructuración.
- Perillas **monetarias**: tasa de interés del BCRA y encajes. En la Fase 1 son los parámetros fijos de Caiani (decisión del 2026-11-11). Los **bonos del Tesoro (deuda interna)** ya entran en la Fase 1 con el port de Caiani (decisión de Nico, 2026-11-12); acá se suman las perillas de deuda (emisión de bonos en pesos o en dólares, interna o externa). Retenciones a las exportaciones también entran acá.
- Shocks mundiales.
- **Criterio de salida**: con cepo **emerge la brecha** cambiaria sola, y con emisión fuerte **emerge la corrida al dólar**.

### Fase 3: Validación histórica
- Población generada desde la EPH.
- Escenarios 1998–2001, 2002–2003 y 2012–2023, con las políticas reales cargadas como log.
- **Perillas de teoría** (ej. monetarista vs. estructuralista) para ver cuál reproduce mejor la historia.
- **Criterio de salida**: el modelo reproduce la **dirección y el orden de magnitud** de los indicadores clave. Si no, se vuelve a ajustar las reglas de las Fases 1 y 2.

### Fase 4: Capa política
- Grupos de interés, reclamos, aprobación.
- Consecuencias económicas de ignorar reclamos (paros, freno de inversión, dolarización), con reglas visibles y documentadas.
- Va después de la validación a propósito: primero hay que confiar en la economía, y después se suma el ruido humano.
- **Criterio de salida**: ignorar reclamos tiene costos medibles y explicables.

### Fase 5: Experiencia
- Ciudad en **pixel art**: barrios, fábricas que abren y cierran, gente que se muda o pierde el trabajo. Es una muestra representativa del sistema que corre debajo, no un sprite por agente.
- Más de dos cápsulas.
- Exportar e importar corridas (semilla + log).
- Escenarios históricos jugables.

## Reglas de trabajo para Claude Code

- **No hacer commits ni push de git.** Los hace Nico. Como mucho, sugerir el mensaje de commit.
- **"Verde" es código de salida 0, sin interpretación** (norma de Nico, 2026-11-17): todos los tests pasados con código 1 (por ejemplo, por el "Timeout calling onTaskUpdate" de vitest) no es verde. Capturar siempre el código real del comando (no el de un `| tail` o `| grep` al final de la tubería), buscar "Errors" o "Unhandled" en la salida y guardarla completa en `reference/p0/runs/oracle/`. Causa y arreglo del timeout en `docs/reglas-caiani.md`, sec. 1, "Código de salida de vitest".
- **Cada "implementado", "aplicado" o "hecho" en las secciones 1 y 40 de `docs/reglas-caiani.md` cita el archivo y el test que lo cubre** (norma de Nico, 2026-11-17); lo que no tiene test se marca **[sin test]**, y **[solo V3]** si lo cubre únicamente el V3 contra el oráculo. Antes de escribirlo, verificarlo en el código y nombrar el test; actualizar la tabla "Cobertura de lo implementado" de la sección.
- **Ninguna tanda de eventos del port se cierra (ni se propone el commit de cierre) sin `pnpm test:v3` en verde y sin el control de las anotaciones del error de entrada en verde** (normas de Nico, 2026-11-14): `reference/tools/input-error-check.test.ts` (desde `packages/engine`: `npx vitest run -c ../../reference/tools/vitest.tools.config.ts input-error-check`), con umbrales: pagos y rezagos ≤ 0,1 µ de desvío entre lo anotado y lo verdadero; montos guardados en µ < 1 µ.
- **Corridas cortas en primer plano** (norma de Nico, 2026-11-14): lo que tarda menos de ~15 minutos (como `pnpm test:v3`) se corre en primer plano y se responde recién con el resultado; en segundo plano, solo lo largo, diciendo cuánto falta.
- **Disco de `reference/`: tope de 20 GB** (`du -sk reference`; Nico, 2026-11-24). Antes y después de cada tanda de corridas se informa el tamaño. Si una tanda lo pasaría según la estimación, no se lanza sin el OK de Nico.
- **Cada réplica guarda solo lo que pide el criterio** (Nico, 2026-11-24):
  - `.jar`: `data/` (las series de `analyze_baseline.py`, el desempleo del descarte y los agregados del evento numérico de `jar-collapse-nan.py`), `Model/` y `DONE`. El `.jar` y `sensitivity_lib`, siempre por enlace a `paper-launcher/`.
  - Port: `data/` (las 9 series que lee `analyze_baseline.py`, con `unemployment1.csv` para los colapsos), `run.log` (errores, hash del estado final, `adaptaciones` y la línea "primer rescate con ratios no finitos en el tick T" de la enmienda 3 de V5), `state-hash` y `DONE`.
  - Oráculo de vigilancia: los `.tsv` de la vigilancia, `data/` y `run.log`, sin `state/` ni copia de `oracle.jar`. Un `.tsv` de más de 100 MB se guarda comprimido (gzip, verificado por hash).
  - Los volcados de estado se guardan solo en las corridas del V3.
- **Corridas largas (tandas de réplicas, vigilancias): máximo 4 en paralelo, de 17:00 a 07:45** (la jornada de Nico termina a las 17:00), **o cuando Nico diga**, con `caffeinate` (Nico, 2026-11-24; ventana del 2026-12-02, que reemplaza "solo de noche"). Las cortas en primer plano (< ~15 min, como `pnpm test:v3`) siguen como hasta ahora.
- **Unidades en cada columna** (Nico, 2026-12-02): toda salida de vigilancia y todo informe (CSV, TSV, líneas de `run.log`, informes de las herramientas) dice la unidad en el encabezado de cada columna o en la etiqueta de cada valor: **µ** (millonésimas de unidad de Caiani, la unidad del ledger), **unidades de Caiani**, cantidad (agentes, bonos, veces), cociente, % o pp. Nada sin unidad: un mínimo en µ leído como unidades llevó a un informe equivocado (2026-12-01).
- **Todo lo que corre en segundo plano va con `caffeinate -is`** (Nico, 2026-11-25), también lo corto (como `pnpm test:v3` o `pnpm test:v3-chain` cuando pasan del límite de una llamada): sin eso la Mac entra en reposo y los tests vencen por tiempo.
- **Al final de cada respuesta, informar lo que queda corriendo en segundo plano:** qué es, cuánto falta aproximadamente y qué se va a hacer cuando termine. Si no queda nada, decir "nada corriendo" (norma de Nico, 2026-11-14).
- **Ningún script ni herramienta de trabajo queda en `/tmp`** (ni en el directorio temporal de la sesión): todo va a `reference/tools` (diagnósticos contra el oráculo, con `reference/tools/vitest.tools.config.ts` para los de vitest) o al repo si corresponde (decisión de Nico, 2026-11-13). Lo temporal son solo salidas de corridas.
- **Ir paso a paso.** Cuando se corre un comando, un test o una simulación, esperar la salida real antes de sacar conclusiones. No asumir resultados.
- **Respetar la fase actual.** No adelantar funcionalidades de fases futuras. Si algo parece necesario antes de tiempo, proponerlo y preguntar.
- **No tomar decisiones de diseño del modelo sin consultar.** Ante una regla de comportamiento nueva, proponerla con su fuente y esperar el visto bueno.
- **Respetar los principios de diseño**: nada de resultados programados, SFC, determinismo, reglas documentadas.
- Idioma: la comunicación con Nico es en español. El código (identificadores) va en inglés y los comentarios y la documentación pueden ir en español.
