#!/bin/bash
# Compila el oráculo (reference/p0/oracle/src) en reference/p0/oracle/oracle.jar, con el mismo
# compilador que V0 (ECJ 4.6.1, -1.6) contra las bibliotecas del lanzador del paper.
set -eu
REF="$(cd "$(dirname "$0")/.." && pwd)"
O="$REF/p0/oracle"
L="$REF/paper-launcher/sensitivity_lib"
CP="$(ls "$L"/*.jar | tr '\n' ':')"
find "$O/src" -name '*.java' | sort | sed 's/.*/"&"/' > "$O/sources.txt"
rm -rf "$O/classes"; mkdir -p "$O/classes"
java -jar "$REF/tools/ecj-4.6.1.jar" -1.6 -g -nowarn -encoding UTF-8 \
  -cp "$CP" -d "$O/classes" @"$O/sources.txt"
rm -f "$O/oracle.jar"
(cd "$O/classes" && jar cf "$O/oracle.jar" .)
echo "ok $O/oracle.jar"
