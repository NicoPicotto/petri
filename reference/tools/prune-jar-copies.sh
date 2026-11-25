#!/bin/bash
# Borra las copias de benchmarkModel.jar y sensitivity_lib/ de las réplicas del `.jar` (autorización de Nico, 2026-11-24:
# baseline/run-*, smoke/ y la primera tanda de v5-jar/), solo si son idénticas byte a byte a las de paper-launcher/
# (SHA-256 del .jar y de cada archivo de sensitivity_lib, con la misma lista de archivos). Los enlaces simbólicos (segunda
# tanda) no se tocan. Una copia distinta se informa y no se borra.
# Uso: prune-jar-copies.sh [--delete]   (sin --delete, solo verifica). Registro: reference/p0/runs/prune-jar-copies.log
set -u
REF="$(cd "$(dirname "$0")/.." && pwd)"
RUNS="$REF/p0/runs"
LOG="$RUNS/prune-jar-copies.log"
DEL=0; [ "${1:-}" = "--delete" ] && DEL=1
manifest() { (cd "$1" && shasum -a 256 benchmarkModel.jar && find sensitivity_lib -type f | LC_ALL=C sort | xargs shasum -a 256); }
REFM="$(manifest "$REF/paper-launcher")"
ok=0; bad=0; skipped=0
echo "$(date '+%F %T') inicio (delete=$DEL), $(du -sk "$REF" | cut -f1) KB en reference/" >> "$LOG"
while IFS= read -r d; do
  if [ ! -f "$d/benchmarkModel.jar" ] || [ -L "$d/benchmarkModel.jar" ] || [ -L "$d/sensitivity_lib" ] || [ ! -d "$d/sensitivity_lib" ]; then
    skipped=$((skipped + 1)); continue
  fi
  if [ "$(manifest "$d")" = "$REFM" ]; then
    ok=$((ok + 1))
    if [ $DEL = 1 ]; then rm -f "$d/benchmarkModel.jar" && rm -rf "$d/sensitivity_lib" && echo "borrado: ${d#$RUNS/}" >> "$LOG"; fi
  else
    bad=$((bad + 1)); echo "DISTINTA, no se borra: ${d#$RUNS/}" | tee -a "$LOG"
  fi
done < <(ls -d "$RUNS"/baseline/run-* "$RUNS"/v5-jar/*/run-* 2>/dev/null; echo "$RUNS/smoke")
echo "$(date '+%F %T') fin: idénticas $ok, distintas $bad, salteadas (enlaces o sin copia) $skipped; $(du -sk "$REF" | cut -f1) KB en reference/" | tee -a "$LOG"
[ $bad = 0 ]
