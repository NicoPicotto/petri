"""¿Réplicas del .jar con la misma semilla o no independientes? (pedido de Nico, 2026-11-30; observación 1 de V5). Solo lectura.

Cómo siembra el .jar: `Model/modelFile.xml` define `prng` como `cern.jet.random.engine.MersenneTwister64` con un
`java.util.Date` nuevo; en Colt 1.2.0 (`paper-launcher/sensitivity_lib/colt-1.2.0.jar`, javap) el constructor hace
`this((int) date.getTime())`: la semilla son los 32 bits bajos de la hora en milisegundos al crear el bean. No se
escribe en ningún lado. Además, `Collections.shuffle` y `Math.random` del .jar no usan ese prng (caiani-referencia.md).

Hora de arranque de cada réplica: el instante de creación (st_birthtime, con fracción de segundo) de su `run.log`, que el
lanzador crea al lanzar la JVM (run-baseline.sh y run-v5-jar.sh: `java ... > run.log`). La semilla se toma unos
segundos después (al cargar los beans), así que es una aproximación.

Series: unemployment y realGDP de analyze_baseline.run_series, trimestres 1–200 (todas finitas antes del primer evento
numérico más temprano; se informa cuántas réplicas quedan afuera por no finitas). Para cada par de réplicas: correlación
de Pearson de las diferencias primeras (lo que comparten dos corridas con los mismos sorteos) y de los niveles, y la
distancia máxima de los niveles en los trimestres 1–20. Pares del mismo minuto de arranque contra pares de otros minutos.

Conjuntos: V4 (p0/runs/baseline, 100) y V5 (p0/runs/v5-jar, 10 escenarios × 50), juntos (600 réplicas).
Uso: python3 -I jar-seed-check.py [--out <carpeta>]
"""
import importlib.util
import itertools
import os
import sys

import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
RUNS = os.path.join(HERE, "..", "p0", "runs")
T = 200


def load(name, file):
    spec = importlib.util.spec_from_file_location(name, os.path.join(HERE, file))
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


ab = load("ab", "analyze_baseline.py")
v5s = load("v5s", "v5_scenario.py")


def runs():
    out = []
    for i in range(1, 101):
        out.append(("V4", "base", i, os.path.join(RUNS, "baseline", f"run-{i:02d}")))
    for sc in v5s.SCENARIOS:
        for i in range(1, 51):
            out.append(("V5", sc, i, os.path.join(RUNS, "v5-jar", sc, f"run-{i:02d}")))
    return out


