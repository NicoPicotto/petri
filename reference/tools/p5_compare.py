"""Criterios de P5 sobre el port (plan-port-caiani.md, sec. 7; decisiones de Nico, 2026-11-30): escrita antes de correr.

Lee reference/p0/runs/p5/<escenario>/run-XX (A, B, Bp, G0, B-det; port-v4.test.ts con P5_SCENARIO) y escribe el informe en
la salida estándar:
1. Homogeneidad: state-hash-200 idéntico en A, B, Bp y G0 de cada semilla; A contra V4 (hash final donde hay referencia:
   port-v4-check-*/run-XX/state-hash o "hash del estado final" del run.log de port-v4-100; y las 9 series de data/
   idénticas byte a byte a las de port-v4-100); determinismo: B-det/run-01 con el mismo hash final que B/run-01.
2. Fase 0 (criterio): pares A/B válidos (las dos con DONE, sin error, sin colapso —desempleo > 0,8 en algún trimestre— y
   sin el evento de la enmienda 3 en ninguna); con menos de 15, no hay resultado. a) promedio de la tendencia HP
   (lambda 1600, toda la serie) de la inflación C en los trimestres 201-300; b) promedio de log(cAvPrice) en 301-400.
   Wilcoxon de rangos con signo exacto, una cola (B > A), p < 0,01 en las dos. Se informa: B > A, diferencia media con
   intervalo del 95% (t), inflación anualizada, inflación de 301-400 (promedio de la tendencia, como V4) y las medidas
   secundarias. Si no pasa, se reporta; no se ajusta nada.
3. B contra B′ (no es criterio): las mismas medidas, Wilcoxon de dos colas como información.
4. G = 0 (criterio de la Fase 1): pasa si no colapsa ninguna de las 20; trayectoria por semilla (pico, recuperación,
   estabilización, nivel final crudo y de tendencia), junto a A, con deuda e intereses sobre el PBI nominal. Siempre junto
   con el impuesto negativo del evento 24 (Nico, 2026-12-01, antes de correr: rescate del Estado que sigue existiendo con
   G = 0; sin umbral): monto como % del PBI nominal en cada trimestre del 201 al 400, de G = 0 y de A de la misma semilla,
   en p5/g0-negtax-pct-gdp.csv, y su evolución por tramos (201-220, 221-240, 241-300, 301-350, 351-400) en el informe.
Dato informado agregado el 2026-12-02 (Nico, después del resultado de la Fase 0; no toca el criterio): deuda neta del
gobierno sobre el PBI (adelanto + bonos − saldo de la cuenta del gobierno en el BC, después del evento 28), en 2 y 3.
Uso: python3 -I p5_compare.py  (desde reference/tools).
"""
import importlib.util
import math
import os
import re

import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
spec = importlib.util.spec_from_file_location("ab", os.path.join(HERE, "analyze_baseline.py"))
ab = importlib.util.module_from_spec(spec)
spec.loader.exec_module(ab)
spec2 = importlib.util.spec_from_file_location("v4c", os.path.join(HERE, "v4_compare.py"))
v4c = importlib.util.module_from_spec(spec2)
spec2.loader.exec_module(v4c)

RUNS = os.path.join(HERE, "..", "p0", "runs")
P5 = os.environ.get("P5_DIR", os.path.join(RUNS, "p5"))  # P5_DIR: solo para probar la herramienta
SEEDS = range(1, 21)
SERIES = ["unemployment", "cAvPrice", "kAvPrice", "hhAvNetIncome", "cFirmsRealSales", "cFirmsRealInvestment", "aggCFBS",
          "aggBBS", "banksCapitalRatio"]
ALPHA = 0.01
MIN_PAIRS = 15
# Unidad de cada medida del informe (norma de Nico, 2026-12-02: todo informe dice la unidad de cada columna).
UNITS = {
    "a": "pp trimestrales, tendencia HP", "b": "log de cAvPrice (u. Caiani)", "infl_301_400": "pp trimestrales, tendencia HP",
    "unemp_201_300": "cociente", "unemp_301_400": "cociente", "realwage_301_400": "u. Caiani / cAvPrice",
    "realGDP_301_400": "unidades reales de Caiani", "inflK_301_400": "pp trimestrales, tendencia HP",
    "debt_gdp_301_400": "cociente del PBI nominal trimestral", "bankBonds_gdp": "cociente del PBI nominal trimestral",
    "cbBonds_gdp": "cociente del PBI nominal trimestral", "tAdv_gdp": "cociente del PBI nominal trimestral",
    "netDebt_gdp_301_400": "cociente del PBI nominal trimestral; después del evento 28",
    "defaults_201_400": "cantidad", "negHH": "cantidad", "negTax_gdp_301_400": "cociente del PBI nominal trimestral",
}


