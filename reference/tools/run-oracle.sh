#!/bin/bash
# Corre el oráculo (fuente 2015 instrumentado, reference/p0/oracle/oracle.jar) con semilla fija.
# Uso: run-oracle.sh <nombre> <semilla> <rondas> [logFrom logTo]
# Salida: reference/p0/runs/oracle/<nombre>/ (data/*.csv, draws.tsv, decisions.tsv.gz, run.log, cash.tsv, state/*.jsonl.gz)
# El estado se vuelca siempre después de la inicialización (state/init.jsonl) y, si se define
# DUMP_TICKS="1,50", al principio de esos ticks (state/tick-N.jsonl); con DUMP_EVENTS="1:0,1:5",
# después de esos eventos (state/tick-T-ev-E.jsonl); con DUMP_INSIDE="T:75", dentro del evento, antes del primer agente de
# cada clase nueva (state/tick-T-ev-E-in-K-Clase.jsonl). draws.tsv lleva el índice del evento al final. logFrom = -1 incluye los
# sorteos de la inicialización.
# Norma (docs/arquitectura.md): no se edita un script mientras lo usa una corrida larga. Por las dudas,
# el script se copia y corre desde la copia (bash lee los scripts de a pedazos mientras los ejecuta).
if [ -z "${PETRI_SCRIPT_COPY:-}" ]; then
  PETRI_REF="$(cd "$(dirname "$0")/.." && pwd)"
  PETRI_SCRIPT_COPY="$(mktemp -t "$(basename "$0").XXXXXX")"
  cp "$0" "$PETRI_SCRIPT_COPY"
  export PETRI_REF PETRI_SCRIPT_COPY
  exec bash "$PETRI_SCRIPT_COPY" "$@"
fi
set -eu
NAME=$1; SEED=$2; ROUNDS=$3; FROM=${4:-0}; TO=${5:-999999}
REF="$PETRI_REF"
D="$REF/p0/runs/oracle/$NAME"
rm -rf "$D"; mkdir -p "$D"
cp -R "$REF/paper-launcher/Model" "$REF/paper-launcher/log4j.xml" "$D/"
cp "$REF/p0/oracle/oracle.jar" "$D/"
M="$D/Model/modelFile.xml"
# V5 (2026-11-20): V5_SCENARIO=<escenario> cambia el parámetro del escenario (v5_scenario.py controla las líneas; va antes de las
# otras ediciones, que corren las líneas del XML).
if [ -n "${V5_SCENARIO:-}" ]; then python3 -I "$REF/tools/v5_scenario.py" "$V5_SCENARIO" "$M"; fi
# PRNG: MersenneTwister64(new Date()) -> MersenneTwister64(SEED)
perl -0pi -e "s{<bean id=\"prng\" class=\"cern.jet.random.engine.MersenneTwister64\">\s*<constructor-arg>\s*<bean class=\"java.util.Date\" />\s*</constructor-arg>\s*</bean>}{<bean id=\"prng\" class=\"cern.jet.random.engine.MersenneTwister64\"><constructor-arg type=\"int\" value=\"$SEED\"/></bean>}" "$M"
grep -q "constructor-arg type=\"int\" value=\"$SEED\"" "$M" || { echo "no se pudo fijar la semilla"; exit 1; }
perl -pi -e "s{<property name=\"maximumRounds\" value=\"400\" />}{<property name=\"maximumRounds\" value=\"$ROUNDS\" />}" "$M"
grep -q "maximumRounds\" value=\"$ROUNDS\"" "$M" || { echo "no se pudo fijar las rondas"; exit 1; }
perl -pi -e 's{<property name="numSimulations" value="5"/>}{<property name="numSimulations" value="1"/>}' "$D/Model/mainFile.xml"
mkdir -p "$D/data"
L="$REF/paper-launcher/sensitivity_lib"
CP="$D/oracle.jar:$(ls "$L"/*.jar | tr '\n' ':')"
cd "$D"
java -Djava.awt.headless=true -Djabm.config=Model/mainFile.xml -Doracle.seed="$SEED" \
  -Doracle.log="$D/draws.tsv" -Doracle.decisions="$D/decisions.tsv" -Doracle.logFrom="$FROM" -Doracle.logTo="$TO" \
  -Doracle.dumpDir="$D/state" -Doracle.dumpTicks="${DUMP_TICKS:-}" -Doracle.dumpEvents="${DUMP_EVENTS:-}" -Doracle.dumpInside="${DUMP_INSIDE:-}" -Doracle.cashLog="$D/cash.tsv" \
  -Xms512m -Xmx1500m -cp "$CP" net.sourceforge.jabm.SimulationManager > run.log 2>&1
# Volcados comprimidos (decisión de Nico, 2026-11-16; reglas-caiani.md, sec. 40): gzip -n (sin nombre ni fecha, así el
# mismo contenido da los mismos bytes y cmp sigue sirviendo). readDump lee .jsonl.gz. COMPRESS=0 los deja sin comprimir.
if [ "${COMPRESS:-1}" = 1 ] && [ -d "$D/state" ]; then find "$D/state" -name '*.jsonl' -exec gzip -n -6 {} +; fi
# Registro de decisiones de JMAB (P3, d1; docs/inventario-decisiones.md), comprimido igual.
if [ "${COMPRESS:-1}" = 1 ] && [ -f "$D/decisions.tsv" ]; then gzip -n -6 "$D/decisions.tsv"; fi
echo "ok $D"
