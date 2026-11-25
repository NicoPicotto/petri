"""Tamaño del criterio de V5 (pedido de Nico, 2026-11-19): dos opciones a comparar antes de fijarlo.

  (a) 25 réplicas por lado, tamaño < 1 desvío del .jar;  (b) 50 por lado, tamaño < 0,7 desvíos.

Un estadístico falla si Holm rechaza (Welch) o si |media port − media .jar| ≥ k · desvío del .jar en el escenario (como en
V4, con el desvío muestral del .jar). Familia de V5: 90 Welch (10 escenarios × 9 promedios) + 10 Fisher = 100 pruebas,
Holm al 1%: con un solo estadístico distinto, su umbral es el primero de Holm, p ≤ 0,01/100.

1. Simulación con datos normales (desvío verdadero 1 en los dos lados):
   - probabilidad de falla por azar por estadístico (diferencia real 0) y en las 90 (independientes: 1 − (1 − p)^90);
   - diferencia real (en desvíos) que se detecta con 80% de probabilidad.
2. Solo para informar la tasa de falsas fallas con distribuciones reales (no para ajustar el umbral, Nico): el .jar
   contra sí mismo, particiones al azar de sus 100 réplicas del base (resumen-100.json) en 25 contra 25 y 50 contra 50.

Uso: python3 -I v5-size-calc.py  (desde reference/tools). Semillas fijas: reproducible.
"""
import importlib.util
import json
import math
import os
import random

HERE = os.path.dirname(os.path.abspath(__file__))
spec = importlib.util.spec_from_file_location("v4c", os.path.join(HERE, "v4_compare.py"))
v4c = importlib.util.module_from_spec(spec)
spec.loader.exec_module(v4c)

ALPHA_FIRST = 0.01 / 100  # primer umbral de Holm en una familia de 100


def mean_sd(v):
    n = len(v)
    m = sum(v) / n
    return m, math.sqrt(sum((x - m) ** 2 for x in v) / (n - 1))


def fails(port, jar, k):
    (mp, _), (mj, sj) = mean_sd(port), mean_sd(jar)
    if abs(mp - mj) >= k * sj:
        return True, "tamaño"
    # Welch solo si puede rechazar (|t| grande); t_pvalue es caro.
    (_, sp) = mean_sd(port)
    se = math.sqrt(sp * sp / len(port) + sj * sj / len(jar))
    if se > 0 and abs(mp - mj) / se > 3.0 and v4c.welch(port, jar) <= ALPHA_FIRST:
        return True, "Holm"
    return False, ""


def sim_rate(n, k, delta, sims, seed):
    rng = random.Random(seed)
    f = 0
    by = {"tamaño": 0, "Holm": 0}
    for _ in range(sims):
        jar = [rng.gauss(0.0, 1.0) for _ in range(n)]
        port = [rng.gauss(delta, 1.0) for _ in range(n)]
        ok, why = fails(port, jar, k)
        if ok:
            f += 1
            by[why] += 1
    return f / sims, by


def detect80(n, k, sims, seed):
    lo, hi = 0.0, 3.0
    for _ in range(14):
        mid = (lo + hi) / 2
        p, _ = sim_rate(n, k, mid, sims, seed)
        if p < 0.8:
            lo = mid
        else:
            hi = mid
    return (lo + hi) / 2


def phi_tail(z):
    return 0.5 * math.erfc(z / math.sqrt(2))


def main():
    opts = [("a", 25, 1.0), ("b", 50, 0.7)]
    print("== Simulación con datos normales ==")
    for name, n, k in opts:
        se = math.sqrt(2 / n)
        analytic = 2 * phi_tail(k / se)
        p0, by = sim_rate(n, k, 0.0, 400_000, 20261119)
        fam = 1 - (1 - p0) ** 90
        d80 = detect80(n, k, 20_000, 7)
        print(f"({name}) {n} por lado, tamaño < {k} desvíos:")
        print(f"   falla por azar por estadístico: {p0:.2e} (simulado; por tamaño {by['tamaño']}, por Holm {by['Holm']} de 400.000;"
              f" aproximación normal con el desvío conocido {analytic:.2e})")
        print(f"   en las 90 (independientes): {fam:.1%}; esperadas {90 * p0:.3f}")
        print(f"   diferencia real detectada con 80%: {d80:.2f} desvíos (aprox. normal: {k + 0.8416 * se:.2f})")

    print("\n== .jar contra sí mismo (solo informa; 100 réplicas del base, particiones al azar) ==")
    per_run = json.load(open(os.path.join(HERE, "..", "p0", "runs", "resumen-100.json")))["per_run"]
    runs = list(per_run.values())
    rng = random.Random(42)
    for name, n, k in opts:
        draws = 20_000
        f = {s: 0 for s in v4c.LEVELS}
        any_fail = 0
        for _ in range(draws):
            idx = list(range(len(runs)))
            rng.shuffle(idx)
            A = [runs[i] for i in idx[:n]]
            B = [runs[i] for i in idx[n:2 * n]]
            hit = False
            for s in v4c.LEVELS:
                ok, _ = fails([r[s] for r in A], [r[s] for r in B], k)
                if ok:
                    f[s] += 1
                    hit = True
            any_fail += hit
        tot = sum(f.values()) / (draws * len(v4c.LEVELS))
        print(f"({name}) {n} contra {n}, {draws} particiones: falla por estadístico {tot:.2e}; alguna de las 9 {any_fail / draws:.2%}")
        print("   " + ", ".join(f"{s} {f[s] / draws:.1e}" for s in v4c.LEVELS))
    print("   (con 100 réplicas, 50 contra 50 usa todas en cada partición: las particiones no son independientes)")


if __name__ == "__main__":
    main()
