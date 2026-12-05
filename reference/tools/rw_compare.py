"""Experimento R3.15 sobre el port (decisiones de Nico, 2026-12-05; plan-port-caiani.md, sec. 7, "Experimento R3.15"):
escrita y fijada antes de correr.

Lee reference/p0/runs/rw/<escenario>/run-XX (Ao, G0o, Ac, G0c, G0c-det; run-rw-night.sh con port-v4.test.ts y
P5_SCENARIO = A, G0, Ac, G0c) y las réplicas de P5 (reference/p0/runs/p5/A y G0), y escribe el informe en la salida
estándar. Ac y G0c = A y G0 con la extensión R3.15 (salario de reserva según la ec. 3.15 del paper) desde el 201: fuera de
lo verificado por V3, V4 y V5.
1. Homogeneidad: state-hash-200 idéntico en Ao, G0o, Ac y G0c de cada semilla y al de P5 (A); hash final de Ao y G0o igual
   al de P5 (A y G0) en las 20 semillas, y las 9 series de data/ idénticas byte a byte; Ao 1, 3 y 4 igual a
   port-v4-check-p5 (la compuerta); determinismo: G0c-det/run-01 con el mismo hash final que G0c/run-01; vigilancia del punto
   5a (desocupados del evento 11 con LAG_EMPLOYED(t−1) = 1, se espera 0 en las 81).
2. Medida principal: desempleo medio crudo de 301-400 (cociente). M1 = u(G0c) − u(Ac) (cuánto desempleo agrega retirar el
   Estado con la regla del paper); M2 = u(G0o) − u(G0c) (regla del paper contra código en G = 0; no es "el efecto de la
   inversión": la ec. 3.15 difiere del código en cuatro cosas, D1-D4, reglas-caiani.md, sec. 43). Wilcoxon de rangos con
   signo exacto, dos colas, por pares de la misma semilla; Holm sobre las 2 al 1%. Pares válidos por comparación: las dos
   réplicas con DONE, sin error, sin colapso (desempleo > 0,8 en algún trimestre) y sin el evento de la enmienda 3; con
   menos de 15, sin resultado (se consulta). Se informa la diferencia media con su intervalo del 95% (t), los pares con
   cada signo, la identidad por par u(G0o) − u(Ao) = M2 + M1 + [u(Ac) − u(Ao)] (semillas válidas en los cuatro) y la
   fracción del exceso de G0o explicada por la regla, M2 / (u(G0o) − u(Ao)): mediana por par y cociente de medias.
3. Ac contra Ao (no es criterio; dos colas, solo información): desempleo, inflación de consumo (tendencia HP), salario real
   y PBI real en 201-300 y 301-400; los 9 promedios de V4 en 301-400 de Ac y de Ao en desvíos del .jar
   (p0/runs/resumen-100.json), con la marca de 0,5 desvíos de V4 solo como regla visual.
4. Trayectoria, como G = 0 de P5 (pico, recuperación, estabilización, nivel final crudo y de tendencia, deuda e intereses /
   PBI): G0c junto a Ac y G0o junto a Ao. Colapso = desempleo > 0,8 en algún trimestre: si hay alguno, es un hallazgo que
   se investiga. Siempre con el impuesto negativo del evento 24 como % del PBI por trimestre (rw/negtax-pct-gdp-<par>.csv).
5. Mecanismo y empleo (sin prueba): por escenario, promedio de 301-400 (y 201-220) de los hogares por rama del salario en el
   evento 11 (ocupados y desocupados), desocupados con S > 2, salario pedido de los desocupados / salario de los ocupados,
   y empleo privado y público (cantidad).
Si el resultado no es el esperado por nadie, se reporta tal cual: no se ajusta nada.
Uso: python3 -I rw_compare.py  (desde reference/tools).
"""
import importlib.util
import json
import math
import os

import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
spec = importlib.util.spec_from_file_location("p5c", os.path.join(HERE, "p5_compare.py"))
p5c = importlib.util.module_from_spec(spec)
spec.loader.exec_module(p5c)
ab = p5c.ab

