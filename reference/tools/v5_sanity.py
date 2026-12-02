"""Controles de cordura del análisis de V5 (pedido de Nico, 2026-11-30), después de correr v5_compare.py --v5.

Solo lectura; no cambia el criterio ni su resultado. Usa las mismas funciones que v5_compare.py (importado).

  --paths ESC[,ESC]  (1a) una réplica de cada lado (run-01) por escenario: sus 9 promedios, el parámetro del escenario
                     (run.log del port; línea del Model/modelFile.xml del .jar) y la ruta de cada archivo leído.
  --self ESC[,ESC]   (1b) el camino de V5 con el .jar contra sí mismo: réplicas 1–25 ("port") contra 26–50 (".jar", la
                     referencia del tamaño), con el mismo descarte (eventos y colapsos). Tamaño máximo y p mínimo.
  --corr STAT[,STAT] (1c) correlación entre escenarios de las medias por réplica (pares por número de réplica: en el port
                     la misma semilla; en el .jar, réplicas independientes), en los 36 pares de los 9 escenarios con
                     medias. Solo réplicas que entran en las medias en los dos escenarios del par.
  --bkr              (2) frecuencia por réplica del depósito de hogar negativo en ςc = 8, ςk = 40 y γ2 = 0: port (V5,
                     semillas 1–50, motor nuevo) contra la vigilancia de JMAB (oracle/v5-bkr, 40 corridas por escenario;
                     v5-bkr-count.py), con Fisher.

Uso: python3 -I v5_sanity.py --paths rc1,sc05 | --self rc1,rk40,sc05 | --corr realGDP,unemp,inflationC% | --bkr
"""
import importlib.util
import itertools
import json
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


vc = load("vc", "v5_compare.py")
ab, v4, v5s = vc.ab, vc.v4, vc.v5s
JAR = os.path.join(RUNS, "v5-jar")
PORT = os.path.join(RUNS, "v5-port")
MEAN_SCENARIOS = [sc for sc in v5s.SCENARIOS if sc != vc.G1_ZERO]


def rel(p):
    return os.path.relpath(os.path.realpath(p), os.path.realpath(os.path.join(HERE, "..")))


def paths(scenarios):
    read = []
    orig = ab.read_csv

    def spy(path, *a, **k):
        read.append(path)
        return orig(path, *a, **k)

    ab.read_csv = spy
    for sc in scenarios:
        print(f"== {sc}: cambio del escenario {v5s.SCENARIOS[sc]}")
        for side, root in (("port", PORT), (".jar", JAR)):
            run = os.path.join(root, sc, "run-01")
            if side == "port":
                log = open(os.path.join(run, "run.log"), encoding="utf-8").read()
                head = [l for l in log.splitlines() if l.startswith(("semilla", "hash del motor", "escenario V5"))]
                print(f"  {side} {rel(run)}: " + " | ".join(head))
            else:
                xml = open(os.path.join(run, "Model", "modelFile.xml"), encoding="utf-8").read().splitlines()
                for p, _ in v5s.SCENARIOS[sc]:
                    line = v5s.PARAMS[p][0]
                    print(f"  {side} {rel(run)}: Model/modelFile.xml línea {line}: {xml[line - 1].strip()}")
            read.clear()
            stats, _ = vc.per_run_stats(os.path.join(run, "data"))
            print("    promedios: " + ", ".join(f"{c} {stats[c]:.6g}" for c in vc.COLS))
            print("    archivos leídos por per_run_stats:")
            for p in dict.fromkeys(read):
                print(f"      {rel(p)}")
    ab.read_csv = orig
    check_all()


