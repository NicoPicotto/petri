#!/bin/bash
# Verificaciones largas del registro de flujos en columnas (P6, paso 6b, opción (a); pedido de Nico, 2026-12-03), en la
# ventana de 17:00 a 07:45. Todo en secuencia, salvo el hash en el 400 (3 réplicas en paralelo, tope 4). Registro en
# reference/p0/runs/p6/night/cadena.log (código de cada paso, con hora); salidas completas en oracle/ y p6/.
# Parte 1 (solo el motor):
#   0. (desde el 2026-12-04) warm:caiani --check, A y B desde el archivo contra P5, jsc;
#   1. pnpm test:v3 (V3 completo);
#   2. control de las anotaciones del error de entrada (input-error-check, con sus umbrales);
#   3. hash del estado final en el 400 de las semillas 1, 3 y 4 contra los de P5 (run-port-hash-check.sh, referencia p5/A).
# Parte 2 (navegadores), recién cuando existe p6/night/paso7-listo (la app no cambia más) y antes de las 07:45:
#   4. servidor del arnés (puerto 5174);
#   5. Chrome: arnés en paralelo y de a uno (20 trimestres) y memoria viva (--gc, 6 trimestres);
#   6. Safari: arnés en paralelo y de a uno (20 trimestres);
#   7. app hasta el 400 en Chrome contra P5 (e2e) e importación del archivo en Safari;
#   8. resumen (p6-bench-summary.py -flowlog) y apagado del servidor.
# Uso (2026-12-04, para repetirla después de la opción (b)): run-p6-flowlog-night.sh [SUFIJO] [HHMM]
#   SUFIJO (por defecto flowlog): etiquetas y salidas `*-SUFIJO`; carpeta p6/night (flowlog) o p6/night-SUFIJO.
#   HHMM: espera hasta esa hora para arrancar (p. ej. 1700, el comienzo de la ventana de corridas largas).
#   Con WAIT_FLAG=1, la parte 2 espera la marca `paso7-listo` en la carpeta (así corrió la del 2026-12-03).
# Como los demás scripts de corridas largas, se copia a un archivo temporal y sigue desde la copia.
if [ -z "${PETRI_SCRIPT_COPY:-}" ]; then
  PETRI_REF="$(cd "$(dirname "$0")/.." && pwd)"
  PETRI_SCRIPT_COPY="$(mktemp -t "$(basename "$0").XXXXXX")"
  cp "$0" "$PETRI_SCRIPT_COPY"
  export PETRI_REF PETRI_SCRIPT_COPY
  exec caffeinate -is bash "$PETRI_SCRIPT_COPY" "$@"
fi
set -u
ROOT="$(cd "$PETRI_REF/.." && pwd)"
RUNS="$PETRI_REF/p0/runs"
SUF="${1:-flowlog}"
START_AT="${2:-}"
if [ "$SUF" = flowlog ]; then NIGHT="$RUNS/p6/night"; else NIGHT="$RUNS/p6/night-$SUF"; fi
LOG="$NIGHT/cadena.log"
mkdir -p "$NIGHT"
say() { echo "$(date '+%F %T') $*" >> "$LOG"; }
step() { # step <nombre> <comando…>: corre y anota el código
  local name=$1; shift
  say "inicio: $name"
  "$@"
  local code=$?
  say "fin: $name, código $code"
  return $code
}
if [ -n "$START_AT" ]; then
  say "esperando las $START_AT para arrancar"
  until [ "$(date +%H%M)" -ge "$START_AT" ] || [ "$(date +%H%M)" -lt 0745 ]; do sleep 30; done
fi
say "cadena iniciada (sufijo $SUF); reference/ $(du -sk "$PETRI_REF" | cut -f1) KB"

