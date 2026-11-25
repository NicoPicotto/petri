#!/bin/bash
# Regeneración de los volcados del final del tick en las corridas de ALL_RUNS (aprobada por Nico, 2026-11-16):
# por cada corrida, una corrida aparte <corrida>-end con los volcados del principio del tick, del 37, del 74, del 75 y
# los de adentro del 75 (DUMP_INSIDE), y después merge-end-dumps.sh (comparación byte a byte y movida).
# Tanda A (ticks altos, en paralelo) y después tanda B. Uso: regen-end.sh  (salida en reference/p0/runs/oracle/regen-end.log)
set -u
REF="$(cd "$(dirname "$0")/.." && pwd)"
LOG="$REF/p0/runs/oracle/regen-end.log"
one() {
  local name=$1 seed=$2 t=$3
  DUMP_TICKS=$t DUMP_EVENTS="$t:37,$t:74,$t:75" DUMP_INSIDE="$t:75" "$REF/tools/run-oracle.sh" "$name-end" "$seed" "$t" "$t" "$t" > /dev/null 2>&1 \
    && "$REF/tools/merge-end-dumps.sh" "$name" "$t" >> "$LOG" 2>&1 || echo "FALLÓ $name" >> "$LOG"
  echo "$(date +%H:%M:%S) terminó $name" >> "$LOG"
}
echo "$(date +%H:%M:%S) tanda A" >> "$LOG"
for r in "p3-s102-t292 102 292" "p3-s102-t293 102 293" "p3-s102-t300 102 300" "p3-t161 12345 161" "p3-t146 12345 146" "p3-t133 12345 133"; do
  one $r &
done
wait
echo "$(date +%H:%M:%S) tanda B" >> "$LOG"
for r in "p3-t128 12345 128" "p3-t108 12345 108" "p3-t81 12345 81" "p3-t50 12345 50"; do
  one $r &
done
wait
echo "$(date +%H:%M:%S) fin" >> "$LOG"
