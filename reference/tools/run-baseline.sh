#!/bin/bash
# Corre N réplicas del escenario base del .jar del paper, de a P en paralelo.
# Cada réplica en su propia copia del lanzador: reference/p0/runs/baseline/run-XX/
# Uso: run-baseline.sh N P
# Norma (docs/arquitectura.md): no se edita un script mientras lo usa una corrida larga. Por las dudas,
# el script se copia y corre desde la copia (bash lee los scripts de a pedazos mientras los ejecuta).
if [ -z "${PETRI_SCRIPT_COPY:-}" ]; then
  PETRI_REF="$(cd "$(dirname "$0")/.." && pwd)"
  PETRI_SCRIPT_COPY="$(mktemp -t "$(basename "$0").XXXXXX")"
  cp "$0" "$PETRI_SCRIPT_COPY"
  export PETRI_REF PETRI_SCRIPT_COPY
  exec bash "$PETRI_SCRIPT_COPY" "$@"
fi
set -u
N=${1:-25}
P=${2:-4}
REF="$PETRI_REF"
OUT="$REF/p0/runs/baseline"
mkdir -p "$OUT"

one() {
  local i=$1
  local d
  d=$(printf "%s/run-%02d" "$OUT" "$i")
  if [ -f "$d/DONE" ]; then return 0; fi
  rm -rf "$d"; mkdir -p "$d"
  cp -R "$REF/paper-launcher/." "$d/"
  sed -i '' 's/<property name="numSimulations" value="5"\/>/<property name="numSimulations" value="1"\/>/' "$d/Model/mainFile.xml"
  mkdir -p "$d/data"
  ( cd "$d" && /usr/bin/time -p java -Djava.awt.headless=true -Djabm.config=Model/mainFile.xml \
      -Xms512m -Xmx1500m -jar benchmarkModel.jar > run.log 2>&1 ) \
    && touch "$d/DONE"
}
export -f one
export REF OUT
seq 1 "$N" | xargs -P "$P" -I{} bash -c 'one {}'
echo "done: $(ls "$OUT"/run-*/DONE 2>/dev/null | wc -l) / $N"
