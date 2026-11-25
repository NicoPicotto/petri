#!/bin/bash
# V4 final del port (P4, regla de Nico fijada antes de correr, 2026-11-19).
#   - port-v4-100: las réplicas 1–100 con DONE (93 + la 70) más los primeros reemplazos con DONE en orden (101, 102, …)
#     hasta completar 100. Las 6 que cortan por depósito de hogar negativo (12, 31, 41, 50, 82, 96) no tienen DONE.
#   - port-v4-94: solo las originales 1–100 con DONE, para mostrar que da lo mismo.
# Arma cada conjunto como carpeta de enlaces a reference/p0/runs/port-v4/run-XX, corre analyze_baseline.py y
# v4_compare.py contra resumen-100.json (las 100 del .jar). Falla si no se llega a 100 o a 94.
# Uso (desde cualquier lado): bash reference/tools/v4-final.sh
set -eu
REF="$(cd "$(dirname "$0")/.." && pwd)"
RUNS="$REF/p0/runs"
SRC="$RUNS/port-v4"
mk() { rm -rf "$RUNS/$1"; mkdir "$RUNS/$1"; }
mk port-v4-100
mk port-v4-94
orig=0
for s in $(seq 1 100); do
  d=$(printf "run-%02d" "$s")
  if [ -f "$SRC/$d/DONE" ]; then
    ln -s "$SRC/$d" "$RUNS/port-v4-100/$d"
    ln -s "$SRC/$d" "$RUNS/port-v4-94/$d"
    orig=$((orig + 1))
  fi
done
n=$orig
used=""
s=101
while [ "$n" -lt 100 ] && [ -d "$SRC/run-$s" ]; do
  if [ -f "$SRC/run-$s/DONE" ]; then ln -s "$SRC/run-$s" "$RUNS/port-v4-100/run-$s"; n=$((n + 1)); used="$used $s"; fi
  s=$((s + 1))
done
echo "originales con DONE: $orig; reemplazos usados:$used; total: $n"
[ "$orig" -eq 94 ] || { echo "se esperaban 94 originales con DONE"; exit 1; }
[ "$n" -eq 100 ] || { echo "no se llega a 100"; exit 1; }
for set in 100 94; do
  python3 -I "$REF/tools/analyze_baseline.py" "$RUNS/port-v4-$set" --out "$RUNS/port-$set.json" > "$RUNS/port-$set.txt"
  code=0
  python3 -I "$REF/tools/v4_compare.py" "$RUNS/resumen-100.json" "$RUNS/port-$set.json" > "$RUNS/v4-compare-$set.txt" || code=$?
  echo "v4_compare $set: código $code"
done
