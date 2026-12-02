#!/bin/bash
# Tanda nocturna de P5 (decisiones de Nico, 2026-11-30; plan-port-caiani.md, sec. 7): 81 réplicas del port de 400
# trimestres con port-v4.test.ts y P5_SCENARIO:
#   A, B, Bp (B′) y G0, semillas 1–20 (en ese orden: las cuatro de una semilla, después la siguiente), y el B de la semilla
#   1 otra vez (determinismo, en p5/B-det).
# Máximo 4 en paralelo (CLAUDE.md), con caffeinate -is. Saltea las réplicas con DONE (se puede relanzar). No arranca
# réplicas nuevas con reference/p0/runs/p5/PAUSE ni después de END (HHMM, primer argumento, p. ej. 0745); las que están
# corriendo terminan. Con START (HHMM, tercer argumento, p. ej. 2200) espera hasta esa hora antes de arrancar la primera
# (ventana START–END; sin START, la ventana es 17:00–END: CLAUDE.md, 2026-12-02). P5_SCENARIOS (variable de entorno, por defecto "A B Bp G0
# B-det") elige los escenarios: p. ej. "A Bp G0" deja B y su determinismo para otra noche (Nico, 2026-12-01).
# Salida: reference/p0/runs/p5/<escenario>/run-XX (data/, run.log, knobs.tsv, state-hash-200, state-hash, DONE).
# Registro: reference/p0/runs/p5/tanda.log (con el tamaño de reference/ al empezar y al terminar).
# Uso: [P5_SCENARIOS="A B Bp G0 B-det"] run-p5-night.sh END [P=4] [START]
# Norma (docs/arquitectura.md): el script se copia y corre desde la copia.
if [ -z "${PETRI_SCRIPT_COPY:-}" ]; then
  PETRI_REF="$(cd "$(dirname "$0")/.." && pwd)"
  PETRI_SCRIPT_COPY="$(mktemp -t "$(basename "$0").XXXXXX")"
  cp "$0" "$PETRI_SCRIPT_COPY"
  export PETRI_REF PETRI_SCRIPT_COPY
  exec caffeinate -is bash "$PETRI_SCRIPT_COPY" "$@"
fi
set -u
END=${1:?falta END (HHMM)}
P=${2:-4}
START=${3:-1700}
SCEN=" ${P5_SCENARIOS:-A B Bp G0 B-det} "
[ "$P" -le 4 ] || { echo "más de 4 en paralelo" >&2; exit 2; }
OUT="$PETRI_REF/p0/runs/p5"
LOG="$OUT/tanda.log"
mkdir -p "$OUT"
cd "$PETRI_REF/../packages/engine" || exit 1

allowed() {
  [ -f "$OUT/PAUSE" ] && return 1
  local now
  now=$(date +%H%M)
  # Ventana nocturna: se permite hasta END (si END es de la mañana, también antes de medianoche).
  [ "$((10#$now))" -lt "$((10#$END))" ] || [ "$((10#$now))" -ge "$((10#$START))" ]
}

JOBS=()
for seed in $(seq 1 20); do
  for sc in A B Bp G0; do [[ "$SCEN" == *" $sc "* ]] && JOBS+=("$sc:$sc:$seed"); done
done
[[ "$SCEN" == *" B-det "* ]] && JOBS+=("B:B-det:1")

if [ ! -f "$OUT/PAUSE" ] && ! allowed; then
  echo "$(date '+%F %T') esperando a las $START (escenarios:$SCEN)" >> "$LOG"
  while [ ! -f "$OUT/PAUSE" ] && ! allowed; do sleep 60; done
fi

echo "$(date '+%F %T') tanda P5: ${#JOBS[@]} réplicas (escenarios:$SCEN), de a $P, de $START a $END; reference/ $(du -sk "$PETRI_REF" | cut -f1) KB" >> "$LOG"
for job in "${JOBS[@]}"; do
  IFS=: read -r sc dirname seed <<< "$job"
  rd="$OUT/$dirname/run-$(printf %02d "$seed")"
  [ -f "$rd/DONE" ] && continue
  while [ "$(jobs -rp | wc -l)" -ge "$P" ]; do sleep 20; done
  if ! allowed; then
    echo "$(date '+%F %T') fuera de la ventana o PAUSE: no arrancan más réplicas" >> "$LOG"
    break
  fi
  mkdir -p "$OUT/$dirname"
  (
    P5_SCENARIO=$sc SEED=$seed TICKS=400 OUT="$OUT/$dirname" \
      npx vitest run -c ../../reference/tools/vitest.tools.config.ts port-v4 > "$OUT/$dirname/vitest-$seed.log" 2>&1
    code=$?
    echo "$(date '+%F %T') $dirname semilla $seed exit $code$( [ -f "$rd/DONE" ] && echo ' DONE' || echo ' sin DONE')" >> "$LOG"
  ) &
done
wait
echo "$(date '+%F %T') tanda P5 terminada: $(ls "$OUT"/*/run-*/DONE 2>/dev/null | wc -l | tr -d ' ') réplicas con DONE; reference/ $(du -sk "$PETRI_REF" | cut -f1) KB" >> "$LOG"