def read_p5(path):
    """data/p5.csv con la unidad de cada columna en el encabezado ("nombre (unidad)"); sin unidad, error."""
    with open(path, encoding="utf8") as f:
        head = f.readline().rstrip("\n").split(",")
    names = []
    for h in head:
        m = re.match(r"^(\S+) \((.+)\)$", h)
        if not m:
            raise SystemExit(f"{path}: columna sin unidad en el encabezado: {h!r} (p5-units-relabel.py)")
        names.append(m.group(1))
    arr = np.loadtxt(path, delimiter=",", skiprows=1, ndmin=2, encoding="utf8")
    return {n: arr[:, i] for i, n in enumerate(names)}


def rd(sc, seed):
    return os.path.join(P5, sc, f"run-{seed:02d}")


def read(path):
    try:
        with open(path) as f:
            return f.read()
    except OSError:
        return None


def status(sc, seed):
    d = rd(sc, seed)
    log = read(os.path.join(d, "run.log")) or ""
    st = {"done": os.path.exists(os.path.join(d, "DONE")), "error": "ERROR en el tick" in log,
          "event3": "primer rescate con ratios no finitos" in log, "collapse": None, "series": None}
    if st["done"]:
        s = ab.run_series(os.path.join(d, "data"))
        st["series"] = s
        st["collapse"] = bool(np.any(s["unemp_raw"] > 0.8))
        st["p5"] = read_p5(os.path.join(d, "data", "p5.csv"))
        st["cp"] = ab.read_csv(os.path.join(d, "data", "cAvPrice1.csv"))[1][:, 0]
    return st


def valid(st):
    return st["done"] and not st["error"] and not st["collapse"] and not st["event3"]


def measures(st):
    infl = ab.growth_pct(st["cp"])  # fila j = tick j + 2
    trend, _ = ab.hp(infl)
    lp = np.log(st["cp"])  # fila i = tick i + 1
    s = st["series"]
    p5 = st["p5"]
    w = slice(300, 400)  # ticks 301-400 en las series de niveles
    real_wage = p5["avgEmployedWage"] / st["cp"]
    nominal_gdp = s["levels"]["realGDP"] * st["cp"]
    debt = p5["bankBonds"] + p5["cbBonds"] + p5["treasuryAdvance"]
    infl_k = ab.hp(s["rates"]["inflationK%"])[0]
    return {
        "a": float(trend[199:299].mean()),
        "b": float(lp[300:400].mean()),
        "infl_301_400": float(trend[299:399].mean()),
        "unemp_201_300": float(s["unemp_raw"][200:300].mean()),
        "unemp_301_400": float(s["unemp_raw"][w].mean()),
        "realwage_301_400": float(real_wage[w].mean()),
        "realGDP_301_400": float(s["levels"]["realGDP"][w].mean()),
        "inflK_301_400": float(infl_k[299:399].mean()),
        "debt_gdp_301_400": float((debt[w] / 1e6 / nominal_gdp[w]).mean()),
        "bankBonds_gdp": float((p5["bankBonds"][w] / 1e6 / nominal_gdp[w]).mean()),
        "cbBonds_gdp": float((p5["cbBonds"][w] / 1e6 / nominal_gdp[w]).mean()),
        "tAdv_gdp": float((p5["treasuryAdvance"][w] / 1e6 / nominal_gdp[w]).mean()),
        # Deuda neta del gobierno (Nico, 2026-12-02; dato informado, no criterio): adelanto + bonos − saldo de la cuenta del
        # gobierno en el BC, medida después del evento 28 (antes de la emisión del 29), el único momento del tick con el saldo
        # de la cuenta en data/p5.csv (govAccountBefore29). Ahí: el adelanto es el del cierre del tick anterior (solo cambia
        # en el 29, treasuryAdvanceEvent; sin interés ni vencimiento); los bonos son 0 (vencimiento 1, se pagan en el 22:
        # bondInterestEvent, age === maturity). No cuenta las ganancias del BC que el 29 acredita después.
        "netDebt_gdp_301_400": float(((p5["treasuryAdvance"][299:399] - p5["govAccountBefore29"][w]) / 1e6 / nominal_gdp[w]).mean()),
        "defaults_201_400": int(p5["cDefaults"][200:].sum() + p5["kDefaults"][200:].sum() + p5["bankDefaults"][200:].sum()),
        "negHH": int(p5["negHHDepositsCum"][-1]),
        "negTax_gdp_301_400": float((p5["negTaxAmount"][w] / 1e6 / nominal_gdp[w]).mean()),
    }


