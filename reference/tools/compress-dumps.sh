#!/bin/bash
# Comprime en el lugar los volcados de las corridas del oráculo (decisión de Nico, 2026-11-16; reglas-caiani.md, sec. 40).
# Uso: compress-dumps.sh [corrida…]   (sin argumentos: todas las de reference/p0/runs/oracle)
# Por volcado: hash del contenido, gzip -n -6 (sin nombre ni fecha), hash de lo descomprimido; si no coinciden, restaura el
# original y sale con error. Informa por corrida la cantidad de volcados y el tamaño antes y después.
set -eu
REF="$(cd "$(dirname "$0")/.." && pwd)"
O="$REF/p0/runs/oracle"
if [ $# -gt 0 ]; then RUNS="$*"; else RUNS=$(cd "$O" && ls -d */ | tr -d /); fi
for r in $RUNS; do
  st="$O/$r/state"
  [ -d "$st" ] || continue
  n=0
  before=$(du -sk "$st" | cut -f1)
  for f in "$st"/*.jsonl; do
    [ -e "$f" ] || continue
    h1=$(shasum -a 256 < "$f" | cut -d' ' -f1)
    gzip -n -6 "$f"
    h2=$(gunzip -c "$f.gz" | shasum -a 256 | cut -d' ' -f1)
    if [ "$h1" != "$h2" ]; then gunzip "$f.gz"; echo "DISTINTO: $f (restaurado)"; exit 1; fi
    n=$((n+1))
  done
  after=$(du -sk "$st" | cut -f1)
  [ "$n" -gt 0 ] && echo "$r: $n volcados, $((before/1024)) MB -> $((after/1024)) MB"
done
echo fin