RUNS = p5c.RUNS
RW = os.environ.get("RW_DIR", os.path.join(RUNS, "rw"))  # RW_DIR: solo para probar la herramienta
P5 = os.path.join(RUNS, "p5")
SEEDS = list(range(1, 21))
ALPHA = 0.01
MIN_PAIRS = 15
SCEN = ("Ao", "G0o", "Ac", "G0c")
V4_COLS = ["realGDP", "unemp", "realinv", "realcons", "inflationC%", "inflationK%", "netIncomeGrowth", "leverageB", "leverageC"]
V4_UNITS = {"realGDP": "unidades reales de Caiani", "unemp": "cociente", "realinv": "unidades reales de Caiani",
            "realcons": "unidades reales de Caiani", "inflationC%": "pp trimestrales", "inflationK%": "pp trimestrales",
            "netIncomeGrowth": "pp trimestrales", "leverageB": "cociente", "leverageC": "cociente"}
MECH = [("wageDownEmployed", "ocupados que bajan (cantidad)"), ("wageUpEmployed", "ocupados que suben (cantidad)"),
        ("wageSameEmployed", "ocupados igual (cantidad)"), ("wageDownUnemployed", "desocupados que bajan (cantidad)"),
        ("wageUpUnemployed", "desocupados que suben (cantidad)"), ("wageSameUnemployed", "desocupados igual (cantidad)"),
        ("unemployedSOver2", "desocupados con S > 2 (cantidad)"),
        ("unemployedOverEmployedWage", "salario pedido desocupados / ocupados (cociente)"),
        ("privateEmployees", "empleo privado (cantidad)"), ("publicEmployees", "empleo público (cantidad)")]


def rd(base, sc, seed):
    return os.path.join(base, sc, f"run-{seed:02d}")


def read(path):
    return p5c.read(path)


def status(sc, seed):
    p5c.P5 = RW  # p5c.status lee p5c.rd(sc, seed) = <P5>/<sc>/run-XX
    st = p5c.status(sc, seed)
    log = read(os.path.join(rd(RW, sc, seed), "run.log")) or ""
    lag = [ln for ln in log.splitlines() if ln.startswith("vigilancia R3.15 (punto 5a)")]
    st["lagwatch"] = int(lag[-1].split(") ")[-1].split()[0]) if lag else None
    return st


def u301(st):
    return float(st["series"]["unemp_raw"][300:400].mean())


def holm(ps):
    """Holm al nivel ALPHA: devuelve, por índice, si se rechaza."""
    order = sorted(range(len(ps)), key=lambda i: ps[i])
    rej = [False] * len(ps)
    for k, i in enumerate(order):
        if ps[i] < ALPHA / (len(ps) - k):
            rej[i] = True
        else:
            break
    return rej


def pairs(st1, st2):
    return [s for s in SEEDS if p5c.valid(st1[s]) and p5c.valid(st2[s])]


def why_out(st, s):
    x = st[s]
    return ",".join(k for k in ("error", "collapse", "event3") if x[k]) + ("" if x["done"] else "sin DONE")


