"""Comparación robusta de un estadístico por réplica entre el .jar y el port (P4, V4 final, 2026-11-19): medianas,
prueba de Mann-Whitney (aproximación normal con corrección por empates) y la media sin la réplica más extrema del
port. No reemplaza el criterio de V4 (v4_compare.py); es parte de investigar una falla única.
Uso: python3 -I v4-robust.py <referencia.json> <port.json> <estadístico>
"""
import json, math, sys
ref = json.load(open(sys.argv[1]))["per_run"]; port = json.load(open(sys.argv[2]))["per_run"]; key = sys.argv[3]
a = [r[key] for r in ref.values()]; b = [r[key] for r in port.values()]
def med(v): v = sorted(v); n = len(v); return (v[n // 2] + v[(n - 1) // 2]) / 2
def msd(v): m = sum(v) / len(v); return m, math.sqrt(sum((x - m) ** 2 for x in v) / (len(v) - 1))
allv = sorted([(x, 0) for x in a] + [(x, 1) for x in b]); ranks = [0.0] * len(allv); i = 0; ties = 0
while i < len(allv):
    j = i
    while j + 1 < len(allv) and allv[j + 1][0] == allv[i][0]: j += 1
    for k in range(i, j + 1): ranks[k] = (i + j) / 2 + 1
    t = j - i + 1; ties += t ** 3 - t; i = j + 1
n1, n2 = len(a), len(b); N = n1 + n2
R2 = sum(r for r, (_, g) in zip(ranks, allv) if g == 1); U = R2 - n2 * (n2 + 1) / 2
sd = math.sqrt(n1 * n2 / 12 * ((N + 1) - ties / (N * (N - 1)))); z = (U - n1 * n2 / 2) / sd
p = math.erfc(abs(z) / math.sqrt(2))
ma, sa = msd(a); mb, _ = msd(b); bt = sorted(b)[:-1]; mt, _ = msd(bt)
print(f"{key}: mediana .jar {med(a):.4g}, port {med(b):.4g}; Mann-Whitney z = {z:.3f}, p = {p:.3g}; "
      f"media .jar {ma:.4g} (desvío {sa:.4g}), port {mb:.4g} (tamaño {abs(mb - ma) / sa:.2f}); "
      f"port sin la más extrema ({max(b):.4g}): media {mt:.4g}, tamaño {abs(mt - ma) / sa:.2f}")
