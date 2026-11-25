#!/bin/bash
# Regeneración de los volcados del final del tick (74, 75 y los de adentro del 75; aprobada por Nico, 2026-11-16).
# Uso: merge-end-dumps.sh <corrida> <tick>
# Compara la corrida nueva reference/p0/runs/oracle/<corrida>-end con la existente <corrida>:
# - byte a byte, todo volcado que esté en las dos (state/*.jsonl o *.jsonl.gz, comprimidos con gzip -n);
# - los sorteos del tick (draws.tsv, líneas con ronda = tick).
# Si todo coincide, mueve a la existente los volcados que no tenía y clean.tsv, y borra <corrida>-end.
# Si algo no coincide, no mueve nada y sale con error.
set -eu
REF="$(cd "$(dirname "$0")/.." && pwd)"
O="$REF/p0/runs/oracle"
NAME=$1; T=$2
OLD="$O/$NAME"; NEW="$O/$NAME-end"
[ -d "$OLD/state" ] && [ -d "$NEW/state" ] || { echo "falta $OLD o $NEW"; exit 1; }
n=0
for f in "$NEW"/state/*.jsonl "$NEW"/state/*.jsonl.gz; do
  [ -e "$f" ] || continue
  b=$(basename "$f")
  if [ -f "$OLD/state/$b" ]; then
    cmp -s "$f" "$OLD/state/$b" || { echo "DISTINTO: $b"; exit 1; }
    n=$((n+1))
  fi
done
[ "$n" -gt 0 ] || { echo "ningún volcado en común"; exit 1; }
cmp -s <(awk -F'\t' -v t="$T" '$2==t' "$NEW/draws.tsv") <(awk -F'\t' -v t="$T" '$2==t' "$OLD/draws.tsv") || { echo "DISTINTO: sorteos del tick $T"; exit 1; }
moved=""
for f in "$NEW"/state/*.jsonl "$NEW"/state/*.jsonl.gz; do
  [ -e "$f" ] || continue
  b=$(basename "$f")
  if [ ! -f "$OLD/state/$b" ]; then mv "$f" "$OLD/state/$b"; moved="$moved $b"; fi
done
mv "$NEW/clean.tsv" "$OLD/clean.tsv"
rm -rf "$NEW"
echo "ok $NAME: $n volcados idénticos, sorteos del tick $T idénticos; movidos:$moved clean.tsv"