def homogeneity(st):
    out = ["== Homogeneidad =="]
    for s in SEEDS:
        hs = {sc: (read(os.path.join(rd(RW, sc, s), "state-hash-200")) or "").strip() for sc in SCEN}
        ref = (read(os.path.join(rd(P5, "A", s), "state-hash-200")) or "").strip()
        ok = all(hs.values()) and len(set(hs.values())) == 1 and ref == next(iter(hs.values()))
        out.append(f"   semilla {s:2d}: hash del tick 200 {'idéntico en Ao, G0o, Ac, G0c y P5' if ok else 'DISTINTO o faltante: ' + str({k: v[:12] for k, v in hs.items()}) + ' P5 ' + ref[:12]}")
    for new, old in (("Ao", "A"), ("G0o", "G0")):
        for s in SEEDS:
            h1 = (read(os.path.join(rd(RW, new, s), "state-hash")) or "").strip()
            h0 = (read(os.path.join(rd(P5, old, s), "state-hash")) or "").strip()
            same = all(read(os.path.join(rd(RW, new, s), "data", f"{x}1.csv")) == read(os.path.join(rd(P5, old, s), "data", f"{x}1.csv"))
                       and read(os.path.join(rd(P5, old, s), "data", f"{x}1.csv")) is not None for x in p5c.SERIES)
            out.append(f"   {new} semilla {s:2d}: hash final {'idéntico a P5 ' + old if h1 and h1 == h0 else 'DISTINTO o faltante'}; "
                       f"{'9 series idénticas a P5' if same else 'series DISTINTAS o faltantes'}")
    for s in (1, 3, 4):
        h1 = (read(os.path.join(rd(RW, "Ao", s), "state-hash")) or "").strip()
        h0 = (read(os.path.join(RUNS, "port-v4-check-p5", f"run-{s:02d}", "state-hash")) or "").strip()
        out.append(f"   compuerta, Ao semilla {s}: {'idéntico a port-v4-check-p5' if h1 and h1 == h0 else 'DISTINTO o faltante'}")
    d1 = (read(os.path.join(rd(RW, "G0c", 1), "state-hash")) or "").strip()
    d2 = (read(os.path.join(rd(RW, "G0c-det", 1), "state-hash")) or "").strip()
    out.append(f"   determinismo (G0c, semilla 1, dos veces): {'mismo hash' if d1 and d1 == d2 else 'DISTINTO o faltante'}")
    w = [(sc, s, st[sc][s]["lagwatch"]) for sc in SCEN for s in SEEDS]
    det = status("G0c-det", 1)["lagwatch"]
    w.append(("G0c-det", 1, det))
    missing = [f"{sc} {s}" for sc, s, v in w if v is None]
    nonzero = [f"{sc} {s}: {v}" for sc, s, v in w if v not in (None, 0)]
    out.append("   vigilancia 5a (desocupados del evento 11 con LAG_EMPLOYED(t−1) = 1; cantidad; se espera 0 en las 81): "
               + ("0 en las 81" if not missing and not nonzero else
                  "; ".join(([f"DISTINTO DE 0 en {len(nonzero)}: {nonzero} (se consulta)"] if nonzero else [])
                            + ([f"sin el dato en {len(missing)} réplicas (se consulta)"] if missing else []))))
    return out


def primary(st):
    out = ["\n== Medida principal: desempleo medio crudo de 301-400 (cociente); Wilcoxon exacto de dos colas, Holm sobre 2 al 1% =="]
    comps = (("M1 = u(G0c) − u(Ac): retirar el Estado con la regla del paper", "Ac", "G0c"),
             ("M2 = u(G0o) − u(G0c): regla del paper contra código, en G = 0", "G0c", "G0o"))
    res, ps = [], []
    for label, a, b in comps:
        ok = pairs(st[a], st[b])
        lines = [f"   {label} (2º − 1º, 1º = {a}, 2º = {b}): pares válidos {len(ok)} de 20"]
        for s in SEEDS:
            if s not in ok:
                lines.append(f"      semilla {s} fuera ({a}: {why_out(st[a], s) or 'válida'}; {b}: {why_out(st[b], s) or 'válida'})")
        if len(ok) < MIN_PAIRS:
            lines.append(f"      menos de {MIN_PAIRS} pares: sin resultado (se consulta)")
            res.append((lines, None))
            ps.append(None)
            continue
        d = [u301(st[b][s]) - u301(st[a][s]) for s in ok]
        p, wp, n = p5c.wilcoxon_exact(d, "two-sided")
        m, lo, hi = p5c.summarize(d)
        lines.append(f"      1º {np.mean([u301(st[a][s]) for s in ok]):.5f}  2º {np.mean([u301(st[b][s]) for s in ok]):.5f}  "
                     f"d medio {m:+.5f} [{lo:+.5f}, {hi:+.5f}] (cociente; ×100 = pp)  2º > 1º en {sum(x > 0 for x in d)}/{len(ok)}, "
                     f"2º < 1º en {sum(x < 0 for x in d)}/{len(ok)}  W+ {wp:g} (n {n})  p {p:.3g}")
        for s, x in zip(ok, d):
            lines.append(f"      semilla {s:2d}: d {x:+.5f} (cociente)")
        res.append((lines, p))
        ps.append(p)
    done = [p for p in ps if p is not None]
    rej = holm(done) if len(done) == len(ps) else None
    for k, (lines, p) in enumerate(res):
        out += lines
        if p is not None:
            verdict = ("sin resultado de Holm (falta la otra prueba; se consulta)" if rej is None
                       else ("distinto de 0 (Holm al 1%)" if rej[k] else "no se rechaza d = 0 (Holm al 1%)"))
            out.append(f"      -> {verdict}")
    # Identidad por par y fracción del exceso explicada por la regla.
    ok4 = [s for s in SEEDS if all(p5c.valid(st[sc][s]) for sc in SCEN)]
    out.append(f"\n   Identidad por par (semillas válidas en los cuatro: {len(ok4)}): u(G0o) − u(Ao) = M2 + M1 + [u(Ac) − u(Ao)] (cociente)")
    if ok4:
        U = {sc: np.array([u301(st[sc][s]) for s in ok4]) for sc in SCEN}
        exc = U["G0o"] - U["Ao"]
        m2, m1, ra = U["G0o"] - U["G0c"], U["G0c"] - U["Ac"], U["Ac"] - U["Ao"]
        out.append(f"      medias: {exc.mean():+.5f} = {m2.mean():+.5f} (M2) + {m1.mean():+.5f} (M1) + {ra.mean():+.5f} (Ac − Ao); "
                   f"residuo máximo por par {np.max(np.abs(exc - m2 - m1 - ra)):.2e}")
        frac = m2 / exc
        out.append(f"      fracción del exceso de G0o sobre Ao explicada por la regla (M2 / (u(G0o) − u(Ao)); cociente): "
                   f"mediana por par {float(np.median(frac)):.4f}, cociente de medias {float(m2.mean() / exc.mean()):.4f}")
        for s, e, a, b, c in zip(ok4, exc, m2, m1, ra):
            out.append(f"      semilla {s:2d}: {e:+.5f} = {a:+.5f} + {b:+.5f} + {c:+.5f}")
    return out


