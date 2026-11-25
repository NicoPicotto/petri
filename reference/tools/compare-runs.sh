#!/bin/bash
# Compara byte a byte dos corridas del oráculo (pedido de Nico, 2026-11-16: verificación de que el registro de decisiones,
# d1, solo observa). Uso: compare-runs.sh <corrida vieja> <corrida nueva>
# Compara draws.tsv, cash.tsv, bankruptcy.tsv, clean.tsv, data/*.csv y todos los volcados (state/*.jsonl.gz, comprimidos con
# gzip -n: el mismo contenido da los mismos bytes) que estén en las dos. Informa lo que falta de un lado. Sale con error si
# algo difiere.
set -u
O="$(cd "$(dirname "$0")/.." && pwd)/p0/runs/oracle"
A="$O/$1"; B="$O/$2"
bad=0; same=0; onlyA=0; onlyB=0
check() { # $1 = ruta relativa
  if [ -f "$A/$1" ] && [ -f "$B/$1" ]; then
    if cmp -s "$A/$1" "$B/$1"; then same=$((same+1)); else echo "DISTINTO: $1"; bad=$((bad+1)); fi
  elif [ -f "$A/$1" ]; then echo "solo en $1 vieja: $1"; onlyA=$((onlyA+1))
  elif [ -f "$B/$1" ]; then echo "solo en la nueva: $1"; onlyB=$((onlyB+1)); fi
}
for f in draws.tsv cash.tsv bankruptcy.tsv clean.tsv reserves.tsv bonds.tsv; do check "$f"; done
for f in $( (cd "$A" && ls data/*.csv state/*.jsonl.gz 2>/dev/null; cd "$B" && ls data/*.csv state/*.jsonl.gz 2>/dev/null) | sort -u ); do check "$f"; done
echo "iguales: $same, distintos: $bad, solo en la vieja: $onlyA, solo en la nueva: $onlyB"
[ "$bad" -eq 0 ]
