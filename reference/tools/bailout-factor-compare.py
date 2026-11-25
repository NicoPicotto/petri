"""Reparto del aporte de los dueños: JMAB contra el port (P4, pedido de Nico, 2026-11-19).

Lee las líneas "bkr" con aporte > 0. JMAB: reference/p0/runs/oracle/p4-bkr2-s*/bankruptcy.tsv (oráculo desde P4, columnas
11-19: D = Λ, hogares, factor máximo, su posición, y del último hogar: factor, pagado, parte, depósito antes y después).
Port: reference/p0/runs/oracle/port-bailout-stats-s*.tsv (port-bailout-stats.test.ts, mismas columnas).
Factor = lo que paga el hogar en total / su parte D·w/W. Por grupo (D = Λ y D < Λ) y por lado: cantidad de quiebras,
cuantiles del factor del último hogar, fracción con el máximo en el último hogar, colas (factor > 1,01, 2, 10, 100,
último hogar con depósito negativo después) y prueba de Kolmogorov-Smirnov de dos muestras sobre log10|factor − 1|.
Uso: python3 -I bailout-factor-compare.py <carpeta oracle>
"""
import glob
import math
import os
import sys

root = sys.argv[1]


def jmab_rows():
    for f in sorted(glob.glob(os.path.join(root, 'p4-bkr2-s[0-9]*', 'bankruptcy.tsv'))):
        for line in open(f):
            r = line.rstrip('\n').split('\t')
            if r[0] != 'bkr' or len(r) < 20 or not float(r[8]) > 0:
                continue
            yield dict(full=r[11] == '1.0', n=int(r[12]), maxF=float(r[13]), maxPos=int(r[14]), lastF=float(r[15]),
                       dep1=float(r[19]))


def port_rows():
    for f in sorted(glob.glob(os.path.join(root, 'port-bailout-stats-s*.tsv'))):
        for line in open(f):
            r = line.rstrip('\n').split('\t')
            if r[0] != 'bkr':
                continue
            yield dict(full=r[3] == '1', n=int(r[4]), maxF=float(r[5]), maxPos=int(r[6]), lastF=float(r[7]),
                       dep1=float(r[11]))


def q(xs, p):
    xs = sorted(xs)
    return xs[min(len(xs) - 1, int(p * len(xs)))] if xs else float('nan')


def ks(a, b):
    a, b = sorted(a), sorted(b)
    i = j = 0
    d = 0.0
    while i < len(a) and j < len(b):
        x = min(a[i], b[j])
        while i < len(a) and a[i] <= x:
            i += 1
        while j < len(b) and b[j] <= x:
            j += 1
        d = max(d, abs(i / len(a) - j / len(b)))
    ne = len(a) * len(b) / (len(a) + len(b))
    lam = (math.sqrt(ne) + 0.12 + 0.11 / math.sqrt(ne)) * d
    p = 2 * sum((-1) ** (k - 1) * math.exp(-2 * k * k * lam * lam) for k in range(1, 101))
    return d, max(0.0, min(1.0, p))


def lg(x):
    return math.log10(abs(x - 1)) if x != 1 else -20.0


sides = {'JMAB': list(jmab_rows()), 'port': list(port_rows())}
for full in (True, False):
    print(f'== {"D = Λ" if full else "D < Λ"}')
    data = {}
    for name, rows in sides.items():
        rs = [r for r in rows if r['full'] == full]
        data[name] = rs
        if not rs:
            print(f'  {name}: 0 quiebras')
            continue
        lf = [r['lastF'] for r in rs]
        print(f'  {name}: {len(rs)} quiebras; factor del último hogar: mediana {q(lf, .5):.6g}, p90 {q(lf, .9):.6g}, '
              f'p99 {q(lf, .99):.6g}, máx {max(lf):.6g}, mín {min(lf):.6g}')
        print(f'    máximo en el último hogar: {sum(r["maxPos"] == r["n"] for r in rs)}; '
              f'último con factor > 1,01: {sum(x > 1.01 for x in lf)}, > 2: {sum(x > 2 for x in lf)}, '
              f'> 10: {sum(x > 10 for x in lf)}, > 100: {sum(x > 100 for x in lf)}, < 0: {sum(x < 0 for x in lf)}; '
              f'último con depósito negativo después: {sum(r["dep1"] < 0 for r in rs)}')
    if data.get('JMAB') and data.get('port'):
        d, p = ks([lg(r['lastF']) for r in data['JMAB']], [lg(r['lastF']) for r in data['port']])
        print(f'  KS sobre log10|factor del último − 1|: D = {d:.3f}, p = {p:.3g}')
