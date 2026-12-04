#!/bin/bash
# Arnés de medición de P6 (paso 3) en Safari. Con `pnpm --filter @petri/app bench` corriendo (puerto 5174):
#   packages/app/scripts/bench-safari.sh <parallel|solo> <trimestres> <etiqueta>
# Abre bench.html con auto=1 en Safari (`open -a Safari`: queda una pestaña abierta) y, mientras corre, muestrea la memoria
# residente de los procesos WebContent de Safari (los workers son hilos de ese proceso: reference/tools/p6-mem-sampler.py,
# salida <etiqueta>-safari-rss.tsv). Espera el archivo de resultados que guarda el servidor (hasta 20 minutos). Sale con
# código 1 si la página informó un error o se venció el tiempo.
set -uo pipefail
MODE=$1; TICKS=$2; LABEL=$3
ROOT="$(cd "$(dirname "$0")/../../.." && pwd)"
OUT="$ROOT/reference/p0/runs/p6/bench"
RESULT="$OUT/$LABEL-result.json"
mkdir -p "$OUT"
rm -f "$RESULT" "$OUT/$LABEL-marks.jsonl"
python3 -I "$ROOT/reference/tools/p6-mem-sampler.py" com.apple.WebKit.WebContent "$OUT/$LABEL-safari-rss.tsv" &
SAMPLER=$!
sleep 2
open -a Safari "http://localhost:5174/bench.html?ticks=$TICKS&mode=$MODE&label=$LABEL&auto=1&blank=1"
for _ in $(seq 1 600); do
  [ -f "$RESULT" ] && break
  sleep 2
done
sleep 2
kill $SAMPLER
if [ ! -f "$RESULT" ]; then echo "[bench-safari] se venció el tiempo"; exit 1; fi
if python3 -I -c "import json,sys; sys.exit(1 if json.load(open('$RESULT')).get('error') else 0)"; then
  echo "[bench-safari] listo: $RESULT"
else
  echo "[bench-safari] la página informó un error:"; python3 -I -c "import json; print(json.load(open('$RESULT'))['error'])"; exit 1
fi