def wilcoxon_exact(d, alternative):
    """p de Wilcoxon de rangos con signo, exacto (sin ceros; rangos medios si hay empates en |d|, distribución exacta sin empates)."""
    d = [x for x in d if x != 0]
    n = len(d)
    order = sorted(range(n), key=lambda i: abs(d[i]))
    ranks = [0.0] * n
    i = 0
    while i < n:
        j = i
        while j + 1 < n and abs(d[order[j + 1]]) == abs(d[order[i]]):
            j += 1
        for k in range(i, j + 1):
            ranks[order[k]] = (i + j) / 2 + 1
        i = j + 1
    wp = sum(r for r, x in zip(ranks, d) if x > 0)
    top = n * (n + 1) // 2
    c = [0] * (top + 1)
    c[0] = 1
    for k in range(1, n + 1):
        for s in range(top, k - 1, -1):
            c[s] += c[s - k]
    tot = 2 ** n
    ge = sum(c[s] for s in range(top + 1) if s >= wp - 1e-9) / tot
    le = sum(c[s] for s in range(top + 1) if s <= wp + 1e-9) / tot
    if alternative == "greater":
        return ge, wp, n
    return min(1.0, 2 * min(ge, le)), wp, n


def tq(df, p=0.975):
    lo, hi = 0.0, 50.0
    for _ in range(80):
        mid = (lo + hi) / 2
        if 1 - v4c.t_pvalue(mid, df) / 2 < p:
            lo = mid
        else:
            hi = mid
    return (lo + hi) / 2


def summarize(d):
    n = len(d)
    m = float(np.mean(d))
    sd = float(np.std(d, ddof=1)) if n > 1 else float("nan")
    h = tq(n - 1) * sd / math.sqrt(n) if n > 1 else float("nan")
    return m, m - h, m + h


def paired(stA, stB, keys, label, alternative, criterion):
    seeds = [s for s in SEEDS if valid(stA[s]) and valid(stB[s])]
    out = [f"\n== {label}: pares válidos {len(seeds)} de 20 =="]
    for s in SEEDS:
        if s not in seeds:
            why = [f"{n}: " + ",".join(k for k in ("error", "collapse", "event3") if st[s][k]) + ("" if st[s]["done"] else "sin DONE")
                   for n, st in (("1º", stA), ("2º", stB))]
            out.append(f"   semilla {s} fuera ({'; '.join(why)})")
    if len(seeds) < MIN_PAIRS:
        out.append(f"   menos de {MIN_PAIRS} pares: sin resultado (se consulta)")
        return out, None
    MA = {s: measures(stA[s]) for s in seeds}
    MB = {s: measures(stB[s]) for s in seeds}
    verdict = True
    for k in keys:
        d = [MB[s][k] - MA[s][k] for s in seeds]
        p, wp, n = wilcoxon_exact(d, alternative)
        m, lo, hi = summarize(d)
        pos = sum(x > 0 for x in d)
        mark = ""
        if k in criterion:
            ok = p < ALPHA
            verdict = verdict and ok
            mark = "  <- criterio: " + ("PASA" if ok else "NO PASA")
        out.append(f"   {k} [{UNITS[k]}]\n   {'':18s} 1º {np.mean([MA[s][k] for s in seeds]):.6g}  2º {np.mean([MB[s][k] for s in seeds]):.6g}  "
                   f"d medio {m:.6g} [{lo:.6g}, {hi:.6g}]  2º > 1º en {pos}/{len(seeds)}  W+ {wp:g} (n {n})  p {p:.3g}{mark}")
        if k == "a":
            ann = lambda q: 100 * ((1 + q / 100) ** 4 - 1)
            out.append(f"   {'':18s} anualizada: 1º {np.mean([ann(MA[s][k]) for s in seeds]):.3f}%  2º {np.mean([ann(MB[s][k]) for s in seeds]):.3f}%")
        if k == "b":
            out.append(f"   {'':18s} brecha de nivel media exp(d) − 1: {100 * (math.exp(m) - 1):.2f}%")
    for s in seeds:
        out.append(f"   semilla {s:2d}: d(a) {MB[s]['a'] - MA[s]['a']:+.4f} pp trimestrales  d(b) {MB[s]['b'] - MA[s]['b']:+.4f} log")
    return out, verdict if criterion else None


