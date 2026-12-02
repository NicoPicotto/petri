"""Potencia del criterio de la Fase 0 sobre el port (pedido de Nico, 2026-11-30): antes de fijarlo.

Criterio (dos partes, las dos con Wilcoxon de rangos con signo, una cola, p < 0,01, por pares A/B de la misma semilla):
  a) inflación de bienes de consumo: promedio de la tendencia HP (lambda 1600, toda la serie de la réplica, como
     analyze_baseline.py) en los trimestres 201-300; d = a_B - a_A, en puntos porcentuales trimestrales;
  b) nivel de precios de bienes de consumo: promedio de log(cAvPrice) en los trimestres 301-400; d = b_B - b_A
     (= promedio de log(P_B / P_A): la brecha de nivel, en log; x 100 ~ por ciento).

No hay réplicas de B todavía. El ruido de d sin efecto se aproxima con las 100 réplicas de V4 del port
(p0/runs/port-v4-100, sin las que colapsan): d0 = X_j - X_k de dos réplicas distintas, tomadas al azar. Es
**conservador**: A y B de la misma semilla son idénticas hasta el tick 200 y comparten esa historia; dos réplicas de V4
no comparten nada. Para b) además se resta el log del precio en el tick 200 (X = promedio de log P en 301-400 menos
log P_200), porque en un par ese tramo es idéntico y se cancela; en a) la tendencia HP de 201-300 también usa los
trimestres anteriores al 201 (idénticos en el par), que acá no se cancelan: la potencia real de a) debería ser mayor.

Para cada parte: el desvío de d0, el valor crítico exacto de Wilcoxon (una cola, alfa 0,01) con n = 20 y n = 15 (el
mínimo de pares con resultado del criterio) y el efecto real delta (desplazamiento de d) que se detecta con 80% y 90% de
probabilidad, por simulación: d_i = delta + d0_i, con d0_i remuestreado de los pares de V4. También la probabilidad de
pasar sin efecto (delta = 0: debería ser <= 0,01).

Uso: python3 -I p5-power.py  (desde reference/tools). Semillas fijas: reproducible.
"""
import importlib.util
import math
import os
import random

import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
spec = importlib.util.spec_from_file_location("ab", os.path.join(HERE, "analyze_baseline.py"))
ab = importlib.util.module_from_spec(spec)
spec.loader.exec_module(ab)

RUNS = os.path.join(HERE, "..", "p0", "runs", "port-v4-100")
ALPHA = 0.01


def measures(data):
    t, p = ab.read_csv(os.path.join(data, "cAvPrice1.csv"))
    t, p = t.astype(int), p[:, 0]
    assert list(t) == list(range(1, 401)), "se esperan los ticks 1-400"
    u = ab.read_csv(os.path.join(data, "unemployment1.csv"))[1][:, 0]
    if np.any(u > 0.8):
        return None  # colapso (BaselineAnalysis.R, l. 40): fuera, como en analyze_baseline.py
    infl = ab.growth_pct(p)  # fila j = inflación del tick j + 2
    trend, _ = ab.hp(infl)
    a = float(trend[199:299].mean())  # ticks 201-300
    lp = np.log(p)  # fila i = tick i + 1
    b = float(lp[300:400].mean() - lp[199])  # ticks 301-400, menos el tick 200
    b_raw = float(lp[300:400].mean())
    return a, b, b_raw


def wilcoxon_null(n):
    """Distribución exacta de W+ sin efecto: cantidad de subconjuntos de {1..n} con cada suma."""
    top = n * (n + 1) // 2
    c = [0] * (top + 1)
    c[0] = 1
    for k in range(1, n + 1):
        for s in range(top, k - 1, -1):
            c[s] += c[s - k]
    return c, 2 ** n


def critical(n):
    """El menor w con P(W+ >= w) <= ALPHA (una cola)."""
    c, tot = wilcoxon_null(n)
    tail = 0
    for w in range(len(c) - 1, -1, -1):
        tail += c[w]
        if tail / tot > ALPHA:
            return w + 1, (tail - c[w]) / tot
    return 0, 1.0


def wplus(d):
    order = sorted(range(len(d)), key=lambda i: abs(d[i]))
    return sum(r + 1 for r, i in enumerate(order) if d[i] > 0)


def power(d0, n, delta, sims, rng, crit):
    hit = 0
    for _ in range(sims):
        d = [delta + d0[rng.randrange(len(d0))] for _ in range(n)]
        hit += wplus(d) >= crit
    return hit / sims


def detect(d0, n, target, crit, seed, sd):
    lo, hi = 0.0, 4.0 * sd
    for _ in range(16):
        mid = (lo + hi) / 2
        if power(d0, n, mid, 4000, random.Random(seed), crit) < target:
            lo = mid
        else:
            hi = mid
    return (lo + hi) / 2


def main():
    runs = sorted(r for r in os.listdir(RUNS) if r.startswith("run-") and os.path.exists(os.path.join(RUNS, r, "DONE")))
    vals = {}
    for r in runs:
        m = measures(os.path.join(RUNS, r, "data"))
        if m is not None:
            vals[r] = m
    print(f"réplicas de V4 del port: {len(runs)} con DONE, {len(vals)} sin colapso")
    names = list(vals)
    A = np.array([vals[r][0] for r in names])
    B = np.array([vals[r][1] for r in names])
    Braw = np.array([vals[r][2] for r in names])
    print(f"a) tendencia de la inflación C en 201-300 (pp trimestrales): media {A.mean():.4f}, desvío entre réplicas {A.std(ddof=1):.4f}")
    print(f"b) promedio de log P en 301-400: desvío entre réplicas {Braw.std(ddof=1):.4f} (sin restar el tick 200), "
          f"{B.std(ddof=1):.4f} (restando log P_200)")
    pairs = [(j, k) for j in range(len(names)) for k in range(len(names)) if j != k]
    for label, X, unit in (("a)", A, "pp trimestrales"), ("b)", B, "log (x 100 ~ %)")):
        d0 = [float(X[j] - X[k]) for j, k in pairs]
        sd = float(np.std(d0, ddof=1))
        print(f"\n{label} desvío de d sin efecto (pares de V4, conservador): {sd:.4f} {unit}")
        for n in (20, 15):
            crit, size = critical(n)
            p0 = power(d0, n, 0.0, 20000, random.Random(1), crit)
            d80 = detect(d0, n, 0.8, crit, 2, sd)
            d90 = detect(d0, n, 0.9, crit, 3, sd)
            extra = ""
            if label == "a)":
                extra = f" (anualizado ~ {4 * d80:.3f} y {4 * d90:.3f} pp)"
            else:
                extra = f" (brecha de nivel ~ {100 * (math.exp(d80) - 1):.2f}% y {100 * (math.exp(d90) - 1):.2f}%)"
            print(f"   n = {n}: W+ crítico {crit} (tamaño exacto {size:.4f}); pasa sin efecto {p0:.4f}; "
                  f"efecto detectado con 80%: {d80:.4f}, con 90%: {d90:.4f} {unit}{extra}; en desvíos de d: {d80 / sd:.2f} y {d90 / sd:.2f}")


if __name__ == "__main__":
    main()
