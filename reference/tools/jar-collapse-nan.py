"""Colapsos del `.jar` con o sin falla numérica (pedido de Nico, 2026-11-23).

Para cada réplica (carpeta con data/*.csv del `.jar` o del oráculo): el primer tick con desempleo > 0,8 (el umbral de
descarte de BaselineAnalysis.R) y el primer tick en que algún reporte tiene un valor no finito (NaN, Infinity) o
desbordado (|x| > 1e15), con el archivo y la columna. Así se distingue un colapso con falla numérica antes (o en el mismo
tick) de una caída sin falla numérica. Se informan dos niveles: los reportes **agregados** (AGG: balances por sector,
desempleo, precios, ingreso de los hogares, PBI) y **cualquier** reporte, incluidos los por agente (un NaN por agente,
como la utilización de una empresa sin capital o el ratio de un banco sin préstamos, puede ser aislado e inocuo).

Uso: python3 -I jar-collapse-nan.py <carpeta de réplicas> [<carpeta> ...]
      (cada carpeta: run-XX/ con data/; o directamente una réplica con data/). Sin --all, solo informa las que pasan de 0,8.
      --all: informa todas (por ejemplo, para confirmar que ninguna del base pasa de 0,8).
"""
import glob
import math
import os
import sys


def first_unemp(run):
    with open(os.path.join(run, "data", "unemployment1.csv")) as f:
        for line in f:
            t, *xs = line.strip().split(",")
            if xs and float(xs[0]) > 0.8:
                return int(t)
    return None


AGG = {"aggBBS1.csv", "aggCBBS1.csv", "aggCFBS1.csv", "aggGBS1.csv", "aggHHBS1.csv", "aggKFBS1.csv", "unemployment1.csv",
       "cAvPrice1.csv", "kAvPrice1.csv", "hhAvNetIncome1.csv", "hhAvWage1.csv", "nominalGDP1.csv", "nominalInvestment1.csv"}


def first_nonfinite(run, only=None):
    best = None
    for path in sorted(glob.glob(os.path.join(run, "data", "*.csv"))):
        if only is not None and os.path.basename(path) not in only:
            continue
        with open(path) as f:
            for line in f:
                parts = line.strip().split(",")
                try:
                    t = int(parts[0])
                except ValueError:
                    continue
                if t <= 0:
                    continue
                hit = None
                for i, x in enumerate(parts[1:], start=2):
                    try:
                        v = float(x)
                    except ValueError:
                        continue
                    if not math.isfinite(v) or abs(v) > 1e15:
                        hit = (t, os.path.basename(path), i, x)
                        break
                if hit:
                    if best is None or hit[0] < best[0]:
                        best = hit
                    break
    return best


def runs_of(arg):
    if os.path.isdir(os.path.join(arg, "data")):
        return [arg]
    return sorted(d for d in glob.glob(os.path.join(arg, "run-*")) if os.path.isdir(os.path.join(d, "data")))


def main():
    show_all = "--all" in sys.argv
    for arg in [a for a in sys.argv[1:] if a != "--all"]:
        runs = runs_of(arg)
        crashed = 0
        for r in runs:
            u = first_unemp(r)
            if u is None and not show_all:
                continue
            crashed += u is not None
            na = first_nonfinite(r, AGG)
            nf = first_nonfinite(r)
            na_s = f"agregados: primer no finito en el tick {na[0]} ({na[1]}, col {na[2]}, {na[3]})" if na else "agregados: sin no finitos"
            nf_s = f"cualquier reporte: tick {nf[0]} ({nf[1]}, col {nf[2]}, {nf[3]})" if nf else "cualquier reporte: sin no finitos"
            if u is not None and na is not None:
                rel = "antes o en el mismo tick" if na[0] <= u else f"{na[0] - u} ticks después"
                verdict = f"FALLA NUMÉRICA en los agregados {rel} del desempleo > 0,8"
            elif u is not None:
                verdict = "caída sin falla numérica en los agregados"
            else:
                verdict = "no pasa de 0,8"
            print(f"{r}: desempleo > 0,8 desde {u}; {na_s}; {nf_s}; {verdict}")
        print(f"== {arg}: {len(runs)} réplicas, {crashed} pasan de 0,8")


if __name__ == "__main__":
    main()
