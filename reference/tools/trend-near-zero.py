"""Cuántas réplicas tienen la tendencia HP de una serie de tasas cerca de 0 en la ventana de analyze_baseline
(trimestres 300–399), por lado (P4, V4 final, 2026-11-19). Para ver si el cycSD extremo de la semilla 70 del port
(tendencia de netIncomeGrowth −0,0038 en el trimestre 398) es un evento que el .jar también produce.
Uso: python3 -I trend-near-zero.py <serie> <carpeta .jar> <carpeta port>   (carpetas con run-XX/DONE)
"""
import os, sys
import importlib.util
import numpy as np
here = os.path.dirname(os.path.abspath(__file__))
spec = importlib.util.spec_from_file_location("ab", os.path.join(here, "analyze_baseline.py"))
ab = importlib.util.module_from_spec(spec); spec.loader.exec_module(ab)
col = sys.argv[1]
for side, root in (("jar", sys.argv[2]), ("port", sys.argv[3])):
    mins, sds = [], []
    for r in sorted(os.listdir(root)):
        if not (r.startswith("run-") and os.path.exists(os.path.join(root, r, "DONE"))):
            continue
        s = ab.run_series(os.path.join(root, r, "data"))
        if np.any(s["unemp_raw"] > 0.8):
            continue
        t, cy = ab.hp(s["rates"][col])
        w = slice(299, 399)
        mins.append((float(np.abs(t[w]).min()), r))
        sds.append(float((cy[w] / t[w]).std(ddof=1)))
    m = np.array([x for x, _ in mins])
    print(f"{side}: {len(m)} réplicas; mín |tendencia| en la ventana: mediana {np.median(m):.3g}; "
          f"< 0,1: {int((m < 0.1).sum())}, < 0,05: {int((m < 0.05).sum())}, < 0,01: {int((m < 0.01).sum())}; "
          f"las 5 más chicas: {[(round(x, 4), r) for x, r in sorted(mins)[:5]]}; cycSD máx {max(sds):.3g}")
