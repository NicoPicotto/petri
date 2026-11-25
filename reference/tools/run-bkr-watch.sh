#!/bin/bash
# Vigilancia de quiebras de JMAB (oracle.BankruptcyWatch -> bankruptcy.tsv) en más semillas, sin registro de sorteos ni de
# decisiones (logFrom = logTo = 999999). Pedido de Nico (2026-11-18, P4): medir en JMAB el depósito de hogar negativo
# después del aporte de los dueños (FirmBankruptcyFireSales), que cortó 8 de las 50 réplicas del port.
# Uso: run-bkr-watch.sh DESDE HASTA P   (p. ej. 107 136 6) -> reference/p0/runs/oracle/p3-bkr-s<semilla>/
# Registro: reference/p0/runs/oracle/bkr-watch.log. Las que ya tienen bankruptcy.tsv y "ok" en el registro se saltean.
# Norma (docs/arquitectura.md): el script se copia y corre desde la copia.
if [ -z "${PETRI_SCRIPT_COPY:-}" ]; then
  PETRI_REF="$(cd "$(dirname "$0")/.." && pwd)"
  PETRI_SCRIPT_COPY="$(mktemp -t "$(basename "$0").XXXXXX")"
  cp "$0" "$PETRI_SCRIPT_COPY"
  export PETRI_REF PETRI_SCRIPT_COPY
  exec bash "$PETRI_SCRIPT_COPY" "$@"
fi
set -u
FROM=$1; TO=$2; P=${3:-6}
LOG="$PETRI_REF/p0/runs/oracle/bkr-watch.log"
TOOLS="$PETRI_REF/tools"
one() {
  local seed=$1
  if grep -q "^semilla $seed: ok" "$LOG" 2>/dev/null; then return 0; fi
  local t0=$(date +%s)
  if env -u PETRI_SCRIPT_COPY -u PETRI_REF bash "$TOOLS/run-oracle.sh" "p3-bkr-s$seed" "$seed" 400 999999 999999 > /dev/null 2>&1; then
    echo "semilla $seed: ok, $(( $(date +%s) - t0 )) s" >> "$LOG"
  else
    echo "semilla $seed: ERROR (código $?), $(( $(date +%s) - t0 )) s" >> "$LOG"
  fi
}
export -f one
export LOG TOOLS
echo "inicio $(date '+%F %T'): semillas $FROM..$TO, $P en paralelo" >> "$LOG"
seq "$FROM" "$TO" | caffeinate -i xargs -P "$P" -I{} bash -c 'one {}'
echo "fin $(date '+%F %T')" >> "$LOG"