def extra(st_):
    """Medidas de Ac contra Ao en 201-300 además de las de p5_compare.measures."""
    s, p5 = st_["series"], st_["p5"]
    real_wage = p5["avgEmployedWage"] / st_["cp"]
    return {"realwage_201_300": float(real_wage[200:300].mean()), "realGDP_201_300": float(s["levels"]["realGDP"][200:300].mean())}


AC_KEYS = [("unemp_201_300", "cociente"), ("unemp_301_400", "cociente"), ("a", "inflación C 201-300, pp trimestrales, tendencia HP"),
           ("infl_301_400", "inflación C 301-400, pp trimestrales, tendencia HP"), ("realwage_201_300", "u. Caiani / cAvPrice"),
           ("realwage_301_400", "u. Caiani / cAvPrice"), ("realGDP_201_300", "unidades reales de Caiani"),
           ("realGDP_301_400", "unidades reales de Caiani")]


def v4_avgs(st_):
    s = st_["series"]
    out = {}
    for c in V4_COLS:
        kind = "rates" if c in ("inflationC%", "inflationK%", "netIncomeGrowth") else "levels"
        t, _ = ab.hp(s[kind][c])
        end = 400 if kind == "levels" else 399
        out[c] = float(t[299:end].mean())
    return out


def ac_vs_ao(st):
    out = ["\n== Ac contra Ao: la economía corregida ya no es Caiani validado (no es criterio; Wilcoxon de dos colas, solo información) =="]
    ok = pairs(st["Ao"], st["Ac"])
    out.append(f"   pares válidos {len(ok)} de 20" + "".join(f"; semilla {s} fuera" for s in SEEDS if s not in ok))
    if len(ok) >= 2:
        M = {sc: {s: {**p5c.measures(st[sc][s]), **extra(st[sc][s])} for s in ok} for sc in ("Ao", "Ac")}
        for k, unit in AC_KEYS:
            d = [M["Ac"][s][k] - M["Ao"][s][k] for s in ok]
            p, wp, n = p5c.wilcoxon_exact(d, "two-sided")
            m, lo, hi = p5c.summarize(d)
            out.append(f"   {k} [{unit}]: Ao {np.mean([M['Ao'][s][k] for s in ok]):.6g}  Ac {np.mean([M['Ac'][s][k] for s in ok]):.6g}  "
                       f"d medio {m:+.6g} [{lo:+.6g}, {hi:+.6g}]  Ac > Ao en {sum(x > 0 for x in d)}/{len(ok)}  p {p:.3g}")
    jar = json.load(open(os.path.join(RUNS, "resumen-100.json")))["per_run"]
    out.append("   9 promedios de V4 en 301-400, en desvíos entre réplicas del .jar ((media − media del .jar) / desvío del .jar); "
               "|z| < 0,5 es la marca del tamaño de V4, solo como regla visual (Ac viene de una transición desde el 201, no de un estacionario)")
    for c in V4_COLS:
        jv = np.array([r[c] for r in jar.values()])
        jm, js = float(jv.mean()), float(jv.std(ddof=1))
        cells = []
        for sc in ("Ao", "Ac"):
            v = [v4_avgs(st[sc][s])[c] for s in SEEDS if p5c.valid(st[sc][s])]
            cells.append(f"{sc} {np.mean(v):.6g} (z {(np.mean(v) - jm) / js:+.2f}{', fuera de 0,5' if abs((np.mean(v) - jm) / js) >= 0.5 else ''})" if v else f"{sc} -")
        out.append(f"   {c} [{V4_UNITS[c]}]: .jar {jm:.6g} (desvío {js:.3g});  " + ";  ".join(cells))
    return out


