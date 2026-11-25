#!/bin/bash
# Réplicas de V4 del port: la semilla 70 (cortada por el capital negativo de una cuota, arreglado el 2026-11-19) y los
# reemplazos de las 6 réplicas que cortan por depósito de hogar negativo (12, 31, 41, 50, 82, 96). Regla de Nico, fijada
# antes de correr (2026-11-19): semillas nuevas en orden (101, 102, …) hasta completar 100; si una de reemplazo corta, se
# cuenta y se sigue con la siguiente. Se usan las primeras NEED en orden que terminan con DONE.
# De a P en paralelo (caffeinate). Una semilla de reemplazo se lanza solo si las terminadas con DONE más las que están
# corriendo no alcanzan NEED; si alcanzan, se espera a que terminen y se vuelve a evaluar.
# Uso: run-port-v4-replace.sh [NEED=6] [P=6]   -> reference/p0/runs/port-v4/run-XX/ (registro en tandas.log)
# Norma (docs/arquitectura.md): el script se copia y corre desde la copia.
if [ -z "${PETRI_SCRIPT_COPY:-}" ]; then
  PETRI_REF="$(cd "$(dirname "$0")/.." && pwd)"
  PETRI_SCRIPT_COPY="$(mktemp -t "$(basename "$0").XXXXXX")"
  cp "$0" "$PETRI_SCRIPT_COPY"
  export PETRI_REF PETRI_SCRIPT_COPY
  exec caffeinate -i bash "$PETRI_SCRIPT_COPY" "$@"
fi
set -u
NEED=${1:-6}
P=${2:-6}
OUT="$PETRI_REF/p0/runs/port-v4"
ENGINE="$PETRI_REF/../packages/engine"
LOG="$OUT/tandas.log"
dir() { printf "%s/run-%02d" "$OUT" "$1"; }
one() {
  local seed=$1
  local t0=$(date +%s)
  ( cd "$ENGINE" && SEED="$seed" TICKS=400 OUT="$OUT" npx vitest run -c ../../reference/tools/vitest.tools.config.ts port-v4 > "$OUT/vitest-$seed.log" 2>&1 )
  local code=$?
  echo "semilla $seed: código $code, $(( $(date +%s) - t0 )) s$( [ -f "$(dir "$seed")/DONE" ] || echo ', SIN DONE')" >> "$LOG"
}
running() { jobs -r | wc -l | tr -d ' '; }
echo "inicio $(date '+%F %T'): semilla 70 y reemplazos desde 101 (hacen falta $NEED), $P en paralelo" >> "$LOG"
queue_70=1
next=101
pids=""
seeds_running=""
while :; do
  # Reemplazos terminados con DONE y corriendo (de 101 en adelante).
  ok=0
  s=101
  while [ "$s" -lt "$next" ]; do [ -f "$(dir "$s")/DONE" ] && ok=$((ok + 1)); s=$((s + 1)); done
  live=0
  for x in $seeds_running; do kill -0 "${x#*:}" 2>/dev/null && [ "${x%%:*}" -ge 101 ] && live=$((live + 1)); done
  if [ "$(running)" -lt "$P" ]; then
    if [ "$queue_70" = 1 ]; then
      rm -f "$(dir 70)/DONE"; one 70 & seeds_running="$seeds_running 70:$!"; queue_70=0; continue
    fi
    if [ $((ok + live)) -lt "$NEED" ]; then
      rm -f "$(dir "$next")/DONE"; one "$next" & seeds_running="$seeds_running $next:$!"; next=$((next + 1)); continue
    fi
  fi
  if [ "$(running)" -eq 0 ] && [ "$ok" -ge "$NEED" ]; then break; fi
  sleep 20
done
echo "fin $(date '+%F %T'): reemplazos lanzados 101..$((next - 1)); con DONE: $ok" >> "$LOG"
