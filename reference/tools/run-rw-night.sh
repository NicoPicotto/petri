#!/bin/bash
# Tanda del experimento R3.15 (decisiones de Nico, 2026-12-05; plan-port-caiani.md, sec. 7, "Experimento R3.15"): 81 réplicas
# del port de 400 trimestres con port-v4.test.ts y P5_SCENARIO, semillas 1–20:
#   Ao (P5_SCENARIO=A), G0o (G0), Ac y G0c (A y G0 con la extensión R3.15 desde el 201), y G0c de la semilla 1 otra vez
#   (determinismo, en rw/G0c-det).
# Orden (Nico, 2026-12-05): primero Ao de las semillas 1, 3 y 4 como COMPUERTA: su hash del estado final (400) tiene que ser
# idéntico al de reference/p0/runs/port-v4-check-p5/run-XX/state-hash (perilla apagada = base); si alguna no da (o no
# termina), la tanda para sin arrancar nada más. Después, el resto, de a una semilla (Ao, G0o, Ac, G0c), y G0c-det.
# Máximo 4 en paralelo (CLAUDE.md), con caffeinate -is. Saltea las réplicas con DONE (se puede relanzar; la compuerta se
# vuelve a comprobar con lo que haya). No arranca réplicas nuevas con reference/p0/runs/rw/PAUSE ni fuera de la ventana
# START–END (HHMM; por defecto 1700–0745, CLAUDE.md); las que están corriendo terminan. Si se lanza fuera de la ventana,
# espera a START.
# Salida: reference/p0/runs/rw/<escenario>/run-XX (data/, run.log, knobs.tsv, state-hash-200, state-hash, DONE).
# Registro: reference/p0/runs/rw/tanda.log (tamaño de reference/ al empezar y al terminar, en KB de du -k y en GiB).
# Uso: run-rw-night.sh [END=0745] [P=4] [START=1700]
# Norma (docs/arquitectura.md): el script se copia y corre desde la copia.
if [ -z "${PETRI_SCRIPT_COPY:-}" ]; then
  PETRI_REF="$(cd "$(dirname "$0")/.." && pwd)"
  PETRI_SCRIPT_COPY="$(mktemp -t "$(basename "$0").XXXXXX")"
  cp "$0" "$PETRI_SCRIPT_COPY"
  export PETRI_REF PETRI_SCRIPT_COPY
  exec caffeinate -is bash "$PETRI_SCRIPT_COPY" "$@"
fi
set -u
END=${1:-0745}
P=${2:-4}
START=${3:-1700}
[ "$P" -le 4 ] || { echo "más de 4 en paralelo" >&2; exit 2; }
OUT="$PETRI_REF/p0/runs/rw"
REF="$PETRI_REF/p0/runs/port-v4-check-p5"
LOG="$OUT/tanda.log"
mkdir -p "$OUT"
cd "$PETRI_REF/../packages/engine" || exit 1

size() {
  local kb
  kb=$(du -sk "$PETRI_REF" | cut -f1)
  echo "$kb KB (du -k; $(awk -v k="$kb" 'BEGIN { printf "%.2f", k / 1048576 }') GiB)"
}

allowed() {
  [ -f "$OUT/PAUSE" ] && return 1
  local now
  now=$(date +%H%M)
  [ "$((10#$now))" -lt "$((10#$END))" ] || [ "$((10#$now))" -ge "$((10#$START))" ]
}

launch() { # escenario carpeta semilla
  local sc=$1 dirname=$2 seed=$3
  local rd="$OUT/$dirname/run-$(printf %02d "$seed")"
  [ -f "$rd/DONE" ] && return 0
  while [ "$(jobs -rp | wc -l)" -ge "$P" ]; do sleep 20; done
  if ! allowed; then
    echo "$(date '+%F %T') fuera de la ventana o PAUSE: no arrancan más réplicas" >> "$LOG"
    return 1
  fi
  mkdir -p "$OUT/$dirname"
  (
    P5_SCENARIO=$sc SEED=$seed TICKS=400 OUT="$OUT/$dirname" \
      npx vitest run -c ../../reference/tools/vitest.tools.config.ts port-v4 > "$OUT/$dirname/vitest-$seed.log" 2>&1
    code=$?
    echo "$(date '+%F %T') $dirname semilla $seed exit $code$( [ -f "$rd/DONE" ] && echo ' DONE' || echo ' sin DONE')" >> "$LOG"
  ) &
}

if [ ! -f "$OUT/PAUSE" ] && ! allowed; then
  echo "$(date '+%F %T') esperando a las $START" >> "$LOG"
  while [ ! -f "$OUT/PAUSE" ] && ! allowed; do sleep 60; done
fi

echo "$(date '+%F %T') tanda R3.15: 81 réplicas, de a $P, de $START a $END; reference/ $(size)" >> "$LOG"

# 1. Compuerta: Ao de las semillas 1, 3 y 4 contra port-v4-check-p5.
for seed in 1 3 4; do launch A Ao "$seed" || exit 1; done
wait
gate=ok
for seed in 1 3 4; do
  rr=$(printf %02d "$seed")
  got=$(cat "$OUT/Ao/run-$rr/state-hash" 2>/dev/null)
  want=$(cat "$REF/run-$rr/state-hash" 2>/dev/null)
  if [ -n "$got" ] && [ "$got" = "$want" ]; then
    echo "$(date '+%F %T') compuerta: Ao semilla $seed, hash del 400 idéntico a port-v4-check-p5 ($got)" >> "$LOG"
  else
    echo "$(date '+%F %T') compuerta: Ao semilla $seed DISTINTO o faltante (Ao: ${got:-ninguno}; port-v4-check-p5: ${want:-ninguno})" >> "$LOG"
    gate=fail
  fi
done
if [ "$gate" != ok ]; then
  echo "$(date '+%F %T') COMPUERTA NO PASA: la tanda para; reference/ $(size)" >> "$LOG"
  exit 3
fi

# 2. El resto.
for seed in $(seq 1 20); do
  for pair in A:Ao G0:G0o Ac:Ac G0c:G0c; do
    IFS=: read -r sc dirname <<< "$pair"
    launch "$sc" "$dirname" "$seed" || break 2
  done
done
launch G0c G0c-det 1
wait
echo "$(date '+%F %T') tanda R3.15 terminada: $(ls "$OUT"/*/run-*/DONE 2>/dev/null | wc -l | tr -d ' ') réplicas con DONE; reference/ $(size)" >> "$LOG"