def check_all():
    """Las 50 réplicas por lado de los 10 escenarios: escenario del run.log del port (igual a v5_scenario.py --port),
    línea del modelFile.xml del .jar (igual al valor del escenario; las demás líneas de PARAMS, en el valor del base) y
    motor de cada réplica del port."""
    print("== todas las réplicas (10 escenarios × 50 por lado)")
    bad, motors = [], {}
    for sc in v5s.SCENARIOS:
        want_port = json.dumps({v5s.PARAMS[p][3]: float(v) if "." in v else int(v) for p, v in v5s.SCENARIOS[sc]},
                               separators=(",", ":"))
        want_xml = {v5s.PARAMS[p][0]: v for p, v in v5s.SCENARIOS[sc]}
        for i in range(1, 51):
            log = open(os.path.join(PORT, sc, f"run-{i:02d}", "run.log"), encoding="utf-8").read()
            m = re.search(r"^escenario V5 (\S+): (.*)$", log, re.M)
            if not m or m.group(1) != sc or json.loads(m.group(2)) != json.loads(want_port):
                bad.append(f"port {sc} run-{i:02d}: {m.group(0) if m else 'sin escenario'}")
            mo = MOTOR_RE.search(log).group(1)
            motors[mo] = motors.get(mo, 0) + 1
            xml = open(os.path.join(JAR, sc, f"run-{i:02d}", "Model", "modelFile.xml"), encoding="utf-8").read().splitlines()
            for p, (line, prop, base, _, _) in v5s.PARAMS.items():
                want = want_xml.get(line, base)
                got = re.search(r'value="([^"]*)"', xml[line - 1])
                if f'name="{prop}"' not in xml[line - 1] or not got or got.group(1) != want:
                    bad.append(f".jar {sc} run-{i:02d}: línea {line}: {xml[line - 1].strip()} (esperado {want})")
    print(f"  diferencias con el escenario: {len(bad)}" + "".join(f"\n    {b}" for b in bad[:20]))
    print(f"  motor de las 500 réplicas del port: {motors}")


def self_check(scenarios, k=0.7):
    for sc in scenarios:
        jar = vc.classify(vc.seeds_dir(os.path.join(JAR, sc)), "jar")
        bad = [n for n, r in jar.items() if r["use"] == "problema"]
        if bad:
            print(f"{sc}: réplicas con problema {bad}; no se calcula")
            continue
        vc.add_stats(jar)
        a = [r["stats"] for n, r in jar.items() if r["use"] == "medias" and int(n[4:]) <= 25]
        b = [r["stats"] for n, r in jar.items() if r["use"] == "medias" and int(n[4:]) > 25]
        drop = [f"{n} ({r['use']})" for n, r in jar.items() if r["use"] != "medias"]
        rows = []
        for c in vc.COLS:
            p, eff = vc.welch_size([x[c] for x in a], [x[c] for x in b])
            rows.append((c, p, eff))
        print(f"== {sc}: .jar 1–25 (n {len(a)}) contra 26–50 (n {len(b)}); descartadas: {', '.join(drop) or 'ninguna'}")
        for c, p, eff in rows:
            print(f"  {c:16s} p = {p:7.3g}  tamaño = {eff:5.2f}" + ("  (≥ 0,7)" if eff >= k else ""))
        print(f"  tamaño máximo {max(e for _, _, e in rows):.2f} ({max(rows, key=lambda r: r[2])[0]}); "
              f"p mínimo {min(p for _, p, _ in rows):.3g} ({min(rows, key=lambda r: r[1])[0]})")


def corr(stats_names):
    data = {}
    for side, root in (("port", PORT), (".jar", JAR)):
        for sc in MEAN_SCENARIOS:
            rs = vc.classify(vc.seeds_dir(os.path.join(root, sc)), "port" if side == "port" else "jar")
            vc.add_stats(rs)
            data[(side, sc)] = {int(n[4:]): r["stats"] for n, r in rs.items() if r["use"] == "medias"}
    pairs = list(itertools.combinations(MEAN_SCENARIOS, 2))
    show = [("rc1", "rc8"), ("rk5", "rk40"), ("g2-0", "g2-004"), ("sc05", "sc15"), ("rc1", "sc15")]
    for st in stats_names:
        print(f"== {st}: correlación de Pearson entre escenarios, por número de réplica")
        allr = {}
        for side in ("port", ".jar"):
            rs = []
            for x, y in pairs:
                common = sorted(set(data[(side, x)]) & set(data[(side, y)]))
                u = np.array([data[(side, x)][i][st] for i in common])
                v = np.array([data[(side, y)][i][st] for i in common])
                rs.append(((x, y), float(np.corrcoef(u, v)[0, 1]), len(common)))
            allr[side] = rs
        for x, y in show:
            vals = [f"{side} {r:+.2f} (n {n})" for side in ("port", ".jar") for (pp, r, n) in allr[side] if pp == (x, y)]
            print(f"  {x:6s} – {y:6s}: " + ";  ".join(vals))
        for side in ("port", ".jar"):
            r = np.array([r for _, r, _ in allr[side]])
            print(f"  {side:5s}, los 36 pares: media {r.mean():+.2f}, mediana {np.median(r):+.2f}, "
                  f"mínimo {r.min():+.2f}, máximo {r.max():+.2f}")


