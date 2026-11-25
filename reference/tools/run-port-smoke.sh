#!/bin/bash
# Prueba de humo de P4 (plan aprobado por Nico, 2026-11-17): N semillas del port × TICKS trimestres en modo PRNG, de a P
# en paralelo, con caffeinate (la Mac no se duerme). Cada semilla es un proceso de vitest con port-timing.test.ts.
# Uso (desde cualquier lado): run-port-smoke.sh "1 2 3 4 5 6" 6 400
# Salidas: reference/p0/runs/oracle/port-timing-smoke-s<semilla>.{tsv,progress,log}; resumen en port-smoke.log.
# Norma (docs/arquitectura.md): el script se copia y corre desde la copia.
if [ -z "${PETRI_SCRIPT_COPY:-}" ]; then
  PETRI_REF="$(cd "$(dirname "$0")/.." && pwd)"
  PETRI_SCRIPT_COPY="$(mktemp -t "$(basename "$0").XXXXXX")"
  cp "$0" "$PETRI_SCRIPT_COPY"
  export PETRI_REF PETRI_SCRIPT_COPY
  exec bash "$PETRI_SCRIPT_COPY" "$@"
fi
set -u
SEEDS=${1:-"1 2 3 4 5 6"}
P=${2:-6}
TICKS=${3:-400}
OUT="$PETRI_REF/p0/runs/oracle"
ENGINE="$PETRI_REF/../packages/engine"
one() {
  local seed=$1
  local t0=$(date +%s)
  ( cd "$ENGINE" && TAG="smoke-s$seed" SEED="$seed" TICKS="$TICKS" npx vitest run -c ../../reference/tools/vitest.tools.config.ts port-timing > "$OUT/port-timing-smoke-s$seed.log" 2>&1 )
  local code=$?
  echo "semilla $seed: código $code, $(( $(date +%s) - t0 )) s" >> "$OUT/port-smoke.log"
}
export -f one
export OUT ENGINE TICKS
echo "inicio $(date '+%F %T'): semillas $SEEDS, $P en paralelo, $TICKS ticks" > "$OUT/port-smoke.log"
echo $SEEDS | tr ' ' '\n' | caffeinate -i xargs -P "$P" -I{} bash -c 'one {}'
echo "fin $(date '+%F %T')" >> "$OUT/port-smoke.log"