def g0_report(stA, stG):
    out = ["\n== G = 0 (criterio de la Fase 1: pasa si no colapsa ninguna de las 20) =="]
    collapsed, noresult = [], []
    for s in SEEDS:
        g, a = stG[s], stA[s]
        if not g["done"] or g["error"]:
            noresult.append(s)
            out.append(f"   semilla {s:2d}: sin resultado ({'error' if g['error'] else 'sin DONE'}; se consulta)")
            continue
        u = g["series"]["unemp_raw"]
        if g["collapse"]:
            collapsed.append(s)
        ma4 = np.convolve(u, np.ones(4) / 4, mode="full")[:len(u)]  # media de t-3..t (fila i = tick i + 1)
        base = u[100:200].mean()
        pk = 200 + int(np.argmax(u[200:400]))
        rec = next((i + 1 for i in range(pk + 1, 400) if ma4[i] <= base), None)
        final = u[300:400].mean()
        final_tr = ab.hp(u)[0][300:400].mean()
        stab = next((i + 1 for i in range(203, 400) if abs(ma4[i] - final) <= 0.01), None)
        a_final = a["series"]["unemp_raw"][300:400].mean() if a["done"] else float("nan")
        m = measures(g)
        out.append(f"   semilla {s:2d}: {'COLAPSA' if g['collapse'] else 'sin colapso'}{' (evento de la enmienda 3)' if g['event3'] else ''}; "
                   f"pico de desempleo {100 * u[pk]:.2f}% en el trimestre {pk + 1}; recuperación (trimestre) {rec if rec else 'no vuelve'} (media 101–200 {100 * base:.2f}%); "
                   f"estabilización (trimestre) {stab}; desempleo final {100 * final:.2f}% (tendencia {100 * final_tr:.2f}%; A {100 * a_final:.2f}%); "
                   f"deuda / PBI nominal trimestral (cociente) {m['debt_gdp_301_400']:.3f}; impuesto negativo / PBI (cociente) {m['negTax_gdp_301_400']:.3g} (A {measures(a)['negTax_gdp_301_400'] if a['done'] else float('nan'):.3g}); intereses / PBI (cociente) {float((g['p5']['bondInterest'][300:400] / 1e6 / (g['series']['levels']['realGDP'][300:400] * g['cp'][300:400])).mean()):.5f}")
    verdict = None if noresult else not collapsed
    out.append(f"   colapsan {len(collapsed)} {collapsed}; sin resultado {len(noresult)} {noresult}; "
               + ("criterio: " + ("PASA" if verdict else "NO PASA (hallazgo: se investiga)") if verdict is not None else "criterio: sin resultado completo (se consulta)"))
    return out, verdict


NEGTAX_WINDOWS = ((201, 220), (221, 240), (241, 300), (301, 350), (351, 400))


def negtax_pct(st):
    """Impuesto negativo del evento 24 como % del PBI nominal, por trimestre (fila i = tick i + 1)."""
    return 100 * st["p5"]["negTaxAmount"] / 1e6 / (st["series"]["levels"]["realGDP"] * st["cp"])


def negtax_report(stA, stG):
    """Siempre junto al resultado de G = 0 (Nico, 2026-12-01): sin umbral; se interpreta como un rescate del Estado."""
    out = ["\n== G = 0: impuesto negativo del evento 24 (% del PBI nominal; rescate del Estado que sigue con G = 0; sin umbral) ==",
           "   promedio por tramo de trimestres, en % del PBI nominal trimestral, G = 0 (A de la misma semilla entre paréntesis):",
           "   semilla  " + "  ".join(f"{a}-{b}".rjust(22) for a, b in NEGTAX_WINDOWS)]
    rows = ["tick (trimestre),seed (semilla),G0 (% del PBI nominal),A (% del PBI nominal)"]
    per_window = {w: [] for w in NEGTAX_WINDOWS}
    for s in SEEDS:
        g, a = stG[s], stA[s]
        if not g["done"]:
            out.append(f"   {s:7d}  sin DONE")
            continue
        rg = negtax_pct(g)
        ra = negtax_pct(a) if a["done"] else np.full(400, np.nan)
        cells = []
        for w in NEGTAX_WINDOWS:
            sl = slice(w[0] - 1, w[1])
            vg, va = float(rg[sl].mean()), float(ra[sl].mean())
            per_window[w].append(vg)
            cells.append(f"{vg:.3g} ({va:.3g})".rjust(22))
        out.append(f"   {s:7d}  " + "  ".join(cells))
        for t in range(201, 401):
            rows.append(f"{t},{s},{rg[t - 1]:.9g},{ra[t - 1]:.9g}")
    out.append("   mediana  " + "  ".join((f"{float(np.median(v)):.3g}" if v else "-").rjust(22) for v in per_window.values()))
    out.append("   máximo   " + "  ".join((f"{float(np.max(v)):.3g}" if v else "-").rjust(22) for v in per_window.values()))
    path = os.path.join(P5, "g0-negtax-pct-gdp.csv")
    with open(path, "w") as f:
        f.write("\n".join(rows) + "\n")
    out.append(f"   por trimestre: {path}")
    return out


