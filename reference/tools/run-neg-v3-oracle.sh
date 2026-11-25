#!/bin/bash
# Corridas del oráculo candidatas para el V3 de la rama del depósito de hogar negativo (pedido de Nico, 2026-11-24;
# propuesta en pendientes.md, sin portar todavía). Escenario γ2 = 0 (V5_SCENARIO=g2-0), con volcados de todos los eventos
# de los ticks elegidos (como las p3-t*: inicio del tick y después de cada evento 0–37, 74 y 75) y registro de sorteos y
# decisiones de esos ticks. Casos (de reference/p0/runs/oracle/v5-bkr/conteo.txt):
#   s2  tick 91       evento 20, chico (−0,00027)
#   s6  tick 204      evento 21, grande (−29,05)
#   s29 tick 207      evento 21, grande (−35,86)
#   s11 ticks 222–223 evento 21 del 222 (−0,0066) y evento 20 del 223 (−0,0072): el evento 24 del 222 en el medio
# Las 4 en paralelo (máximo de CLAUDE.md), con caffeinate. Salida: reference/p0/runs/oracle/p5-neg-g20-s<semilla>/.
# Registro: reference/p0/runs/oracle/p5-neg.log (con el tamaño de reference/ antes y después).
if [ -z "${PETRI_SCRIPT_COPY:-}" ]; then
  PETRI_REF="$(cd "$(dirname "$0")/.." && pwd)"
  PETRI_SCRIPT_COPY="$(mktemp -t "$(basename "$0").XXXXXX")"
  cp "$0" "$PETRI_SCRIPT_COPY"
  export PETRI_REF PETRI_SCRIPT_COPY
  exec caffeinate -i bash "$PETRI_SCRIPT_COPY" "$@"
fi
set -u
REF="$PETRI_REF"
LOG="$REF/p0/runs/oracle/p5-neg.log"
evs() { local out="" t e; for t in "$@"; do for e in $(seq 0 37) 74 75; do out="$out,$t:$e"; done; done; echo "${out#,}"; }
one() {
  local seed=$1 from=$2 to=$3 t0; t0=$(date +%s)
  if env -u PETRI_SCRIPT_COPY -u PETRI_REF V5_SCENARIO=g2-0 DUMP_TICKS="$(seq "$from" "$to" | paste -sd, -)" DUMP_EVENTS="$(evs $(seq "$from" "$to"))" \
    bash "$REF/tools/run-oracle.sh" "p5-neg-g20-s$seed" "$seed" "$to" "$from" "$to" > /dev/null 2>&1; then
    echo "$(date '+%F %T') s$seed ticks ${from}–${to}: ok, $(( $(date +%s) - t0 )) s" >> "$LOG"
  else
    echo "$(date '+%F %T') s$seed ticks ${from}–${to}: ERROR (código $?)" >> "$LOG"
  fi
}
echo "$(date '+%F %T') inicio; reference/ $(du -sk "$REF" | cut -f1) KB" >> "$LOG"
one 2 91 91 &
one 6 204 204 &
one 29 207 207 &
one 11 222 223 &
wait
echo "$(date '+%F %T') fin; reference/ $(du -sk "$REF" | cut -f1) KB" >> "$LOG"
