"""Resumen del lado `.jar` de V5 (2026-11-21): por escenario, réplicas, caídas (desempleo > 0,8, con el primer tick en que
pasa) y media (desvío) entre réplicas no caídas de los 9 promedios de la tendencia de V4, al lado del base (resumen-100.json).

Lee los resúmenes de analyze_baseline.py (`reference/p0/runs/v5-jar/resumen/<esc>-<tag>.json`) y las series de cada réplica.
Solo describe: la comparación con el port la hace el criterio de V5 (plan-port-caiani.md, sec. 4).

Uso: python3 -I v5-jar-summary.py [tag]   (desde reference/tools; tag por defecto "25")
"""
import importlib.util
import json
import os
import sys

import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
spec = importlib.util.spec_from_file_location("ab", os.path.join(HERE, "analyze_baseline.py"))
ab = importlib.util.module_from_spec(spec)
spec.loader.exec_module(ab)
spec = importlib.util.spec_from_file_location("v5s", os.path.join(HERE, "v5_scenario.py"))
v5s = importlib.util.module_from_spec(spec)
spec.loader.exec_module(v5s)

RUNS = os.path.join(HERE, "..", "p0", "runs")
COLS = ["realGDP", "unemp", "realinv", "realcons", "inflationC%", "inflationK%", "netIncomeGrowth", "leverageB",
        "leverageC"]


def mean_sd(v):
    n = len(v)
    m = sum(v) / n
    return m, (sum((x - m) ** 2 for x in v) / (n - 1)) ** 0.5 if n > 1 else float("nan")


def fmt(c, m, sd):
    if c == "unemp":
        return f"{m * 100:.2f}%({sd * 100:.2f})"
    return f"{m:.3f}({sd:.3f})" if abs(m) < 10 else f"{m:.0f}({sd:.0f})"


def crashes(sc):
    root = os.path.join(RUNS, "v5-jar", sc)
    out = []
    for r in sorted(d for d in os.listdir(root) if d.startswith("run-") and os.path.exists(os.path.join(root, d, "DONE"))):
        u = ab.run_series(os.path.join(root, r, "data"))["unemp_raw"]
        if np.any(u > 0.8):
            out.append((r, int(np.argmax(u > 0.8)) + 1))
    return out


def main():
    tag = sys.argv[1] if len(sys.argv) > 1 else "25"
    base = json.load(open(os.path.join(RUNS, "resumen-100.json")))["per_run"]
    print(f"V5, .jar, tanda '{tag}': media (desvío) entre réplicas no caídas; caídas = desempleo > 0,8 alguna vez")
    print(f"{'esc':7s} {'n':>3s} " + " ".join(f"{c:>15s}" for c in COLS))
    print(f"{'base':7s} {len(base):3d} " + " ".join(f"{fmt(c, *mean_sd([r[c] for r in base.values()])):>15s}" for c in COLS))
    notes = []
    for sc in v5s.SCENARIOS:
        path = os.path.join(RUNS, "v5-jar", "resumen", f"{sc}-{tag}.json")
        pr = json.load(open(path))["per_run"] if os.path.exists(path) else {}
        cr = crashes(sc)
        if pr:
            print(f"{sc:7s} {len(pr):3d} " + " ".join(f"{fmt(c, *mean_sd([r[c] for r in pr.values()])):>15s}" for c in COLS))
        else:
            print(f"{sc:7s} {0:3d}  (sin réplicas no caídas)")
        if cr:
            ticks = sorted(t for _, t in cr)
            notes.append(f"{sc}: {len(cr)} caídas, primer tick > 0,8: " + ", ".join(f"{r} {t}" for r, t in cr)
                         + f" (mín {ticks[0]}, mediana {ticks[len(ticks) // 2]}, máx {ticks[-1]})")
    print("\nCaídas:")
    print("\n".join(notes) if notes else "ninguna")


if __name__ == "__main__":
    main()
