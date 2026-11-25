#!/bin/bash
# Paso 5 de d1 (aprobado por Nico, 2026-11-16; docs/inventario-decisiones.md): vuelve a correr las corridas de referencia
# del V3 con el registro de decisiones del oráculo (`decisions.tsv`) y sin volcados, con la misma semilla, las mismas
# rondas y la misma ventana de registro que la corrida original. Por cada una:
# - compara `draws.tsv` byte a byte con el de la original (el registro solo observa: tienen que ser idénticos);
# - si es idéntico, mueve `decisions.tsv.gz` a la corrida original y borra la corrida nueva;
# - si no, no mueve nada, deja la corrida nueva para mirarla y sigue con la siguiente.
# Uso: rerun-decisions.sh  (secuencial; salida en reference/p0/runs/oracle/rerun-decisions.log)
# Norma (docs/arquitectura.md): no se edita un script mientras lo usa una corrida larga; por eso se copia y corre desde la copia.
if [ -z "${PETRI_SCRIPT_COPY:-}" ]; then
  PETRI_REF="$(cd "$(dirname "$0")/.." && pwd)"
  PETRI_SCRIPT_COPY="$(mktemp -t "$(basename "$0").XXXXXX")"
  cp "$0" "$PETRI_SCRIPT_COPY"
  export PETRI_REF PETRI_SCRIPT_COPY
  exec bash "$PETRI_SCRIPT_COPY" "$@"
fi
set -u
REF="$PETRI_REF"
O="$REF/p0/runs/oracle"
LOG="$O/rerun-decisions.log"
# corrida semilla rondas desde hasta (la ventana de draws.tsv de la original)
RUNS="p3-t1 12345 1 -1 1
p3-t50 12345 50 50 50
p3-t81 12345 81 81 81
p3-t108 12345 108 108 108
p3-s102-t293 102 293 293 293
p3-t128 12345 128 128 128
p3-s102-t300 102 300 300 300
p3-t146 12345 146 146 146
p3-t161 12345 161 161 161
p3-s102-t292 102 293 292 293
p3-s104-t103 104 103 103 103"
echo "$(date +%H:%M:%S) inicio" >> "$LOG"
echo "$RUNS" | while read -r name seed rounds from to; do
  new="$name-dec"
  start=$(date +%s)
  if ! "$REF/tools/run-oracle.sh" "$new" "$seed" "$rounds" "$from" "$to" > /dev/null 2>&1; then
    echo "$(date +%H:%M:%S) $name: FALLÓ la corrida del oráculo" >> "$LOG"
    continue
  fi
  secs=$(( $(date +%s) - start ))
  if cmp -s "$O/$name/draws.tsv" "$O/$new/draws.tsv"; then
    lines=$(gunzip -c "$O/$new/decisions.tsv.gz" | wc -l | tr -d ' ')
    mv "$O/$new/decisions.tsv.gz" "$O/$name/decisions.tsv.gz"
    rm -rf "$O/$new"
    echo "$(date +%H:%M:%S) $name: draws.tsv idéntico; decisions.tsv.gz movido ($lines decisiones; ${secs} s)" >> "$LOG"
  else
    echo "$(date +%H:%M:%S) $name: draws.tsv DISTINTO (no se movió nada; queda $new para mirar; ${secs} s)" >> "$LOG"
  fi
done
echo "$(date +%H:%M:%S) fin" >> "$LOG"
