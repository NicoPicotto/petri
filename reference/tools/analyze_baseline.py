"""Tabla resumen del escenario base de Caiani, replicando BaselineAnalysis.R (lanzador del paper).

Uso: python3 -I analyze_baseline.py <carpeta con run-XX/data> [--out resumen.json]

Replica del script de R (líneas citadas de reference/paper-launcher/BaselineAnalysis.R):
- Réplicas "caídas": alguna vez desempleo > 0,8 (l. 33-38) -> se descartan.
- PBI real = consumo real (suma de cFirmsRealSales) + inversión real (suma de cFirmsRealInvestment,
  en unidades) * precio K / precio C (l. 79-86, 236-240).
- Inflación C y K, crecimiento del ingreso neto: 100 * variación porcentual (l. 111-121).
- Apalancamiento bancos = préstamos / (depósitos + préstamos + bonos + reservas + adelantos) con signo
  (l. ~985); empresas de consumo = -préstamos / (depósitos + bienes de consumo + capital + préstamos) (l. 959).
- Filtro HP lambda = 1600 a cada réplica; "Average Trend" = promedio en la ventana del promedio entre
  réplicas de la tendencia; ventana = filas startRound..simRounds con startRound = simRounds - 100
  (en R, índices desde 1; las series de tasas tienen una fila menos y usan startRound..simRounds-1).
- "Standard Deviation Cycle" = promedio entre réplicas del desvío de ciclo/tendencia en la ventana.

Además devuelve, por réplica (para V4; el xlsx del paper solo trae promedios entre réplicas):
- el promedio de su propia tendencia en la ventana (clave = nombre del indicador);
- "cycSD:<indicador>": desvío de ciclo/tendencia en la ventana (lo que R promedia en "Standard Deviation Cycle");
- momentos del ciclo como en el análisis de correlaciones de R (l. 200-306): ciclo HP de toda la corrida de
  log(PBI real), log(inversión real), log(consumo real) y del desempleo en nivel; autocorrelación y correlación
  cruzada con el estimador de acf()/ccf() de R (divide por n, centra con la media de la serie; ccf(x, y) en el
  rezago k = cor(x[t+k], y[t])):
  "relvol:<x>" = desvío del ciclo de x / desvío del ciclo de log(PBI) (x = inv, cons, unemp);
  "ccf<k>:<x>" = correlación cruzada con el PBI, k = -1, 0, +1;
  "ac1:<x>" = autocorrelación de rezago 1 (x = gdp, inv, cons, unemp).
"""
import csv
import json
import os
import sys

import numpy as np

LAMBDA = 1600.0
STOCKS = ["CASH", "DEPOSITS", "CONSGOODS", "CAPGOODS", "LOANS", "BONDS", "RESERVES", "ADVANCES"]


def read_csv(path):
    rows = []
    with open(path) as f:
        for r in csv.reader(f):
            if not r:
                continue
            rows.append([float(x) if x not in ("", "NaN") else np.nan for x in r])
    a = np.array(rows)
    return a[:, 0], a[:, 1:]


def hp(y, lam=LAMBDA):
    n = len(y)
    d = np.zeros((n - 2, n))
    for i in range(n - 2):
        d[i, i], d[i, i + 1], d[i, i + 2] = 1.0, -2.0, 1.0
    trend = np.linalg.solve(np.eye(n) + lam * d.T @ d, y)
    return trend, y - trend


def acov(x, y, k):
    # Estimador de acf()/ccf() de R: cov(x[t+k], y[t]) dividido por n, con las medias de toda la serie.
    n = len(x)
    xm, ym = x - x.mean(), y - y.mean()
    if k >= 0:
        return float(np.sum(xm[k:] * ym[:n - k]) / n)
    return float(np.sum(xm[:n + k] * ym[-k:]) / n)


def corr_k(x, y, k):
    return acov(x, y, k) / np.sqrt(acov(x, x, 0) * acov(y, y, 0))


def cycle_moments(s):
    lv = s["levels"]
    cyc = {"gdp": hp(np.log(lv["realGDP"]))[1], "inv": hp(np.log(lv["realinv"]))[1],
           "cons": hp(np.log(lv["realcons"]))[1], "unemp": hp(lv["unemp"])[1]}
    m = {}
    sd_gdp = cyc["gdp"].std()
    for x in ("inv", "cons", "unemp"):
        m[f"relvol:{x}"] = float(cyc[x].std() / sd_gdp)
        for k in (-1, 0, 1):
            m[f"ccf{k:+d}:{x}"] = corr_k(cyc[x], cyc["gdp"], k)
    for x in ("gdp", "inv", "cons", "unemp"):
        m[f"ac1:{x}"] = corr_k(cyc[x], cyc[x], 1)
    return m


def growth_pct(p):
    return 100.0 * (p[1:] - p[:-1]) / p[:-1]


