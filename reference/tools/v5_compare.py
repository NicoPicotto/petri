"""Criterio de V5 (sensibilidades): réplicas del port contra réplicas del .jar, por escenario.

Criterio fijado con Nico antes de correr (plan-port-caiani.md, sec. 4: 2026-11-19/20, enmiendas 2 y 3 del 2026-11-21 y
2026-11-24; aclaración del 2026-11-29). **No se corre sobre V5 hasta que Nico lo pida** (2026-11-27); por eso el modo
V5 exige --v5.

Modos:
  --v5    los 10 escenarios: .jar en p0/runs/v5-jar/<esc>/run-01..50, port en p0/runs/v5-port/<esc>/run-01..50.
  --v4    prueba de la herramienta: V4 con el criterio de V4 (34 estadísticos + 9 de dispersión, Holm sobre 43,
          tamaño 0,5) sobre las réplicas de V4 (p0/runs/baseline contra p0/runs/port-v4-100). Tiene que dar lo mismo
          que v4-compare-100.txt (1 falla, cycSD:netIncomeGrowth).
  --base  prueba del camino de V5 sobre las mismas réplicas del base (un escenario: eventos, descartes, 9 Welch y
          Fisher, Holm sobre esas 10 pruebas). Solo prueba la herramienta; no es parte de ningún criterio.
Opciones: --alpha 0.01, --k (0,7 en V5 y --base; 0,5 en --v4), --out <archivo.json> (clasificación por réplica y pruebas).

Uso: python3 -I v5_compare.py --v5|--v4|--base [opciones]   (desde cualquier carpeta)

Criterio de V5 (resumen; el texto que manda es el del plan):
- Por réplica, los 9 promedios de la tendencia de V4 (filtro HP λ = 1600, últimos 100 trimestres; mismas funciones que
  analyze_baseline.py).
- Evento numérico (enmienda 3): port, `bailoutNonFiniteRatios` > 0 (trimestre: la línea "primer rescate con ratios no
  finitos en el tick T" de run.log; las réplicas anteriores a la enmienda solo tienen el contador final); .jar, el primer
  trimestre con algún reporte agregado no finito (jar-collapse-nan.py, conjunto AGG), menos un desfasaje de 0 trimestres.
- Descarte de las medias, en los dos lados: las réplicas con el evento (la corrida entera) y los colapsos sin el evento
  (desempleo > 0,8), que se informan aparte.
- Pruebas: Welch por escenario y estadístico (81: 9 escenarios × 9); Fisher exacta bilateral por escenario sobre la
  frecuencia del evento (10); en γ1 = 0, Welch sobre el trimestre del evento (las réplicas sin evento entran solo en
  Fisher). Holm al 1% sobre las 92.
- γ1 = 0 no tiene las 9 pruebas de medias (aclaración de Nico, 2026-11-29, antes de ver resultados de V5): las 50
  réplicas del .jar tienen el evento, así que no quedan réplicas para las medias de ese lado. Se sacan de la familia; no
  entran con p = 1.
- Tamaño: |media port − media .jar| < k desvíos del .jar en el escenario (k = 0,7), para las 81 y la de γ1 = 0. Fisher,
  solo Holm. Un estadístico pasa si Holm no rechaza y se cumple el tamaño.
- Resultado: 0 fallas, V5 cumplido; 1, se investiga; 2 o más, discrepancia.
- Una prueba de la familia que no se puede hacer (menos de 2 réplicas en algún lado, o un .jar sin dispersión) es un
  caso que el criterio no prevé: la herramienta la informa y no da resultado (se consulta con Nico).
- Réplicas del port que valen: DONE (con la regla del 2026-11-26, una réplica de γ1 = 0 cortada en el trimestre del
  evento termina con DONE), o con el evento anotado y un error posterior (semillas 1 y 2 de γ1 = 0, decisión de Nico,
  2026-11-27). Cualquier otra, o un escenario sin 50 réplicas por lado, se informa y el escenario no se evalúa.
"""
import importlib.util
import json
import math
import os
import re
import sys

import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
RUNS = os.path.join(HERE, "..", "p0", "runs")


def load(name, file):
    spec = importlib.util.spec_from_file_location(name, os.path.join(HERE, file))
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


ab = load("ab", "analyze_baseline.py")
v4 = load("v4", "v4_compare.py")
jcn = load("jcn", "jar-collapse-nan.py")
v5s = load("v5s", "v5_scenario.py")

COLS = v4.LEVELS
NEED = 50
EVENT_LAG_JAR = 0  # enmienda 3: desfasaje medido con el oráculo (0 trimestres, constante)
G1_ZERO = "g1-0"