# --- Parte 1 ---
# Controles del estado precalentado (agregados el 2026-12-04 para la opción (b)): archivo al día, A y B desde el archivo hasta
# el 400 contra P5 (en paralelo) y JavaScriptCore contra Node.
cd "$ROOT/packages/engine" || exit 1
step "warm:caiani --check" bash -c "pnpm warm:caiani --check > '$NIGHT/warm-check.log' 2>&1"
step "A y B desde el archivo contra P5" bash -c "(SCENARIO=A npx vitest run -c ../../reference/tools/vitest.tools.config.ts p6-warm-replay > '$NIGHT/warm-replay-A.log' 2>&1; echo \$? > '$NIGHT/warm-replay-A.exit') & (SCENARIO=B npx vitest run -c ../../reference/tools/vitest.tools.config.ts p6-warm-replay > '$NIGHT/warm-replay-B.log' 2>&1; echo \$? > '$NIGHT/warm-replay-B.exit') & wait; [ \"\$(cat '$NIGHT/warm-replay-A.exit')\" = 0 ] && [ \"\$(cat '$NIGHT/warm-replay-B.exit')\" = 0 ]"
say "  $(grep -h RESULTADO "$RUNS/p6/warm-replay-A/informe.txt" "$RUNS/p6/warm-replay-B/informe.txt" | tr '\n' ';')"
step "JavaScriptCore contra Node" bash -c "'$PETRI_REF/tools/p6-jsc-check.sh' > '$NIGHT/jsc-check.log' 2>&1"
cd "$ROOT" || exit 1
step "pnpm test:v3" bash -c "pnpm test:v3 > '$RUNS/oracle/p6-$SUF-test-v3.log' 2>&1"
say "  test:v3: $(grep -cE 'Errors|Unhandled' "$RUNS/oracle/p6-$SUF-test-v3.log") líneas con Errors/Unhandled; $(grep -E 'Tests +[0-9]' "$RUNS/oracle/p6-$SUF-test-v3.log" | tail -1)"
cd "$ROOT/packages/engine" || exit 1
step "control de las anotaciones" bash -c "npx vitest run -c ../../reference/tools/vitest.tools.config.ts input-error-check > '$RUNS/oracle/p6-$SUF-input-error-check.log' 2>&1"
say "  control: $(grep -cE 'Errors|Unhandled' "$RUNS/oracle/p6-$SUF-input-error-check.log") líneas con Errors/Unhandled"
step "hash en el 400, semillas 1, 3 y 4" env -u PETRI_SCRIPT_COPY -u PETRI_REF bash "$PETRI_REF/tools/run-port-hash-check.sh" "${NIGHT#$RUNS/}/hash-check" "1:p5/A 3:p5/A 4:p5/A"
say "  $(grep -E 'semilla' "$NIGHT/hash-check/hash-check.txt" | tr '\n' ';')"
say "  $(cat "$NIGHT/hash-check/exits.txt" 2>/dev/null | tr '\n' ';')"

# --- Parte 2 ---
[ "${WAIT_FLAG:-0}" = 1 ] && say "esperando $NIGHT/paso7-listo para los navegadores"
until [ "${WAIT_FLAG:-0}" != 1 ] || [ -f "$NIGHT/paso7-listo" ]; do
  if [ "$(date +%H%M)" -ge 0745 ] && [ "$(date +%H%M)" -lt 1700 ]; then say "son las 07:45 sin paso7-listo: no se corren los navegadores"; exit 1; fi
  sleep 30
done
cd "$ROOT/packages/app" || exit 1
pnpm bench > "$NIGHT/bench-server.log" 2>&1 &
SERVER=$!
for _ in $(seq 1 60); do curl -s -o /dev/null http://localhost:5174/bench.html && break; sleep 1; done
say "servidor del arnés: $(curl -s -o /dev/null -w '%{http_code}' http://localhost:5174/bench.html)"
B="$RUNS/p6/bench"
step "Chrome en paralelo" bash -c "node scripts/bench-chrome.mjs --ticks 20 --mode parallel --label chrome-parallel-$SUF > '$B/chrome-parallel-$SUF.log' 2>&1"
step "Chrome de a uno" bash -c "node scripts/bench-chrome.mjs --ticks 20 --mode solo --label chrome-solo-$SUF > '$B/chrome-solo-$SUF.log' 2>&1"
step "Chrome memoria viva" bash -c "node scripts/bench-chrome.mjs --ticks 6 --mode solo --gc 1 --label chrome-solo-gc-$SUF > '$B/chrome-solo-gc-$SUF.log' 2>&1"
# Safari: con la pantalla despierta (-d), como en las mediciones del paso 3.
step "Safari en paralelo" caffeinate -dis scripts/bench-safari.sh parallel 20 safari-parallel-$SUF
step "Safari de a uno" caffeinate -dis scripts/bench-safari.sh solo 20 safari-solo-$SUF
step "app hasta el 400 en Chrome contra P5" bash -c "node scripts/e2e-caiani.mjs --until 400 --label e2e-t400-p5-$SUF --p5 1 > '$RUNS/p6/app/e2e-t400-p5-$SUF.log' 2>&1"
step "importación en Safari" bash -c "caffeinate -dis scripts/verify-safari.sh e2e-t400-p5-$SUF/downloads/petri-caiani-s1-t400.json safari-verify-t400-$SUF > '$RUNS/p6/app/safari-verify-t400-$SUF.log' 2>&1"
step "resumen del arnés" bash -c "python3 -I '$PETRI_REF/tools/p6-bench-summary.py' -$SUF > '$B/summary-$SUF.log' 2>&1"
kill $SERVER 2>/dev/null
P=$(lsof -nP -iTCP:5174 -sTCP:LISTEN -t); [ -n "$P" ] && kill $P  # el proceso de vite no se llama "vite --config…": se apaga por el puerto
say "servidor apagado; reference/ $(du -sk "$PETRI_REF" | cut -f1) KB"
say "cadena terminada"
touch "$NIGHT/DONE"
