#!/bin/bash
# Control de hash después de un cambio del arnés o del motor (pedido de Nico): corre réplicas completas del port
# (port-v4.test.ts, base sin escenario) de las semillas dadas, todas en paralelo (máximo 4, regla de CLAUDE.md), con
# caffeinate, y compara el hash del estado final con el de referencia de cada semilla.
# Uso: run-port-hash-check.sh OUT "SEMILLA:CARPETA_REF ..."   (p. ej. port-v4-check-ev "1:port-v4-check-p5 2:port-v4")
#   OUT y CARPETA_REF, relativas a reference/p0/runs. Registro: OUT/exits.txt y OUT/hash-check.txt.
if [ -z "${PETRI_SCRIPT_COPY:-}" ]; then
  PETRI_REF="$(cd "$(dirname "$0")/.." && pwd)"
  PETRI_SCRIPT_COPY="$(mktemp -t "$(basename "$0").XXXXXX")"
  cp "$0" "$PETRI_SCRIPT_COPY"
  export PETRI_REF PETRI_SCRIPT_COPY
  exec caffeinate -i bash "$PETRI_SCRIPT_COPY" "$@"
fi
set -u
RUNS="$PETRI_REF/p0/runs"
OUT="$RUNS/$1"
PAIRS=($2)
[ "${#PAIRS[@]}" -le 4 ] || { echo "más de 4 en paralelo" >&2; exit 2; }
mkdir -p "$OUT"
cd "$PETRI_REF/../packages/engine" || exit 1
echo "inicio $(date '+%F %T'): ${PAIRS[*]}; reference/ $(du -sk "$PETRI_REF" | cut -f1) KB" > "$OUT/hash-check.txt"
for p in "${PAIRS[@]}"; do
  seed=${p%%:*}
  ( SEED=$seed TICKS=400 OUT="$OUT" npx vitest run -c ../../reference/tools/vitest.tools.config.ts port-v4 > "$OUT/vitest-$seed.log" 2>&1
    echo "semilla $seed exit $?" >> "$OUT/exits.txt" ) &
done
wait
for p in "${PAIRS[@]}"; do
  seed=${p%%:*}; ref=${p#*:}; rd="run-$(printf %02d "$seed")"
  a=$(cat "$OUT/$rd/state-hash" 2>/dev/null); b=$(cat "$RUNS/$ref/$rd/state-hash" 2>/dev/null)
  [ -n "$a" ] && [ "$a" = "$b" ] && v=IGUAL || v=DISTINTO
  echo "semilla $seed: $v ($a contra $b de $ref)" >> "$OUT/hash-check.txt"
done
echo "fin $(date '+%F %T'); reference/ $(du -sk "$PETRI_REF" | cut -f1) KB" >> "$OUT/hash-check.txt"
