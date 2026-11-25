#!/bin/bash
# Una noche de V5 (orden de Nico, 2026-11-21), en serie, con caffeinate y sin nada en paralelo:
#   a) vigilancia del oráculo en γ1 = 0, semillas 1, 2 y 3 (run-v5-g1-watch.sh; ~1 h de a 3);
#   b) σ rehecho solo con las empresas de consumo: réplicas 1–25 de sc05 y sc15 (run-v5-jar.sh 1 25 P: los otros 8
#      escenarios ya tienen DONE y se saltean);
#   c) segunda tanda: réplicas 26–50 de los 10 escenarios (run-v5-jar.sh 26 50 P), salteando lo que tenga DONE;
#   d) lado del port (Nico, 2026-11-21): 50 réplicas por escenario en los 9 que no son γ1 = 0 (run-v5-port.py), con las
#      reglas de reemplazo y de parada del criterio. γ1 = 0 espera el informe de la vigilancia.
# Cada paso arranca cuando termina el anterior; nunca dos en paralelo.
# Ventana: reference/p0/runs/v5-jar/window.conf (UNTIL=AAAA-MM-DD HH:MM, o START=HHMM y END=HHMM). Si se lanza antes de
# START, espera a START (solo esta vez). a) arranca solo dentro de la ventana; b), c) y d) no arrancan réplicas fuera de
# la ventana ni con reference/p0/runs/v5-jar/PAUSE y terminan solas: lo que no entra queda sin DONE para la próxima
# ventana que indique Nico.
# Registro: reference/p0/runs/v5-jar/tandas.log (b y c) y reference/p0/runs/oracle/v5-g1w/watch.log (a).
# Uso: run-v5-night.sh [P del .jar, 6] [P del port, 8]
# Norma (docs/arquitectura.md): el script se copia y corre desde la copia.
if [ -z "${PETRI_SCRIPT_COPY:-}" ]; then
  PETRI_REF="$(cd "$(dirname "$0")/.." && pwd)"
  PETRI_SCRIPT_COPY="$(mktemp -t "$(basename "$0").XXXXXX")"
  cp "$0" "$PETRI_SCRIPT_COPY"
  export PETRI_REF PETRI_SCRIPT_COPY
  exec caffeinate -i bash "$PETRI_SCRIPT_COPY" "$@"
fi
set -u
JAR_P=${1:-6}
PORT_P=${2:-8}
REF="$PETRI_REF"
OUT="$REF/p0/runs/v5-jar"
LOG="$OUT/tandas.log"
CONF="$OUT/window.conf"
mkdir -p "$OUT"

allowed() {
  [ -f "$OUT/PAUSE" ] && return 1
  local start end now until lim
  # UNTIL=AAAA-MM-DD HH:MM (ventana de varios días, Nico 2026-11-21): permitido hasta esa hora; si no, START/END diarios.
  until=$(sed -n 's/^UNTIL=\(.*\)$/\1/p' "$CONF")
  if [ -n "$until" ]; then
    lim=$(date -j -f "%Y-%m-%d %H:%M" "$until" +%s 2>/dev/null) || return 1
    [ "$(date +%s)" -lt "$lim" ]
    return
  fi
  start=$(sed -n 's/^START=\([0-9]\{4\}\)$/\1/p' "$CONF")
  end=$(sed -n 's/^END=\([0-9]\{4\}\)$/\1/p' "$CONF")
  [ -n "$start" ] && [ -n "$end" ] || return 1
  now=$(date +%H%M)
  if [ "$start" -le "$end" ]; then
    [ "$((10#$now))" -ge "$((10#$start))" ] && [ "$((10#$now))" -lt "$((10#$end))" ]
  else
    [ "$((10#$now))" -ge "$((10#$start))" ] || [ "$((10#$now))" -lt "$((10#$end))" ]
  fi
}
run() { env -u PETRI_SCRIPT_COPY -u PETRI_REF bash "$@"; }

[ -f "$CONF" ] || { echo "$(date '+%F %T') noche: falta $CONF" >> "$LOG"; exit 1; }
echo "$(date '+%F %T') noche de V5: ventana $(tr '\n' ' ' < "$CONF"), .jar de a $JAR_P, port de a $PORT_P" >> "$LOG"
while ! allowed; do
  [ -f "$OUT/PAUSE" ] && { echo "$(date '+%F %T') noche: PAUSE, no arranca" >> "$LOG"; exit 0; }
  sleep 60
done

echo "$(date '+%F %T') noche a) vigilancia de γ1 = 0" >> "$LOG"
run "$REF/tools/run-v5-g1-watch.sh" "1 2 3" 3
echo "$(date '+%F %T') noche a) terminada: $(grep -c ': ok' "$REF/p0/runs/oracle/v5-g1w/watch.log" 2>/dev/null) semillas ok" >> "$LOG"

if allowed; then
  echo "$(date '+%F %T') noche b) σ rehecho (sc05, sc15, réplicas 1–25)" >> "$LOG"
  run "$REF/tools/run-v5-jar.sh" 1 25 "$JAR_P"
fi
if allowed; then
  echo "$(date '+%F %T') noche c) segunda tanda (réplicas 26–50)" >> "$LOG"
  run "$REF/tools/run-v5-jar.sh" 26 50 "$JAR_P"
fi
if allowed; then
  echo "$(date '+%F %T') noche d) lado del port (9 escenarios, sin γ1 = 0), de a $PORT_P" >> "$LOG"
  python3 -I "$REF/tools/run-v5-port.py" "$PORT_P"
  echo "$(date '+%F %T') noche d) terminada: $(head -1 "$REF/p0/runs/v5-port/estado.txt" 2>/dev/null)" >> "$LOG"
fi
echo "$(date '+%F %T') noche terminada: $(ls "$OUT"/*/run-*/DONE 2>/dev/null | wc -l | tr -d ' ') réplicas con DONE en total (incluye las 50 de σ fuera del criterio)" >> "$LOG"
