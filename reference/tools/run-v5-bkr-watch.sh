#!/bin/bash
# Vigilancia de quiebras de JMAB (oracle.BankruptcyWatch -> bankruptcy.tsv) en un escenario de V5 (pedido de Nico,
# 2026-11-23): depósito de hogar negativo después del aporte de los dueños en el evento 20, para comparar con la
# frecuencia de los cortes del port por la rama del base que no se porta en ςc = 8, ςk = 40 y γ2 = 0.
# Como run-bkr-watch.sh (P4), con el XML del escenario (V5_SCENARIO), sin registro de sorteos ni de decisiones.
# Uso: run-v5-bkr-watch.sh ESCENARIO DESDE HASTA P   (p. ej. rc8 1 40 6) -> reference/p0/runs/oracle/v5-bkr/<esc>/p3-bkr-s<semilla>/
# Registro: reference/p0/runs/oracle/v5-bkr/watch.log. Las semillas con "ok" en el registro se saltean.
# V5_UNTIL="AAAA-MM-DD HH:MM" (opcional): desde esa hora no arranca semillas nuevas (las que corren terminan); las que
# quedan, sin "ok", para la próxima ventana.
# Norma (docs/arquitectura.md): el script se copia y corre desde la copia.
if [ -z "${PETRI_SCRIPT_COPY:-}" ]; then
  PETRI_REF="$(cd "$(dirname "$0")/.." && pwd)"
  PETRI_SCRIPT_COPY="$(mktemp -t "$(basename "$0").XXXXXX")"
  cp "$0" "$PETRI_SCRIPT_COPY"
  export PETRI_REF PETRI_SCRIPT_COPY
  exec caffeinate -i bash "$PETRI_SCRIPT_COPY" "$@"
fi
set -u
SC=$1; FROM=$2; TO=$3; P=${4:-6}
V5_UNTIL=${V5_UNTIL:-}
OUT="$PETRI_REF/p0/runs/oracle/v5-bkr"
mkdir -p "$OUT/$SC"
LOG="$OUT/watch.log"
TOOLS="$PETRI_REF/tools"
one() {
  local seed=$1 t0
  if grep -q "^$SC semilla $seed: ok" "$LOG" 2>/dev/null; then return 0; fi
  if [ -n "${V5_UNTIL:-}" ] && [ "$(date +%s)" -ge "$(date -j -f "%Y-%m-%d %H:%M" "$V5_UNTIL" +%s)" ]; then
    echo "$SC semilla $seed: salteada (después de $V5_UNTIL)" >> "$LOG"; return 0
  fi
  t0=$(date +%s)
  if env -u PETRI_SCRIPT_COPY -u PETRI_REF V5_SCENARIO="$SC" bash "$TOOLS/run-oracle.sh" "v5-bkr/$SC/p3-bkr-s$seed" "$seed" 400 999999 999999 > /dev/null 2>&1; then
    echo "$SC semilla $seed: ok, $(( $(date +%s) - t0 )) s" >> "$LOG"
  else
    echo "$SC semilla $seed: ERROR (código $?), $(( $(date +%s) - t0 )) s" >> "$LOG"
  fi
}
export -f one
export LOG TOOLS SC V5_UNTIL
echo "inicio $(date '+%F %T'): $SC, semillas $FROM..$TO, $P en paralelo" >> "$LOG"
seq "$FROM" "$TO" | xargs -P "$P" -I{} bash -c 'one {}'
echo "fin $(date '+%F %T'): $SC" >> "$LOG"