# ---------- estadísticos por réplica (mismas cuentas que analyze_baseline.main) ----------

def per_run_stats(data):
    s = ab.run_series(data)
    out = {}
    for c in COLS:
        kind = "rates" if c in ("inflationC%", "inflationK%", "netIncomeGrowth") else "levels"
        t, cy = ab.hp(s[kind][c])
        sim_rounds = 400
        start = sim_rounds - 100
        end = sim_rounds if kind == "levels" else sim_rounds - 1
        w = slice(start - 1, min(end, len(t)))
        out[c] = float(t[w].mean())
        out[f"cycSD:{c}"] = float((cy[w] / t[w]).std(ddof=1))
    out.update(ab.cycle_moments(s))
    return out, s["unemp_raw"]


# ---------- clasificación de cada réplica ----------

def jar_replica(run):
    """{'ok', 'event', 'collapse', 'problem'}: evento = primer agregado no finito (AGG) − desfasaje."""
    r = {"ok": os.path.exists(os.path.join(run, "DONE")), "problem": None}
    if not r["ok"]:
        r["problem"] = "sin DONE"
        return r
    na = jcn.first_nonfinite(run, jcn.AGG)
    r["event"] = None if na is None else na[0] - EVENT_LAG_JAR
    r["collapse"] = jcn.first_unemp(run)
    return r


EVENT_RE = re.compile(r"^primer rescate con ratios no finitos en el tick (\d+)$", re.M)
ERROR_RE = re.compile(r"^ERROR en el tick (\d+): (.*)$", re.M)
ADAPT_RE = re.compile(r"^adaptaciones (\{.*\})$", re.M)


def port_replica(run):
    """Evento = bailoutNonFiniteRatios > 0 (trimestre, si run.log lo anota)."""
    r = {"problem": None}
    try:
        log = open(os.path.join(run, "run.log"), encoding="utf-8").read()
    except FileNotFoundError:
        r["problem"] = "sin run.log"
        return r
    done = os.path.exists(os.path.join(run, "DONE"))
    m = EVENT_RE.search(log)
    adapt = ADAPT_RE.findall(log)
    # Claves con la unidad entre paréntesis desde el 2026-12-02 (port-v4.test.ts, COUNTER_UNITS): se le saca.
    count = {k.split(" (")[0]: v for k, v in json.loads(adapt[-1]).items()}.get("bailoutNonFiniteRatios", 0) if adapt else 0
    if m:
        r["event"] = int(m.group(1))
    elif count > 0:
        r["event"] = "sin trimestre"  # réplica anterior a la enmienda 3
    else:
        r["event"] = None
    err = ERROR_RE.search(log)
    if done:
        r["ok"] = True
    elif err and m and m.start() < err.start():  # el evento quedó anotado antes del error (también en el mismo tick)
        r["ok"] = True
        r["after_event_error"] = f"tick {err.group(1)}: {err.group(2)[:160]}"
    else:
        r["ok"] = False
        r["problem"] = f"sin DONE: {err.group(0)[:200]}" if err else "sin DONE ni ERROR"
        return r
    r["collapse"] = jcn.first_unemp(run)
    return r


def classify(runs, side):
    """runs: {nombre: carpeta}. Devuelve {nombre: clasificación}; 'use' dice si entra en las medias. Sin estadísticos
    todavía (add_stats, después de comprobar que el escenario está completo)."""
    out = {}
    for name, d in runs.items():
        r = jar_replica(d) if side == "jar" else port_replica(d)
        r["dir"] = d
        r["use"] = "problema" if not r.get("ok") else (
            "evento" if r["event"] is not None else ("colapso sin evento" if r["collapse"] is not None else "medias"))
        out[name] = r
    return out


def add_stats(rs):
    for r in rs.values():
        if r["use"] == "medias":
            r["stats"], _ = per_run_stats(os.path.join(r["dir"], "data"))


# ---------- pruebas ----------

def fisher_two_sided(a, n1, b, n2):
    """Fisher exacta bilateral para la tabla [[a, n1−a], [b, n2−b]] (como fisher.test de R: suma de las tablas con
    probabilidad ≤ la observada, con tolerancia relativa 1e-7)."""
    k, n = a + b, n1 + n2
    lo, hi = max(0, k - n2), min(k, n1)
    den = math.comb(n, k)
    p = {x: math.comb(n1, x) * math.comb(n2, k - x) / den for x in range(lo, hi + 1)}
    obs = p[a]
    return min(1.0, sum(v for v in p.values() if v <= obs * (1 + 1e-7)))


