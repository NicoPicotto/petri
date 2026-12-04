#!/bin/bash
# P6, paso 6: importa en Safari un archivo de corrida exportado en otro navegador y lee la verificación. Con
# `pnpm --filter @petri/app bench` corriendo (puerto 5174, sirve reference/p0/runs/p6/app/ en /__p6-bench/file/):
#   packages/app/scripts/verify-safari.sh <ruta del archivo dentro de reference/p0/runs/p6/app/> <etiqueta>
# Abre la app en Safari con ?verify=…&report=<etiqueta> (`open -a Safari`: queda una pestaña abierta). La app reproduce
# la corrida desde el estado precalentado, compara los hashes y manda el resultado (con los ms por trimestre) al servidor,
# que lo guarda en reference/p0/runs/p6/bench/<etiqueta>-result.json. Mientras tanto muestrea la memoria residente de los
# procesos WebContent (<etiqueta>-safari-rss.tsv). Sale con código 0 solo si la reproducción queda verificada.
set -uo pipefail
FILE=$1; LABEL=$2
ROOT="$(cd "$(dirname "$0")/../../.." && pwd)"
OUT="$ROOT/reference/p0/runs/p6/bench"
RESULT="$OUT/$LABEL-result.json"
mkdir -p "$OUT"
rm -f "$RESULT"
python3 -I "$ROOT/reference/tools/p6-mem-sampler.py" com.apple.WebKit.WebContent "$OUT/$LABEL-safari-rss.tsv" &
SAMPLER=$!
sleep 2
open -a Safari "http://localhost:5174/?verify=/__p6-bench/file/$FILE&report=$LABEL&blank=1"
for _ in $(seq 1 900); do
  [ -f "$RESULT" ] && break
  sleep 2
done
sleep 2
kill $SAMPLER 2>/dev/null
if [ ! -f "$RESULT" ]; then echo "[verify-safari] se venció el tiempo"; exit 1; fi
python3 -I - "$RESULT" <<'PY'
import json, statistics, sys
r = json.load(open(sys.argv[1]))
print(f"[verify-safari] {r.get('userAgent')}")
if r.get("error"):
    print(f"[verify-safari] ERROR: {r['error']}"); sys.exit(1)
v = r.get("verification") or {}
for c in "AB":
    ms = r["tickMs"][c]
    print(f"[verify-safari] {c}: ms por trimestre (Safari, app abierta) mediana {statistics.median(ms):.0f}, media {statistics.mean(ms):.0f}, máximo {max(ms):.0f} ({len(ms)} trimestres)")
print(f"[verify-safari] verificación: {json.dumps(v)}; duración {r.get('wallMs', 0) / 1000:.0f} s")
sys.exit(0 if v.get("kind") == "verified" else 1)
PY