def main():
    import datetime
    rs = runs()
    starts, U, G, keep, dropped = [], [], [], [], []
    for k, (grp, sc, i, d) in enumerate(rs):
        st = os.stat(os.path.join(d, "run.log")).st_birthtime
        starts.append(st)
        s = ab.run_series(os.path.join(d, "data"))
        u = np.asarray(s["unemp_raw"], dtype=float)[:T]
        g = np.asarray(s["levels"]["realGDP"], dtype=float)[:T]
        if len(u) < T or len(g) < T or not (np.isfinite(u).all() and np.isfinite(g).all()):
            dropped.append(f"{grp} {sc} run-{i:02d}")
            continue
        keep.append(k)
        U.append(u)
        G.append(g)
    starts = np.array(starts)
    U, G = np.array(U), np.array(G)
    lines = []
    p = lines.append
    p(f"réplicas: {len(rs)} (V4 100, V5 500); con series finitas en 1–{T}: {len(keep)}; afuera: "
      f"{len(dropped)}" + (f" ({', '.join(dropped[:10])}{' …' if len(dropped) > 10 else ''})" if dropped else ""))

    # Horas de arranque: grupos del mismo segundo y del mismo minuto; menor separación entre dos arranques.
    order = np.argsort(starts)
    gaps = np.diff(starts[order])
    p(f"menor separación entre dos arranques: {gaps.min():.3f} s; separaciones < 1 s: {(gaps < 1).sum()}; "
      f"< 0,1 s: {(gaps < 0.1).sum()}; < 0,01 s: {(gaps < 0.01).sum()}")
    lab = lambda k: f"{rs[k][0]} {rs[k][1]} run-{rs[k][2]:02d}"
    close = [(starts[order[j + 1]] - starts[order[j]], order[j], order[j + 1]) for j in range(len(gaps))]
    close.sort()
    p("los 10 pares de arranques más cercanos (s, réplicas, hora):")
    for dt, a, b in close[:10]:
        p(f"  {dt:7.3f}  {lab(a)} / {lab(b)}  {datetime.datetime.fromtimestamp(starts[a]):%Y-%m-%d %H:%M:%S.%f}")
    span = (starts.max() - starts.min()) / 86400
    p(f"todos los arranques caen en {span:.1f} días (< 49,7: los 32 bits bajos de los milisegundos no se repiten "
      f"salvo en el mismo milisegundo)")
    for grp in ("V4", "V5"):
        idx = [k for k in range(len(rs)) if rs[k][0] == grp]
        sec = {}
        for k in idx:
            sec.setdefault(int(starts[k]), []).append(k)
        mins = {}
        for k in idx:
            mins.setdefault(int(starts[k] // 60), []).append(k)
        p(f"{grp}: {len(idx)} réplicas; segundos con 2 o más arranques: {sum(len(v) > 1 for v in sec.values())} "
          f"(máximo {max(len(v) for v in sec.values())} en un segundo); minutos con 2 o más: "
          f"{sum(len(v) > 1 for v in mins.values())}")

    # Correlaciones entre pares.
    pos = {k: j for j, k in enumerate(keep)}
    dU, dG = np.diff(U, axis=1), np.diff(G, axis=1)
    c_du, c_dg = np.corrcoef(dU), np.corrcoef(dG)
    c_u, c_g = np.corrcoef(U), np.corrcoef(G)
    early = np.abs(U[:, None, :20] - U[None, :, :20]).max(axis=2)
    same, other = [], []
    for a, b in itertools.combinations(keep, 2):
        ja, jb = pos[a], pos[b]
        rec = (c_du[ja, jb], c_dg[ja, jb], c_u[ja, jb], c_g[ja, jb], early[ja, jb], a, b)
        (same if int(starts[a] // 60) == int(starts[b] // 60) else other).append(rec)

    def summary(name, xs):
        if not xs:
            p(f"{name}: 0 pares")
            return
        arr = np.array([x[:5] for x in xs])
        p(f"{name}: {len(xs)} pares")
        for j, what in enumerate(("corr. de Δunemployment", "corr. de ΔrealGDP", "corr. de unemployment (nivel)",
                                  "corr. de realGDP (nivel)")):
            v = arr[:, j]
            p(f"  {what:30s} media {v.mean():+.3f}  p99 {np.percentile(v, 99):+.3f}  máximo {v.max():+.3f}")
        p(f"  distancia máxima de unemployment en 1–20: mínimo {arr[:, 4].min():.5f}, mediana {np.median(arr[:, 4]):.5f}")

    summary("pares lanzados en el mismo minuto", same)
    summary("pares lanzados en minutos distintos", other)
    allp = same + other
    p("pares lanzados con menos de 0,01 s de diferencia (corr. ΔU, ΔG, U, G; distancia 1–20):")
    near = [r for r in allp if abs(starts[r[5]] - starts[r[6]]) < 0.01]
    for r in sorted(near, key=lambda x: -x[0]):
        p(f"  {r[0]:+.3f} {r[1]:+.3f} {r[2]:+.3f} {r[3]:+.3f} {r[4]:.5f}  {lab(r[5])} / {lab(r[6])}  "
          f"{abs(starts[r[5]] - starts[r[6]]) * 1000:.3f} ms")
    if near:
        arr = np.array([r[:2] for r in near])
        p(f"  {len(near)} pares; corr. ΔU media {arr[:, 0].mean():+.3f}, máximo {arr[:, 0].max():+.3f}")
    p("los 10 pares con mayor correlación de Δunemployment (corr. ΔU, ΔG, U, G; distancia 1–20; arranques separados):")
    for r in sorted(allp, key=lambda x: -x[0])[:10]:
        p(f"  {r[0]:+.3f} {r[1]:+.3f} {r[2]:+.3f} {r[3]:+.3f} {r[4]:.5f}  {lab(r[5])} / {lab(r[6])}  "
          f"{abs(starts[r[5]] - starts[r[6]]):.1f} s")
    p("los 5 pares con menor distancia de unemployment en 1–20:")
    for r in sorted(allp, key=lambda x: x[4])[:5]:
        p(f"  {r[4]:.5f}  corr. ΔU {r[0]:+.3f}  {lab(r[5])} / {lab(r[6])}  {abs(starts[r[5]] - starts[r[6]]):.1f} s")
    text = "\n".join(lines)
    print(text)
    if "--out" in sys.argv:
        out = sys.argv[sys.argv.index("--out") + 1]
        os.makedirs(out, exist_ok=True)
        with open(os.path.join(out, "jar-seed-check.txt"), "w", encoding="utf-8") as f:
            f.write(text + "\n")
        with open(os.path.join(out, "jar-starts.tsv"), "w", encoding="utf-8") as f:
            for k in order:
                f.write(f"{rs[k][0]}\t{rs[k][1]}\t{rs[k][2]}\t{datetime.datetime.fromtimestamp(starts[k]):%Y-%m-%d %H:%M:%S.%f}\n")


if __name__ == "__main__":
    main()
