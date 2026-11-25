#!/bin/bash
# Corridas del oráculo para la V3 que cruza ticks (P3; reglas-caiani.md, sec. 40, "d1 cerrado y para retomar").
# Uso: run-chain-oracle.sh <nombre> <semilla> <T> [n=3]
# Corre run-oracle.sh hasta el tick T+n−1 con, en cada tick t del tramo T … T+n−1:
#   - el volcado del principio del tick (DUMP_TICKS),
#   - los volcados después de los eventos 0–37, 74 y 75 (DUMP_EVENTS; 40 por tick),
#   - los de adentro del 75 (DUMP_INSIDE),
#   - sorteos y decisions.tsv del tramo (logFrom = T, logTo = T+n−1).
# Volcados y registro comprimidos (gzip -n), como run-oracle.sh.
set -eu
NAME=$1; SEED=$2; T=$3; N=${4:-3}
LAST=$((T + N - 1))
TICKS=""; EVENTS=""; INSIDE=""
for t in $(seq "$T" "$LAST"); do
  TICKS="${TICKS:+$TICKS,}$t"
  EVENTS="${EVENTS:+$EVENTS,}$( (seq 0 37; echo 74; echo 75) | sed "s/^/$t:/" | paste -sd, -)"
  INSIDE="${INSIDE:+$INSIDE,}$t:75"
done
echo "$(date '+%F %T') empieza $NAME (semilla $SEED, ticks ${T}–${LAST})"
DUMP_TICKS="$TICKS" DUMP_EVENTS="$EVENTS" DUMP_INSIDE="$INSIDE" \
  "$(dirname "$0")/run-oracle.sh" "$NAME" "$SEED" "$LAST" "$T" "$LAST"
echo "$(date '+%F %T') termina $NAME"
