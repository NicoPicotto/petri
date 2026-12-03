#!/bin/bash
# Paso 2 de P6: el motor del port en JavaScriptCore (jsc de macOS), desde el estado precalentado, A y B hasta el 220, y
# comparación de los hashes con los de Node (reference/p0/runs/p6/warm-replay-<A|B>/informe.txt). Sale con código 0 solo
# si los cuatro hashes de cada escenario coinciden. Corridas cortas (~1 min cada una), A y B en paralelo.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
OUT="$ROOT/reference/p0/runs/p6/jsc"
JSC=/System/Library/Frameworks/JavaScriptCore.framework/Versions/A/Helpers/jsc
ESBUILD="$(ls "$ROOT"/node_modules/.pnpm/esbuild@*/node_modules/esbuild/bin/esbuild | head -1)"
mkdir -p "$OUT"
gunzip -c "$ROOT/packages/app/public/warm/caiani-s1-t200.json.gz" > "$OUT/caiani-s1-t200.json"
"$ESBUILD" "$ROOT/reference/tools/p6-jsc-driver.ts" --bundle --format=iife --target=es2022 --outfile="$OUT/bundle.js" --log-level=warning
for S in A B; do
  ( set +e; "$JSC" "$OUT/bundle.js" -- "$OUT/caiani-s1-t200.json" "$S" 220 > "$OUT/jsc-$S.txt" 2>&1; echo $? > "$OUT/jsc-$S.exit" ) &
done
wait
rm "$OUT/caiani-s1-t200.json"
status=0
for S in A B; do
  cat "$OUT/jsc-$S.txt"
  if [ "$(cat "$OUT/jsc-$S.exit")" != 0 ]; then echo "jsc $S: código $(cat "$OUT/jsc-$S.exit")"; status=1; continue; fi
  for T in 201 202 210 220; do
    J=$(grep "en el tick $T:" "$OUT/jsc-$S.txt" | sed -E 's/.*tick [0-9]+: ([0-9a-f]+).*/\1/')
    N=$(grep "en el tick $T:" "$ROOT/reference/p0/runs/p6/warm-replay-$S/informe.txt" | sed -E 's/.*tick [0-9]+: ([0-9a-f]+).*/\1/')
    if [ -n "$J" ] && [ "$J" = "$N" ]; then echo "$S tick $T: jsc = Node"; else echo "$S tick $T: DISTINTO (jsc '$J', Node '$N')"; status=1; fi
  done
done
exit $status