def run_series(data):
    g = lambda name: read_csv(os.path.join(data, name + "1.csv"))[1]
    unemp = g("unemployment")[:, 0]
    cp = g("cAvPrice")[:, 0]
    kp = g("kAvPrice")[:, 0]
    ni = g("hhAvNetIncome")[:, 0]
    cons = np.nansum(g("cFirmsRealSales"), axis=1)
    inv_units = np.nansum(g("cFirmsRealInvestment"), axis=1)
    inv = inv_units * kp / cp
    bb = g("aggBBS")
    cb = g("aggCFBS")
    s = {k: i for i, k in enumerate(STOCKS)}
    lev_b = bb[:, s["LOANS"]] / (bb[:, s["DEPOSITS"]] + bb[:, s["LOANS"]] + bb[:, s["BONDS"]]
                                 + bb[:, s["RESERVES"]] + bb[:, s["ADVANCES"]])
    lev_c = -cb[:, s["LOANS"]] / (cb[:, s["DEPOSITS"]] + cb[:, s["CONSGOODS"]] + cb[:, s["CAPGOODS"]]
                                  + cb[:, s["LOANS"]])
    return {
        "unemp_raw": unemp,
        "levels": {"realGDP": cons + inv, "unemp": unemp, "realinv": inv, "realcons": cons,
                   "leverageB": lev_b, "leverageC": lev_c},
        "rates": {"inflationC%": growth_pct(cp), "inflationK%": growth_pct(kp),
                  "netIncomeGrowth": growth_pct(ni)},
    }


def main():
    root = sys.argv[1]
    out = sys.argv[sys.argv.index("--out") + 1] if "--out" in sys.argv else None
    runs = sorted(d for d in os.listdir(root) if d.startswith("run-") and os.path.exists(os.path.join(root, d, "DONE")))
    series, crashed = {}, []
    for r in runs:
        s = run_series(os.path.join(root, r, "data"))
        if np.any(s["unemp_raw"] > 0.8):
            crashed.append(r)
            continue
        series[r] = s
    cols = ["realGDP", "unemp", "realinv", "realcons", "inflationC%", "inflationK%", "netIncomeGrowth",
            "leverageB", "leverageC"]
    summary, per_run = {}, {r: {} for r in series}
    for c in cols:
        kind = "rates" if c in ("inflationC%", "inflationK%", "netIncomeGrowth") else "levels"
        trends, cycles = [], []
        for r, s in series.items():
            t, cy = hp(s[kind][c])
            trends.append(t)
            cycles.append(cy)
        trends, cycles = np.array(trends), np.array(cycles)
        n_rows = trends.shape[1]
        sim_rounds = 400  # filas del archivo de niveles (R: length(rgdp[,1]))
        start = sim_rounds - 100  # índice R (desde 1)
        end = sim_rounds if kind == "levels" else sim_rounds - 1
        w = slice(start - 1, min(end, n_rows))  # a índice Python
        avg_trend = trends.mean(axis=0)[w]
        summary[c] = {
            "Average Trend": float(avg_trend.mean()),
            "Standard Deviation Trend": float(avg_trend.std(ddof=1) / avg_trend.mean()),
            "Max-Min Trend": float((avg_trend.max() - avg_trend.min()) / avg_trend.mean()),
            "Standard Deviation Cycle": float(np.mean([(cy[w] / t[w]).std(ddof=1) for t, cy in zip(trends, cycles)])),
        }
        for r, t, cy in zip(series, trends, cycles):
            per_run[r][c] = float(t[w].mean())
            per_run[r][f"cycSD:{c}"] = float((cy[w] / t[w]).std(ddof=1))
    for r, s in series.items():
        per_run[r].update(cycle_moments(s))
    result = {"runs": runs, "crashed": crashed, "used": list(series), "summary": summary, "per_run": per_run}
    print(f"réplicas: {len(runs)}  caídas: {len(crashed)} {crashed}")
    print(f"{'':28s}" + "".join(f"{c:>16s}" for c in cols))
    for row in ["Average Trend", "Standard Deviation Trend", "Max-Min Trend", "Standard Deviation Cycle"]:
        print(f"{row:28s}" + "".join(f"{summary[c][row]:16.4f}" for c in cols))
    if per_run:
        print("\nPor réplica (promedio de su tendencia en la ventana): media, desvío, mín, máx")
        for c in per_run[next(iter(per_run))]:
            v = np.array([per_run[r][c] for r in per_run])
            sd = v.std(ddof=1) if len(v) > 1 else float("nan")
            print(f"  {c:18s} {v.mean():12.4f} {sd:12.4f} {v.min():12.4f} {v.max():12.4f}")
    if out:
        with open(out, "w") as f:
            json.dump(result, f, indent=1)


if __name__ == "__main__":
    main()
