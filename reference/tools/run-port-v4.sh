#!/bin/bash
# Réplicas de V4 del port (plan aprobado por Nico, 2026-11-17): semillas DESDE..HASTA, de a P en paralelo, con caffeinate.
# Cada réplica es un proceso de vitest con port-v4.test.ts y queda en reference/p0/runs/port-v4/run-XX/ (data/, run.log,
# DONE si terminó sin error). Las que ya tienen DONE se saltean. Tandas acordadas: 1..50, revisión, 51..100.
# Uso: run-port-v4.sh 1 50 6
# Después: python3 -I analyze_baseline.py ../p0/runs/port-v4 --out ../p0/runs/port-100.json
#          python3 -I v4_compare.py ../p0/runs/resumen-100.json ../p0/runs/port-100.json
# Norma (docs/arquitectura.md): el script se copia y corre desde la copia.
if [ -z "${PETRI_SCRIPT_COPY:-}" ]; then
  PETRI_REF="$(cd "$(dirname "$0")/.." && pwd)"
  PETRI_SCRIPT_COPY="$(mktemp -t "$(basename "$0").XXXXXX")"
  cp "$0" "$PETRI_SCRIPT_COPY"
  export PETRI_REF PETRI_SCRIPT_COPY
  exec bash "$PETRI_SCRIPT_COPY" "$@"
fi
set -u
FROM=${1:-1}
TO=${2:-50}
P=${3:-6}
OUT="$PETRI_REF/p0/runs/port-v4"
ENGINE="$PETRI_REF/../packages/engine"
mkdir -p "$OUT"
one() {
  local seed=$1
  local d
  d=$(printf "%s/run-%02d" "$OUT" "$seed")
  if [ -f "$d/DONE" ]; then return 0; fi
  local t0=$(date +%s)
  ( cd "$ENGINE" && SEED="$seed" TICKS=400 OUT="$OUT" npx vitest run -c ../../reference/tools/vitest.tools.config.ts port-v4 > "$OUT/vitest-$seed.log" 2>&1 )
  local code=$?
  echo "semilla $seed: código $code, $(( $(date +%s) - t0 )) s$( [ -f "$d/DONE" ] || echo ', SIN DONE')" >> "$OUT/tandas.log"
}
export -f one
export OUT ENGINE
echo "inicio $(date '+%F %T'): semillas $FROM..$TO, $P en paralelo" >> "$OUT/tandas.log"
seq "$FROM" "$TO" | caffeinate -i xargs -P "$P" -I{} bash -c 'one {}'
echo "fin $(date '+%F %T'): $(ls "$OUT"/run-*/DONE 2>/dev/null | wc -l | tr -d ' ') réplicas con DONE" >> "$OUT/tandas.log"
