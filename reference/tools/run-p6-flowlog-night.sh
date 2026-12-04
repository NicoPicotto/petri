#!/bin/bash
# Verificaciones largas del registro de flujos en columnas (P6, paso 6b, opción (a); pedido de Nico, 2026-12-03), en la
# ventana de 17:00 a 07:45. Todo en secuencia, salvo el hash en el 400 (3 réplicas en paralelo, tope 4). Registro en
# reference/p0/runs/p6/night/cadena.log (código de cada paso, con hora); salidas completas en oracle/ y p6/.
# Parte 1 (solo el motor):
#   1. pnpm test:v3 (V3 completo);
#   2. control de las anotaciones del error de entrada (input-error-check, con sus umbrales);
#   3. hash del estado final en el 400 de las semillas 1, 3 y 4 contra los de P5 (run-port-hash-check.sh, referencia p5/A).
# Parte 2 (navegadores), recién cuando existe p6/night/paso7-listo (la app no cambia más) y antes de las 07:45:
#   4. servidor del arnés (puerto 5174);
#   5. Chrome: arnés en paralelo y de a uno (20 trimestres) y memoria viva (--gc, 6 trimestres);
#   6. Safari: arnés en paralelo y de a uno (20 trimestres);
#   7. app hasta el 400 en Chrome contra P5 (e2e) e importación del archivo en Safari;
#   8. resumen (p6-bench-summary.py -flowlog) y apagado del servidor.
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
NIGHT="$RUNS/p6/night"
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
say "cadena iniciada; reference/ $(du -sk "$PETRI_REF" | cut -f1) KB"

# --- Parte 1 ---
cd "$ROOT" || exit 1
step "pnpm test:v3" bash -c "pnpm test:v3 > '$RUNS/oracle/p6-flowlog-test-v3.log' 2>&1"
say "  test:v3: $(grep -cE 'Errors|Unhandled' "$RUNS/oracle/p6-flowlog-test-v3.log") líneas con Errors/Unhandled; $(grep -E 'Tests +[0-9]' "$RUNS/oracle/p6-flowlog-test-v3.log" | tail -1)"
cd "$ROOT/packages/engine" || exit 1
step "control de las anotaciones" bash -c "npx vitest run -c ../../reference/tools/vitest.tools.config.ts input-error-check > '$RUNS/oracle/p6-flowlog-input-error-check.log' 2>&1"
say "  control: $(grep -cE 'Errors|Unhandled' "$RUNS/oracle/p6-flowlog-input-error-check.log") líneas con Errors/Unhandled"
step "hash en el 400, semillas 1, 3 y 4" env -u PETRI_SCRIPT_COPY -u PETRI_REF bash "$PETRI_REF/tools/run-port-hash-check.sh" p6/night/hash-check "1:p5/A 3:p5/A 4:p5/A"
say "  $(grep -E 'semilla' "$RUNS/p6/night/hash-check/hash-check.txt" | tr '\n' ';')"
say "  $(cat "$RUNS/p6/night/hash-check/exits.txt" 2>/dev/null | tr '\n' ';')"

# --- Parte 2 ---
say "esperando p6/night/paso7-listo para los navegadores"
until [ -f "$NIGHT/paso7-listo" ]; do
  if [ "$(date +%H%M)" -ge 0745 ] && [ "$(date +%H%M)" -lt 1700 ]; then say "son las 07:45 sin paso7-listo: no se corren los navegadores"; exit 1; fi
  sleep 30
done
cd "$ROOT/packages/app" || exit 1
pnpm bench > "$NIGHT/bench-server.log" 2>&1 &
SERVER=$!
for _ in $(seq 1 60); do curl -s -o /dev/null http://localhost:5174/bench.html && break; sleep 1; done
say "servidor del arnés: $(curl -s -o /dev/null -w '%{http_code}' http://localhost:5174/bench.html)"
B="$RUNS/p6/bench"
step "Chrome en paralelo" bash -c "node scripts/bench-chrome.mjs --ticks 20 --mode parallel --label chrome-parallel-flowlog > '$B/chrome-parallel-flowlog.log' 2>&1"
step "Chrome de a uno" bash -c "node scripts/bench-chrome.mjs --ticks 20 --mode solo --label chrome-solo-flowlog > '$B/chrome-solo-flowlog.log' 2>&1"
step "Chrome memoria viva" bash -c "node scripts/bench-chrome.mjs --ticks 6 --mode solo --gc 1 --label chrome-solo-gc-flowlog > '$B/chrome-solo-gc-flowlog.log' 2>&1"
# Safari: con la pantalla despierta (-d), como en las mediciones del paso 3.
step "Safari en paralelo" caffeinate -dis scripts/bench-safari.sh parallel 20 safari-parallel-flowlog
step "Safari de a uno" caffeinate -dis scripts/bench-safari.sh solo 20 safari-solo-flowlog
step "app hasta el 400 en Chrome contra P5" bash -c "node scripts/e2e-caiani.mjs --until 400 --label e2e-t400-p5-flowlog --p5 1 > '$RUNS/p6/app/e2e-t400-p5-flowlog.log' 2>&1"
step "importación en Safari" bash -c "caffeinate -dis scripts/verify-safari.sh e2e-t400-p5-flowlog/downloads/petri-caiani-s1-t400.json safari-verify-t400-flowlog > '$RUNS/p6/app/safari-verify-t400-flowlog.log' 2>&1"
step "resumen del arnés" bash -c "python3 -I '$PETRI_REF/tools/p6-bench-summary.py' -flowlog > '$B/summary-flowlog.log' 2>&1"
kill $SERVER 2>/dev/null
P=$(lsof -nP -iTCP:5174 -sTCP:LISTEN -t); [ -n "$P" ] && kill $P  # el proceso de vite no se llama "vite --config…": se apaga por el puerto
say "servidor apagado; reference/ $(du -sk "$PETRI_REF" | cut -f1) KB"
say "cadena terminada"
touch "$NIGHT/DONE"