def homogeneity(st):
    out = ["== Homogeneidad =="]
    for s in SEEDS:
        hs = {sc: (read(os.path.join(rd(sc, s), "state-hash-200")) or "").strip() for sc in ("A", "B", "Bp", "G0")}
        vals = set(v for v in hs.values() if v)
        ok = len(vals) == 1 and all(hs.values())
        out.append(f"   semilla {s:2d}: hash del tick 200 {'idéntico en A, B, Bp y G0' if ok else 'DISTINTO o faltante: ' + str({k: v[:12] for k, v in hs.items()})}")
    for s in SEEDS:
        a = (read(os.path.join(rd("A", s), "state-hash")) or "").strip()
        refs = []
        for d in sorted(os.listdir(RUNS)):
            if d.startswith("port-v4-check-"):
                h = (read(os.path.join(RUNS, d, f"run-{s:02d}", "state-hash")) or "").strip()
                if h:
                    refs.append((d, h))
        log = read(os.path.join(RUNS, "port-v4-100", f"run-{s:02d}", "run.log")) or ""
        for line in log.splitlines():
            if line.startswith("hash del estado final"):
                refs.append(("port-v4-100", line.split()[-1]))
        hv = "A sin hash final" if not a else "sin hash de referencia" if not refs else ("hash final idéntico a " + ", ".join(d for d, h in refs if h == a)
                                                        if all(h == a for _, h in refs) else "hash final DISTINTO: " + str(refs))
        v4 = os.path.join(RUNS, "port-v4-100", f"run-{s:02d}", "data")
        if os.path.isdir(v4) and os.path.isdir(os.path.join(rd("A", s), "data")):
            same = all(read(os.path.join(v4, f"{x}1.csv")) == read(os.path.join(rd("A", s), "data", f"{x}1.csv")) for x in SERIES)
            sv = "9 series idénticas a V4" if same else "series DISTINTAS de V4"
        else:
            sv = "sin réplica de V4" if not os.path.isdir(v4) else "A sin series"
        out.append(f"   A semilla {s:2d}: {hv}; {sv}")
    b1 = (read(os.path.join(rd("B", 1), "state-hash")) or "").strip()
    b2 = (read(os.path.join(rd("B-det", 1), "state-hash")) or "").strip()
    out.append(f"   determinismo (B, semilla 1, dos veces): {'mismo hash' if b1 and b1 == b2 else 'DISTINTO o faltante'}")
    return out


def main():
    st = {sc: {s: status(sc, s) for s in SEEDS} for sc in ("A", "B", "Bp", "G0")}
    lines = homogeneity(st)
    keys = ["a", "b", "infl_301_400", "unemp_201_300", "unemp_301_400", "realwage_301_400", "realGDP_301_400", "inflK_301_400",
            "debt_gdp_301_400", "bankBonds_gdp", "cbBonds_gdp", "tAdv_gdp", "netDebt_gdp_301_400", "defaults_201_400", "negHH", "negTax_gdp_301_400"]
    out, v0 = paired(st["A"], st["B"], keys, "Fase 0: B contra A (1º = A, 2º = B)", "greater", ("a", "b"))
    lines += out
    lines.append(f"   CRITERIO DE LA FASE 0: {'sin resultado' if v0 is None else ('PASA' if v0 else 'NO PASA (se reporta, no se ajusta; se investiga)')}"
                 "  (las medidas que no son a y b se informan; sus p son de una cola, B > A, solo como información)")
    out, _ = paired(st["Bp"], st["B"], keys, "B contra B′ (1º = B′, 2º = B; no es criterio; p de dos colas)", "two-sided", ())
    lines += out
    out, _ = g0_report(st["A"], st["G0"])
    lines += out
    lines += negtax_report(st["A"], st["G0"])
    print("\n".join(lines))


if __name__ == "__main__":
    main()