def trajectory(st, a, g, label):
    out, verdict = p5c.g0_report(st[a], st[g])
    out[0] = f"\n== Trayectoria {label}: {g} junto a {a} (colapso = desempleo > 0,8 en algún trimestre; si hay, es un hallazgo y se investiga) =="
    out[-1] = out[-1].replace("criterio: PASA", "sin colapsos").replace("criterio: NO PASA (hallazgo: se investiga)", "HAY COLAPSOS (hallazgo: se investiga)")
    out.insert(1, f"   (en cada línea, \"A\" es {a}; la media de 101-200 es la de {g})")
    return out


def negtax(st, a, g, tag):
    out = [f"\n== Impuesto negativo del evento 24, {g} (entre paréntesis {a}); % del PBI nominal trimestral, promedio por tramo; sin umbral =="]
    out.append("   semilla  " + "  ".join(f"{x}-{y}".rjust(22) for x, y in p5c.NEGTAX_WINDOWS))
    rows = [f"tick (trimestre),seed (semilla),{g} (% del PBI nominal),{a} (% del PBI nominal)"]
    for s in SEEDS:
        sg, sa = st[g][s], st[a][s]
        if not sg["done"]:
            out.append(f"   {s:7d}  sin DONE")
            continue
        rg = p5c.negtax_pct(sg)
        ra = p5c.negtax_pct(sa) if sa["done"] else np.full(400, np.nan)
        out.append(f"   {s:7d}  " + "  ".join(f"{float(rg[x - 1:y].mean()):.3g} ({float(ra[x - 1:y].mean()):.3g})".rjust(22) for x, y in p5c.NEGTAX_WINDOWS))
        rows += [f"{t},{s},{rg[t - 1]:.9g},{ra[t - 1]:.9g}" for t in range(201, 401)]
    path = os.path.join(RW, f"negtax-pct-gdp-{tag}.csv")
    with open(path, "w") as f:
        f.write("\n".join(rows) + "\n")
    out.append(f"   por trimestre: {path}")
    return out


def mechanism(st):
    out = ["\n== Mecanismo y empleo (sin prueba): por escenario, media entre semillas del promedio de cada réplica en el tramo =="]
    for sl, name in ((slice(200, 220), "201-220"), (slice(300, 400), "301-400")):
        out.append(f"   tramo {name}:")
        for key, label in MECH:
            cells = []
            for sc in SCEN:
                v = [float(np.nanmean(st[sc][s]["p5"][key][sl])) for s in SEEDS if st[sc][s]["done"] and key in st[sc][s]["p5"]]
                cells.append(f"{sc} {np.mean(v):.4g}" if v else f"{sc} -")
            out.append(f"      {label}: " + ";  ".join(cells))
    return out


def main():
    st = {sc: {s: status(sc, s) for s in SEEDS} for sc in SCEN}
    lines = ["Experimento R3.15: Ac y G0c con la extensión R3.15 activa desde el 201 (fuera de lo verificado por V3, V4 y V5)\n"]
    lines += homogeneity(st)
    lines += primary(st)
    lines += ac_vs_ao(st)
    lines += trajectory(st, "Ac", "G0c", "con la regla del paper")
    lines += negtax(st, "Ac", "G0c", "c")
    lines += trajectory(st, "Ao", "G0o", "con el código (P5)")
    lines += negtax(st, "Ao", "G0o", "o")
    lines += mechanism(st)
    print("\n".join(lines))


if __name__ == "__main__":
    main()
