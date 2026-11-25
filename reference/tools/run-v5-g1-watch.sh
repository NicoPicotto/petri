#!/bin/bash
# Vigilancia del oráculo en el escenario γ1 = 0 de V5 (pedido de Nico, 2026-11-21; plan-port-caiani.md, sec. 4, enmienda 1):
# antes de correr el port en γ1 = 0, ver si JMAB alcanza, durante el colapso, ramas que el port no tiene.
# Corre el oráculo (fuente 2015 instrumentado, con todas sus vigilancias: BankruptcyWatch, BondWatch, ReservesWatch,
# CleanWatch, CashWatch) con V5_SCENARIO=g1-0, 400 trimestres, sin registro de sorteos ni de decisiones
# (logFrom = logTo = 999999). Salida: reference/p0/runs/oracle/v5-g1w/p3-rsv-s<semilla>/ (el nombre p3-rsv-s es el que
# esperan rsv-summary.py y clean-summary.py). Registro: reference/p0/runs/oracle/v5-g1w/watch.log.
# Uso: run-v5-g1-watch.sh "1 2 3" P   (~38 min por semilla sola en el base; de a P en paralelo, con caffeinate)
# Norma (docs/arquitectura.md): el script se copia y corre desde la copia.
if [ -z "${PETRI_SCRIPT_COPY:-}" ]; then
  PETRI_REF="$(cd "$(dirname "$0")/.." && pwd)"
  PETRI_SCRIPT_COPY="$(mktemp -t "$(basename "$0").XXXXXX")"
  cp "$0" "$PETRI_SCRIPT_COPY"
  export PETRI_REF PETRI_SCRIPT_COPY
  exec caffeinate -i bash "$PETRI_SCRIPT_COPY" "$@"
fi
set -u
SEEDS=${1:-"1 2 3"}; P=${2:-3}
OUT="$PETRI_REF/p0/runs/oracle/v5-g1w"
mkdir -p "$OUT"
LOG="$OUT/watch.log"
TOOLS="$PETRI_REF/tools"
one() {
  local seed=$1 t0
  if grep -q "^semilla $seed: ok" "$LOG" 2>/dev/null; then return 0; fi
  t0=$(date +%s)
  if env -u PETRI_SCRIPT_COPY -u PETRI_REF V5_SCENARIO=g1-0 bash "$TOOLS/run-oracle.sh" "v5-g1w/p3-rsv-s$seed" "$seed" 400 999999 999999 > /dev/null 2>&1; then
    echo "semilla $seed: ok, $(( $(date +%s) - t0 )) s" >> "$LOG"
  else
    echo "semilla $seed: ERROR (código $?), $(( $(date +%s) - t0 )) s" >> "$LOG"
  fi
}
export -f one
export LOG TOOLS
echo "inicio $(date '+%F %T'): semillas $SEEDS, $P en paralelo" >> "$LOG"
echo $SEEDS | tr ' ' '\n' | xargs -P "$P" -I{} bash -c 'one {}'
echo "fin $(date '+%F %T')" >> "$LOG"