def welch_size(port, jar):
    """(p, tamaño) o (None, None) si algún lado tiene menos de 2 réplicas o el .jar no tiene dispersión."""
    if len(port) < 2 or len(jar) < 2:
        return None, None
    mj, sj = v4.mean_sd(jar)
    mp, _ = v4.mean_sd(port)
    if sj == 0:
        return None, None
    return v4.welch(port, jar), abs(mp - mj) / sj


def scenario_tests(sc, jar, port, k):
    """Pruebas de un escenario: 9 Welch (salvo γ1 = 0), Fisher y, en γ1 = 0, el trimestre del evento."""
    tests = []
    pj = [r["stats"] for r in jar.values() if r["use"] == "medias"]
    pp = [r["stats"] for r in port.values() if r["use"] == "medias"]
    # Aclaración del criterio (Nico, 2026-11-29, antes de ver resultados de V5): γ1 = 0 no tiene pruebas de medias.
    for c in (COLS if sc != G1_ZERO else ()):
        p, eff = welch_size([x[c] for x in pp], [x[c] for x in pj])
        tests.append({"scenario": sc, "name": f"media {c}", "p": p, "size": eff, "k": k,
                      "n": (len(pp), len(pj))})
    ej = sum(1 for r in jar.values() if r.get("event") is not None)
    ep = sum(1 for r in port.values() if r.get("event") is not None)
    tests.append({"scenario": sc, "name": "Fisher evento", "p": fisher_two_sided(ep, len(port), ej, len(jar)),
                  "size": None, "k": None, "n": (len(port), len(jar)), "counts": (ep, ej)})
    if sc == G1_ZERO:
        tj = [r["event"] for r in jar.values() if isinstance(r.get("event"), int)]
        tp = [r["event"] for r in port.values() if isinstance(r.get("event"), int)]
        p, eff = welch_size(tp, tj)
        tests.append({"scenario": sc, "name": "trimestre del evento", "p": p, "size": eff, "k": k,
                      "n": (len(tp), len(tj))})
    return tests


def evaluate(tests, alpha, family_size=None):
    """Holm sobre la familia (todas las pruebas con p; ver run_v5_like). Marca cada prueba: ok o FALLA."""
    if family_size is not None and family_size != len(tests):
        raise SystemExit(f"la familia tiene {len(tests)} pruebas y el criterio dice {family_size}")
    if any(t["p"] is None for t in tests):
        raise SystemExit("hay pruebas sin p en la familia")
    rej = v4.holm([t["p"] for t in tests], alpha)
    fails = []
    for t, r in zip(tests, rej):
        size_ok = t["size"] is None or t["size"] < t["k"]
        t["verdict"] = "ok" if (not r and size_ok) else ("FALLA (Holm)" if r else "FALLA (tamaño)")
        if t["verdict"] != "ok":
            fails.append(t)
    return fails


def print_tests(tests):
    for t in tests:
        p = "      -  " if t["p"] is None else f"{t['p']:9.3g}"
        size = "    - " if t["size"] is None else f"{t['size']:5.2f} "
        extra = f"  (port {t['counts'][0]}/{t['n'][0]}, .jar {t['counts'][1]}/{t['n'][1]})" if "counts" in t else \
            f"  (n port {t['n'][0]}, .jar {t['n'][1]})"
        print(f"  {t['scenario']:7s} {t['name']:24s} p = {p}  tamaño = {size} {t['verdict']}{extra}")


def summary_lines(sc, jar, port):
    out = []
    for side, rs in (("port", port), (".jar", jar)):
        uses = {}
        for name, r in rs.items():
            uses.setdefault(r["use"], []).append(name)
        parts = [f"{u} {len(v)}" for u, v in sorted(uses.items())]
        out.append(f"  {sc:7s} {side:5s}: {len(rs)} réplicas; " + ", ".join(parts))
        for u in ("colapso sin evento", "problema"):
            if u in uses:
                out.append(f"          {u}: " + ", ".join(
                    f"{n}" + (f" ({rs[n]['problem']})" if rs[n].get("problem") else "") for n in uses[u]))
        aee = [n for n, r in rs.items() if r.get("after_event_error")]
        if aee:
            out.append("          con error después del evento (valen): " + ", ".join(aee))
        nt = [n for n, r in rs.items() if r.get("event") == "sin trimestre"]
        if nt:
            out.append("          evento sin trimestre anotado (anteriores a la enmienda 3): " + ", ".join(nt))
    return out


# ---------- conjuntos de réplicas ----------

def seeds_dir(root, n=NEED):
    return {f"run-{i:02d}": os.path.join(root, f"run-{i:02d}") for i in range(1, n + 1)}


def all_runs(root):
    return {d: os.path.join(root, d) for d in sorted(os.listdir(root)) if re.fullmatch(r"run-\d+", d)}


