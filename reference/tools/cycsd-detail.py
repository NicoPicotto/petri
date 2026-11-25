"""Detalle de cycSD de una serie de tasas por réplica (P4, V4 final, 2026-11-19): tendencia HP en la ventana de
analyze_baseline (trimestres 300–399), su mínimo en valor absoluto, y el cociente ciclo/tendencia más grande.
Para ver si un cycSD extremo viene de una tendencia que pasa cerca de 0.
Uso: python3 -I cycsd-detail.py <serie> <carpeta run-XX> [<carpeta run-XX> ...]
"""
import os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import numpy as np
import importlib.util
spec = importlib.util.spec_from_file_location("ab", os.path.join(os.path.dirname(os.path.abspath(__file__)), "analyze_baseline.py"))
ab = importlib.util.module_from_spec(spec); spec.loader.exec_module(ab)
col = sys.argv[1]
for d in sys.argv[2:]:
    s = ab.run_series(os.path.join(d, "data"))
    t, cy = ab.hp(s["rates"][col])
    w = slice(299, 399)
    r = cy[w] / t[w]
    i = int(np.argmax(np.abs(r)))
    print(f"{os.path.basename(d.rstrip('/'))}: cycSD {r.std(ddof=1):.4g}; tendencia en la ventana: media {t[w].mean():.4g}, "
          f"mín |t| {np.abs(t[w]).min():.4g} (trimestre {300 + int(np.argmin(np.abs(t[w])))}), "
          f"máx |ciclo/t| {abs(r[i]):.4g} (trimestre {300 + i}, ciclo {cy[w][i]:.4g}, t {t[w][i]:.4g}); "
          f"serie: mín {s['rates'][col][w].min():.4g}, máx {s['rates'][col][w].max():.4g}")
