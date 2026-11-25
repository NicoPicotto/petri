#!/bin/bash
# V5 del .jar del paper (criterio fijado con Nico el 2026-11-20; plan-port-caiani.md, sec. 4): réplicas DESDE..HASTA de
# cada escenario, de a P en paralelo, con caffeinate. Uso: run-v5-jar.sh DESDE HASTA P   (primera tanda: 1 25 4)
#
# Cada réplica corre en su propia copia del lanzador (con enlaces al .jar y a sensitivity_lib desde la segunda tanda): reference/p0/runs/v5-jar/<esc>/run-XX/,
# sin semilla fija (como V4), con numSimulations = 1 y el XML del escenario (v5_scenario.py: cambia solo sus líneas y
# falla si el XML no es el del lanzador). Una réplica con DONE no se repite; una sin DONE se rehace desde cero.
#
# Orden: réplica por réplica, los 8 escenarios de ςc, ςk, γ1 y γ2; después los 2 de σ (sc05, sc15: solo las empresas
# de consumo, Nico 2026-11-21).
#
# Ventana (corridas largas fuera del horario de Nico, y una noche por vez: Nico, 2026-11-20): una réplica arranca solo
# si la hora está en la ventana de reference/p0/runs/v5-jar/window.conf (líneas START=HHMM y END=HHMM; se relee antes de
# cada réplica) y no existe reference/p0/runs/v5-jar/PAUSE. Si no, la réplica se saltea (queda sin DONE, para la noche
# siguiente) y la tanda termina sola: no espera a otra noche. Las réplicas en curso terminan (~18 min de a 4).
# Registro: reference/p0/runs/v5-jar/tandas.log.
#
# Norma (docs/arquitectura.md): no se edita un script mientras lo usa una corrida larga; se copia y corre desde la copia.
if [ -z "${PETRI_SCRIPT_COPY:-}" ]; then
  PETRI_REF="$(cd "$(dirname "$0")/.." && pwd)"
  PETRI_SCRIPT_COPY="$(mktemp -t "$(basename "$0").XXXXXX")"
  cp "$0" "$PETRI_SCRIPT_COPY"
  export PETRI_REF PETRI_SCRIPT_COPY
  exec caffeinate -i bash "$PETRI_SCRIPT_COPY" "$@"
fi
set -u
FROM=${1:?DESDE}
TO=${2:?HASTA}
P=${3:-4}
REF="$PETRI_REF"
OUT="$REF/p0/runs/v5-jar"
mkdir -p "$OUT"
[ -f "$OUT/window.conf" ] || printf 'START=2200\nEND=0800\n' > "$OUT/window.conf"
LOG="$OUT/tandas.log"
# Las herramientas que se usan también se copian: si se editan durante la tanda, la tanda no cambia.
TOOLS="$(mktemp -d -t v5-jar-tools.XXXXXX)"
cp "$REF/tools/v5_scenario.py" "$TOOLS/"

allowed() {
  [ -f "$OUT/PAUSE" ] && return 1
  local start end now until lim
  # UNTIL=AAAA-MM-DD HH:MM (ventana de varios días, Nico 2026-11-21): permitido hasta esa hora; si no, START/END diarios.
  until=$(sed -n 's/^UNTIL=\(.*\)$/\1/p' "$OUT/window.conf")
  if [ -n "$until" ]; then
    lim=$(date -j -f "%Y-%m-%d %H:%M" "$until" +%s 2>/dev/null) || return 1
    [ "$(date +%s)" -lt "$lim" ]
    return
  fi
  start=$(sed -n 's/^START=\([0-9]\{4\}\)$/\1/p' "$OUT/window.conf")
  end=$(sed -n 's/^END=\([0-9]\{4\}\)$/\1/p' "$OUT/window.conf")
  [ -n "$start" ] && [ -n "$end" ] || return 1
  now=$(date +%H%M)
  if [ "$start" -le "$end" ]; then
    [ "$((10#$now))" -ge "$((10#$start))" ] && [ "$((10#$now))" -lt "$((10#$end))" ]
  else
    [ "$((10#$now))" -ge "$((10#$start))" ] || [ "$((10#$now))" -lt "$((10#$end))" ]
  fi
}

one() {
  local s=${1%%:*} i=${1##*:} d
  d=$(printf "%s/%s/run-%02d" "$OUT" "$s" "$i")
  if [ -f "$d/DONE" ]; then return 0; fi
  if ! allowed; then echo "$(date '+%F %T') $s $i salteada (fuera de la ventana o PAUSE)" >> "$LOG"; return 0; fi
  rm -rf "$d"; mkdir -p "$d"
  # Enlaces al .jar y a sensitivity_lib de paper-launcher/ (aprobados por Nico el 2026-11-21; prueba en
  # reference/p0/runs/v5-link-test2: mismas clases desde los mismos archivos); el resto se copia (el XML se edita).
  for f in "$REF/paper-launcher/"*; do
    case "$(basename "$f")" in
      benchmarkModel.jar|sensitivity_lib) ln -s "$f" "$d/$(basename "$f")" ;;
      *) cp -R "$f" "$d/" ;;
    esac
  done
  if ! python3 -I "$TOOLS/v5_scenario.py" "$s" "$d/Model/modelFile.xml"; then
    echo "$(date '+%F %T') $s $i ERROR escenario" >> "$LOG"; return 1
  fi
  sed -i '' 's/<property name="numSimulations" value="5"\/>/<property name="numSimulations" value="1"\/>/' "$d/Model/mainFile.xml"
  grep -q '<property name="numSimulations" value="1"/>' "$d/Model/mainFile.xml" || { echo "$(date '+%F %T') $s $i ERROR numSimulations" >> "$LOG"; return 1; }
  mkdir -p "$d/data"
  echo "$(date '+%F %T') $s $i start" >> "$LOG"
  ( cd "$d" && /usr/bin/time -p java -Djava.awt.headless=true -Djabm.config=Model/mainFile.xml \
      -Xms512m -Xmx1500m -jar benchmarkModel.jar > run.log 2>&1 )
  local rc=$?
  [ $rc -eq 0 ] && touch "$d/DONE"
  echo "$(date '+%F %T') $s $i exit $rc" >> "$LOG"
}
export -f one allowed
export REF OUT LOG TOOLS

SIGMA="sc05 sc15"
OTHERS=$(python3 -I "$TOOLS/v5_scenario.py" --list | grep -v -x -e sc05 -e sc15)
{
  for i in $(seq "$FROM" "$TO"); do for s in $OTHERS; do echo "$s:$i"; done; done
  for i in $(seq "$FROM" "$TO"); do for s in $SIGMA; do echo "$s:$i"; done; done
} > "$OUT/queue-$FROM-$TO.txt"
echo "$(date '+%F %T') tanda $FROM-$TO, de a $P: $(wc -l < "$OUT/queue-$FROM-$TO.txt" | tr -d ' ') réplicas en cola" >> "$LOG"
xargs -P "$P" -I{} bash -c 'one {}' < "$OUT/queue-$FROM-$TO.txt"
echo "$(date '+%F %T') tanda $FROM-$TO terminada: $(ls "$OUT"/*/run-*/DONE 2>/dev/null | wc -l | tr -d ' ') réplicas con DONE en total" >> "$LOG"