def mode_v4(alpha, k, out):
    k = 0.5 if k is None else k
    jar = classify(all_runs(os.path.join(RUNS, "baseline")), "jar")
    port = classify(all_runs(os.path.join(RUNS, "port-v4-100")), "port")
    add_stats(jar)
    add_stats(port)
    # V4: se descartan solo los colapsos (desempleo > 0,8); el evento numérico no existía en el criterio de V4.
    ref, prt = {}, {}
    for rs, dst, side in ((jar, ref, "jar"), (port, prt, "port")):
        for name, r in rs.items():
            if not r.get("ok"):
                raise SystemExit(f"{side} {name}: {r['problem']}")
            if r["collapse"] is not None:
                continue
            dst[name] = r["stats"] if "stats" in r else per_run_stats(
                os.path.join(RUNS, "baseline" if side == "jar" else "port-v4-100", name, "data"))[0]
    fails = v4.compare(ref, prt, alpha, k)
    if out:
        json.dump({"mode": "v4", "fails": fails}, open(out, "w"), indent=1)


def run_v5_like(scenarios, alpha, k, out, family_size):
    k = 0.7 if k is None else k
    tests, report, incomplete = [], [], []
    detail = {}
    for sc, jroot, proot, need in scenarios:
        jr = seeds_dir(jroot, need) if need else all_runs(jroot)
        pr = seeds_dir(proot, need) if need else all_runs(proot)
        jar, port = classify(jr, "jar"), classify(pr, "port")
        detail[sc] = {"jar": jar, "port": port}
        report += summary_lines(sc, jar, port)
        bad = [f"{side} {n}: {r['problem']}" for side, rs in (("port", port), (".jar", jar)) for n, r in rs.items()
               if r["use"] == "problema"]
        if bad:
            incomplete.append((sc, bad))
            continue
        add_stats(jar)
        add_stats(port)
        tests += scenario_tests(sc, jar, port, k)
    print("Réplicas por escenario y uso:")
    print("\n".join(report))
    if incomplete:
        print("\nESCENARIOS SIN EVALUAR (faltan réplicas válidas; el criterio pide las 50 por lado):")
        for sc, bad in incomplete:
            print(f"  {sc}: " + "; ".join(bad[:10]) + (" …" if len(bad) > 10 else ""))
        print("No se calcula el resultado: la familia de Holm no está completa.")
        return
    if G1_ZERO in detail:
        print(f"\n{G1_ZERO}: sin las 9 pruebas de medias (aclaración del criterio, Nico, 2026-11-29).")
    impossible = [t for t in tests if t["p"] is None]
    if impossible:
        print("\nPRUEBAS QUE NO SE PUEDEN HACER (menos de 2 réplicas en las medias de algún lado, o .jar sin dispersión):")
        for t in impossible:
            print(f"  {t['scenario']:7s} {t['name']:24s} (n port {t['n'][0]}, .jar {t['n'][1]})")
        print("No se calcula el resultado: el criterio no prevé este caso; se consulta con Nico.")
        return
    fails = evaluate(tests, alpha, family_size)
    print(f"\nPruebas en la familia de Holm: {len(tests)}; alpha = {alpha}; tamaño máximo = {k} desvíos del .jar")
    print_tests(tests)
    verdict = "cumplido" if not fails else ("una falla: investigar" if len(fails) == 1 else "discrepancia")
    print(f"fallas: {len(fails)} -> {verdict}")
    if out:
        for sc in detail:
            for side in detail[sc]:
                for r in detail[sc][side].values():
                    r.pop("stats", None)
        json.dump({"tests": tests, "replicas": detail}, open(out, "w"), indent=1, default=str)


def main():
    args = sys.argv[1:]
    alpha = float(args[args.index("--alpha") + 1]) if "--alpha" in args else 0.01
    k = float(args[args.index("--k") + 1]) if "--k" in args else None
    out = args[args.index("--out") + 1] if "--out" in args else None
    if "--v4" in args:
        mode_v4(alpha, k, out)
    elif "--base" in args:
        run_v5_like([("base", os.path.join(RUNS, "baseline"), os.path.join(RUNS, "port-v4-100"), None)],
                    alpha, k, out, None)
    elif "--v5" in args:
        names = list(v5s.SCENARIOS)  # los 10 del criterio (sin LEGACY), en el orden de --list
        run_v5_like([(sc, os.path.join(RUNS, "v5-jar", sc), os.path.join(RUNS, "v5-port", sc), NEED) for sc in names],
                    alpha, k, out, 92)
    else:
        print(__doc__)
        sys.exit(2)


if __name__ == "__main__":
    main()