VIG_RE = re.compile(r"^vigilancias (\{.*\})$", re.M)
MOTOR_RE = re.compile(r"^hash del motor (\w+)$", re.M)


def bkr():
    """Port: por réplica, negativeHouseholdDeposits > 0 (algún depósito de hogar que pasa a < 0 dentro del lote de las
    quiebras, eventos 20 o 21) y negativeHouseholdDepositsAtClose > 0 (alguno negativo al cerrar el evento 20 o 21).
    Para las réplicas del grupo D (motor viejo con el mismo hash), se lee el run.log de control-neg/ (motor nuevo).
    JMAB: v5-bkr-count.py sobre oracle/v5-bkr/<esc>: evento 20 (todo caso queda negativo al cerrar el 20) y evento 21
    dentro del lote."""
    cnt = load("cnt", "v5-bkr-count.py")
    for sc in ("rc8", "rk40", "g2-0"):
        within = at_close = 0
        motors = {}
        for i in range(1, 51):
            d = os.path.join(PORT, sc, "control-neg", f"run-{i:02d}")
            if not os.path.exists(os.path.join(d, "DONE")):
                d = os.path.join(PORT, sc, f"run-{i:02d}")
            log = open(os.path.join(d, "run.log"), encoding="utf-8").read()
            motors[MOTOR_RE.search(log).group(1)] = motors.get(MOTOR_RE.search(log).group(1), 0) + 1
            # Claves con la unidad entre paréntesis desde el 2026-12-02 (port-v4.test.ts, COUNTER_UNITS): se le saca.
            w = {k.split(" (")[0]: x for k, x in json.loads(VIG_RE.findall(log)[-1]).items()}
            within += w.get("negativeHouseholdDeposits", 0) > 0
            at_close += w.get("negativeHouseholdDepositsAtClose", 0) > 0
        runs = sorted(d for d in os.listdir(os.path.join(RUNS, "oracle", "v5-bkr", sc)) if d.startswith("p3-bkr"))
        j20 = j21 = jany = 0
        for r in runs:
            ev20, ev21, _ = cnt.scan(os.path.join(RUNS, "oracle", "v5-bkr", sc, r, "bankruptcy.tsv"))[:3]
            j20 += ev20
            j21 += ev21
            jany += ev20 or ev21
        n, m = 50, len(runs)
        print(f"== {sc}: port {n} réplicas (motores {motors}); JMAB {m} corridas")
        print(f"  algún negativo dentro del lote (eventos 20 o 21): port {within}/{n}, JMAB {jany}/{m}; "
              f"Fisher p = {vc.fisher_two_sided(within, n, jany, m):.3g}")
        print(f"  negativo al cerrar el evento 20 o 21: port {at_close}/{n}; JMAB evento 20: {j20}/{m} "
              f"(Fisher p = {vc.fisher_two_sided(at_close, n, j20, m):.3g}); JMAB evento 21 dentro del lote: {j21}/{m}")


def main():
    a = sys.argv[1:]
    if len(a) == 2 and a[0] == "--paths":
        paths(a[1].split(","))
    elif len(a) == 2 and a[0] == "--self":
        self_check(a[1].split(","))
    elif len(a) == 2 and a[0] == "--corr":
        corr(a[1].split(","))
    elif a == ["--bkr"]:
        bkr()
    else:
        print(__doc__)
        sys.exit(2)


if __name__ == "__main__":
    main()
