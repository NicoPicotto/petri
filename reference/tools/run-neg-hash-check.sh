#!/bin/bash
# Control de hash del depósito de hogar negativo portado (pedido de Nico, 2026-11-25: "donde la rama no corre, nada cambia").
# Espera a DESDE (corridas largas solo de noche, CLAUDE.md) y corre réplicas completas del port (port-v4.test.ts, 400
# trimestres) con el motor de packages/engine/src tal como esté a esa hora, en dos tandas (máximo 4 en paralelo):
#   1) base, semillas 1, 3 y 4, y rc1 (ςc = 1), semilla 1;
#   2) rc1, semilla 2, y g2-004 (γ2 = 0,04), semilla 1.
# Compara el hash del estado final con el de referencia: base, port-v4-check-p5/run-0X; V5, v5-port/<escenario>/run-0X
# (motor 38e6d99a28f22bba, el de antes del cambio). Con caffeinate (también mientras espera); termina solo, sin esperar
# otra noche. Salida: reference/p0/runs/port-v4-check-neg/<base|rc1|g2-004>/run-XX y hash-check.txt (con el tamaño de
# reference/ antes y después).
# Uso: run-neg-hash-check.sh "AAAA-MM-DD HH:MM"
# Norma (docs/arquitectura.md): el script se copia y corre desde la copia.
if [ -z "${PETRI_SCRIPT_COPY:-}" ]; then
  PETRI_REF="$(cd "$(dirname "$0")/.." && pwd)"
  PETRI_SCRIPT_COPY="$(mktemp -t "$(basename "$0").XXXXXX")"
  cp "$0" "$PETRI_SCRIPT_COPY"
  export PETRI_REF PETRI_SCRIPT_COPY
  exec caffeinate -i bash "$PETRI_SCRIPT_COPY" "$@"
fi
set -u
RUNS="$PETRI_REF/p0/runs"
OUT="$RUNS/port-v4-check-neg"
LOG="$OUT/hash-check.txt"
mkdir -p "$OUT"
start=$(date -j -f "%Y-%m-%d %H:%M" "$1" +%s) || exit 1
echo "lanzado $(date '+%F %T'), espera a $1" >> "$LOG"
while [ "$(date +%s)" -lt "$start" ]; do sleep 30; done
cd "$PETRI_REF/../packages/engine" || exit 1
echo "inicio $(date '+%F %T'); reference/ $(du -sk "$PETRI_REF" | cut -f1) KB" >> "$LOG"
# Una réplica: escenario ("base" sin V5_SCENARIO), semilla.
one() {
  local esc=$1 seed=$2 dir="$OUT/$1"
  mkdir -p "$dir"
  if [ "$esc" = base ]; then
    env -u PETRI_SCRIPT_COPY -u PETRI_REF SEED=$seed TICKS=400 OUT="$dir" npx vitest run -c ../../reference/tools/vitest.tools.config.ts port-v4 > "$dir/vitest-$seed.log" 2>&1
  else
    env -u PETRI_SCRIPT_COPY -u PETRI_REF V5_SCENARIO=$esc SEED=$seed TICKS=400 OUT="$dir" npx vitest run -c ../../reference/tools/vitest.tools.config.ts port-v4 > "$dir/vitest-$seed.log" 2>&1
  fi
  echo "$esc semilla $seed exit $? ($(date '+%F %T'))" >> "$LOG"
}
compare() {
  local esc=$1 seed=$2 ref=$3 rd
  rd="run-$(printf %02d "$seed")"
  local a b v
  a=$(cat "$OUT/$esc/$rd/state-hash" 2>/dev/null); b=$(cat "$RUNS/$ref/$rd/state-hash" 2>/dev/null)
  [ -n "$a" ] && [ "$a" = "$b" ] && v=IGUAL || v=DISTINTO
  echo "$esc semilla $seed: $v ($a contra $b de $ref)" >> "$LOG"
}
one base 1 & one base 3 & one base 4 & one rc1 1 &
wait
one rc1 2 & one g2-004 1 &
wait
for s in 1 3 4; do compare base $s port-v4-check-p5; done
compare rc1 1 v5-port/rc1
compare rc1 2 v5-port/rc1
compare g2-004 1 v5-port/g2-004
echo "fin $(date '+%F %T'); reference/ $(du -sk "$PETRI_REF" | cut -f1) KB" >> "$LOG"
