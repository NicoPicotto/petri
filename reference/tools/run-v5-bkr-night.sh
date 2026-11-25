#!/bin/bash
# Noche de la vigilancia del depósito de hogar negativo en V5 (Nico, 2026-11-23): espera a DESDE y corre, en serie, 40
# semillas del oráculo en ςc = 8, ςk = 40 y γ2 = 0 (run-v5-bkr-watch.sh ESC 1 40 6), sin arrancar semillas desde HASTA.
# Con caffeinate (también mientras espera) y sin nada en paralelo. Registro: reference/p0/runs/oracle/v5-bkr/watch.log.
# Uso: run-v5-bkr-night.sh "AAAA-MM-DD HH:MM" "AAAA-MM-DD HH:MM"   (desde, hasta)
# Norma (docs/arquitectura.md): el script se copia y corre desde la copia.
if [ -z "${PETRI_SCRIPT_COPY:-}" ]; then
  PETRI_REF="$(cd "$(dirname "$0")/.." && pwd)"
  PETRI_SCRIPT_COPY="$(mktemp -t "$(basename "$0").XXXXXX")"
  cp "$0" "$PETRI_SCRIPT_COPY"
  export PETRI_REF PETRI_SCRIPT_COPY
  exec caffeinate -i bash "$PETRI_SCRIPT_COPY" "$@"
fi
set -u
FROM="$1"; UNTIL="$2"
LOG="$PETRI_REF/p0/runs/oracle/v5-bkr/watch.log"
mkdir -p "$(dirname "$LOG")"
start=$(date -j -f "%Y-%m-%d %H:%M" "$FROM" +%s) || exit 1
date -j -f "%Y-%m-%d %H:%M" "$UNTIL" +%s > /dev/null || exit 1
echo "noche: lanzada $(date '+%F %T'), espera a $FROM, sin semillas nuevas desde $UNTIL" >> "$LOG"
while [ "$(date +%s)" -lt "$start" ]; do sleep 30; done
for sc in rc8 rk40 g2-0; do
  env -u PETRI_SCRIPT_COPY -u PETRI_REF V5_UNTIL="$UNTIL" bash "$PETRI_REF/tools/run-v5-bkr-watch.sh" "$sc" 1 40 6
done
echo "noche terminada $(date '+%F %T'): $(grep -c ': ok' "$LOG") semillas ok en total" >> "$LOG"
