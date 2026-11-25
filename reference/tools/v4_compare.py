"""Criterio de V4 (reproducción estadística): réplicas del port contra réplicas del .jar del paper.

Uso: python3 -I v4_compare.py <referencia.json> <port.json> [--alpha 0.01] [--k 0.5]
     python3 -I v4_compare.py <referencia.json> --split    (el .jar contra sí mismo: pares contra impares)

Los dos JSON salen de analyze_baseline.py. Criterio (plan-port-caiani.md, sec. 4, acordado con Nico el
2026-11-12, antes de cualquier resultado del port):
- Estadísticos por réplica: los 9 promedios de la tendencia en la ventana, los 9 desvíos del ciclo
  ("cycSD:"), la volatilidad relativa al PBI ("relvol:"), las correlaciones cruzadas con el PBI en los rezagos
  -1, 0 y +1 ("ccf"), y las autocorrelaciones de rezago 1 ("ac1:").
- Medias: prueba t de Welch (varianzas distintas). Tamaño: |media port - media .jar| < k * desvío .jar.
- Dispersión entre réplicas (solo los 9 promedios de la tendencia): prueba de Brown-Forsythe (t clásica
  sobre |x - mediana del grupo|). Tamaño: |desvío port - desvío .jar| < k * desvío .jar.
- Holm sobre la familia completa (todas las pruebas de medias y de dispersión), al nivel alpha.
- Un estadístico pasa si Holm no rechaza Y el tamaño cumple. Resultado: 0 fallas = V4 cumplido;
  1 falla = se investiga antes de concluir; 2 o más = hay una discrepancia (se localiza con V3).
"""
import json
import math
import sys

LEVELS = ["realGDP", "unemp", "realinv", "realcons", "inflationC%", "inflationK%", "netIncomeGrowth",
          "leverageB", "leverageC"]


def betainc(a, b, x):
    if x <= 0:
        return 0.0
    if x >= 1:
        return 1.0
    lbeta = math.lgamma(a + b) - math.lgamma(a) - math.lgamma(b) + a * math.log(x) + b * math.log(1 - x)
    if x < (a + 1) / (a + b + 2):
        return math.exp(lbeta) * cf(a, b, x) / a
    return 1 - math.exp(lbeta) * cf(b, a, 1 - x) / b


def cf(a, b, x, it=300, eps=1e-14):
    qab, qap, qam = a + b, a + 1, a - 1
    c, d = 1.0, 1 - qab * x / qap
    d = 1 / (d if abs(d) > 1e-300 else 1e-300)
    h = d
    for m in range(1, it):
        m2 = 2 * m
        aa = m * (b - m) * x / ((qam + m2) * (a + m2))
        d = 1 + aa * d; d = 1 / (d if abs(d) > 1e-300 else 1e-300)
        c = 1 + aa / c if abs(c) > 1e-300 else 1e300
        h *= d * c
        aa = -(a + m) * (qab + m) * x / ((a + m2) * (qap + m2))
        d = 1 + aa * d; d = 1 / (d if abs(d) > 1e-300 else 1e-300)
        c = 1 + aa / c if abs(c) > 1e-300 else 1e300
        de = d * c
        h *= de
        if abs(de - 1) < eps:
            break
    return h


def t_pvalue(t, df):
    # p-valor bilateral de la t de Student (df puede no ser entero, como en Welch).
    return betainc(df / 2.0, 0.5, df / (df + t * t))


def mean_sd(v):
    n = len(v)
    m = sum(v) / n
    return m, math.sqrt(sum((x - m) ** 2 for x in v) / (n - 1))


def welch(a, b):
    (ma, sa), (mb, sb) = mean_sd(a), mean_sd(b)
    va, vb = sa * sa / len(a), sb * sb / len(b)
    if va + vb == 0:
        return 1.0 if ma == mb else 0.0
    t = (ma - mb) / math.sqrt(va + vb)
    df = (va + vb) ** 2 / (va * va / (len(a) - 1) + vb * vb / (len(b) - 1))
    return t_pvalue(t, df)


def median(v):
    s, n = sorted(v), len(v)
    return s[n // 2] if n % 2 else (s[n // 2 - 1] + s[n // 2]) / 2


def brown_forsythe(a, b):
    za = [abs(x - median(a)) for x in a]
    zb = [abs(x - median(b)) for x in b]
    (ma, sa), (mb, sb) = mean_sd(za), mean_sd(zb)
    na, nb = len(za), len(zb)
    sp = math.sqrt(((na - 1) * sa * sa + (nb - 1) * sb * sb) / (na + nb - 2))
    t = (ma - mb) / (sp * math.sqrt(1 / na + 1 / nb))
    return t_pvalue(t, na + nb - 2)


def holm(pvals, alpha):
    order = sorted(range(len(pvals)), key=lambda i: pvals[i])
    reject = [False] * len(pvals)
    m = len(pvals)
    for rank, i in enumerate(order):
        if pvals[i] <= alpha / (m - rank):
            reject[i] = True
        else:
            break
    return reject


def compare(ref, port, alpha, k):
    keys = list(next(iter(ref.values())).keys())
    tests = []  # (nombre, p, tamaño relativo)
    for key in keys:
        a = [r[key] for r in ref.values()]
        b = [r[key] for r in port.values()]
        ma, sa = mean_sd(a)
        mb, sb = mean_sd(b)
        tests.append((f"media {key}", welch(b, a), abs(mb - ma) / sa))
        if key in LEVELS:
            tests.append((f"dispersión {key}", brown_forsythe(b, a), abs(sb - sa) / sa))
    rej = holm([t[1] for t in tests], alpha)
    fails = []
    print(f"réplicas: .jar {len(ref)}, port {len(port)}; pruebas en la familia de Holm: {len(tests)}; "
          f"alpha = {alpha}; tamaño máximo = {k} desvíos del .jar")
    for (name, p, eff), r in zip(tests, rej):
        ok = (not r) and eff < k
        if not ok:
            fails.append(name)
        flag = "ok" if ok else ("FALLA (Holm)" if r else "FALLA (tamaño)")
        print(f"  {name:28s} p = {p:9.3g}  tamaño = {eff:5.2f}  {flag}")
    verdict = "V4 cumplido" if not fails else ("una falla: investigar" if len(fails) == 1 else "discrepancia")
    print(f"fallas: {len(fails)} -> {verdict}")
    return fails


def main():
    args = sys.argv[1:]
    alpha = float(args[args.index("--alpha") + 1]) if "--alpha" in args else 0.01
    k = float(args[args.index("--k") + 1]) if "--k" in args else 0.5
    ref = json.load(open(args[0]))["per_run"]
    if "--split" in args:
        names = sorted(ref)
        port = {n: ref[n] for n in names[1::2]}
        ref = {n: ref[n] for n in names[0::2]}
    else:
        port = json.load(open(args[1]))["per_run"]
    compare(ref, port, alpha, k)


if __name__ == "__main__":
    main()
