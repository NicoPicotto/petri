"""Resumen del paso 3 de P6 (rendimiento, memoria y determinismo del port en Node, JavaScriptCore, Chrome y Safari).

Lee:
- Node: reference/p0/runs/p6/warm-replay-{A,B}/informe.txt (hashes del estado entero en 201, 202, 210 y 220; ms por
  trimestre de los 200 trimestres);
- jsc: reference/p0/runs/p6/jsc/jsc-{A,B}.txt;
- navegadores: reference/p0/runs/p6/bench/<etiqueta>-result.json (+ -marks.jsonl, y la memoria: -chrome-memory.json o
  -safari-rss.tsv), etiquetas chrome-parallel, chrome-solo, safari-parallel, safari-solo.
Memoria:
- Chrome: heap de JS de cada worker (`Runtime.getHeapUsage` usedSize, pico) y su pico durante los trimestres y durante los
  hashes (por las ventanas de tiempo que informa el worker); RSS de los renderer (pico y al empezar).
- Safari: no hay medida por worker desde JS; los workers son hilos del proceso WebContent. Se toma el proceso WebContent cuyo
  RSS más sube; en el modo `solo` (A sola y después B sola) el aumento sobre el RSS al empezar, dentro de la ventana de cada
  worker (marcas del servidor), es la memoria de ese worker; en `parallel`, la de los dos juntos.
Escribe reference/p0/runs/p6/bench/summary.txt. Sale con código 1 si algún hash no coincide con el de Node.
Uso: python3 -I reference/tools/p6-bench-summary.py [SUFIJO]
  SUFIJO (p. ej. -flowlog): etiquetas chrome-parallel-flowlog, … y salida summary-flowlog.txt (mediciones después del
  registro de flujos en columnas, 2026-12-03). Sin sufijo, las del paso 3.
"""
import json
import re
import statistics
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
P6 = ROOT / "reference/p0/runs/p6"
BENCH = P6 / "bench"
TICKS = ["201", "202", "210", "220"]
SUFFIX = sys.argv[1] if len(sys.argv) > 1 else ""
LABELS = [f"{l}{SUFFIX}" for l in ["chrome-parallel", "chrome-solo", "safari-parallel", "safari-solo"]]
MiB = 1024 * 1024

lines = []
say = lines.append
fail = []


def hashes_from(text):
    return dict(re.findall(r"en el tick (\d+): ([0-9a-f]{64})", text))


def ms_from(text, engine):
    m = re.search(rf"ms por trimestre \({engine}\): mediana (\d+), media (\d+), máximo (\d+)", text)
    return tuple(int(x) for x in m.groups()) if m else None


node = {}
for c in "AB":
    t = (P6 / f"warm-replay-{c}/informe.txt").read_text()
    node[c] = hashes_from(t)
    say(f"Node {c} (201–400): ms por trimestre mediana / media / máximo = {ms_from(t, 'Node')}")
for c in "AB":
    t = (P6 / f"jsc/jsc-{c}.txt").read_text()
    h = hashes_from(t)
    ok = all(h.get(k) == node[c][k] for k in TICKS)
    if not ok:
        fail.append(f"jsc {c}")
    say(f"jsc {c} (201–220): ms por trimestre mediana / media / máximo = {ms_from(t, 'jsc')}; hashes 201, 202, 210, 220 {'= Node' if ok else 'DISTINTOS de Node'}")
say("")


def peak_in(samples, windows):
    vals = [v for (ms, v) in samples if any(a <= ms <= b for a, b in windows)]
    return max(vals) if vals else None


def fmt_mib(x):
    return "—" if x is None else f"{x / MiB:.0f}"


for label in LABELS:
    rp = BENCH / f"{label}-result.json"
    if not rp.exists():
        say(f"{label}: sin resultados")
        fail.append(label)
        continue
    r = json.loads(rp.read_text())
    say(f"== {label} ({r['userAgent']}); {r['ticks']} trimestres desde el 200; duración total {r.get('wallMs', 0) / 1000:.1f} s")
    if r.get("error"):
        say(f"  ERROR: {r['error']}")
        fail.append(label)
        continue
    for x in r["results"]:
        c = x["capsule"]
        ok = all(x["hashes"].get(k) == node[c][k] for k in TICKS)
        if not ok:
            fail.append(f"{label} {c}")
        tm = x["tickMs"]
        say(f"  {c}: ms por trimestre mediana {statistics.median(tm):.0f}, media {statistics.mean(tm):.0f}, máximo {max(tm):.0f}; "
            f"hash (ms) mediana {statistics.median(x['hashMs'].values()):.0f}; hashes 201, 202, 210, 220 {'= Node' if ok else 'DISTINTOS de Node'}")
        say("     carga: " + ", ".join(f"{k} {v:.0f}" for k, v in x["timings"].items()))
        ev = x["eventIds"]
        med = [(statistics.median(t[i] for t in x["eventMs"]), ev[i]) for i in range(len(ev))]
        med.sort(reverse=True)
        say("     eventos más caros (mediana, ms): " + ", ".join(f"{e:g}: {m:.0f}" for m, e in med[:6]))
    if label.startswith("chrome"):
        mem = json.loads((BENCH / f"{label}-chrome-memory.json").read_text())
        by_cap = {x["capsule"]: x for x in r["results"]}
        for w in mem["workers"]:
            cap = "A" if "bench-A" in w["worker"] else "B" if "bench-B" in w["worker"] else None
            s = w["usedSize [ms desde 1970, bytes]"]
            during_ticks = peak_in(s, by_cap[cap]["tickWindows"]) if cap else None
            during_hash = peak_in(s, by_cap[cap]["hashWindows"]) if cap else None
            say(f"  memoria worker {w['worker']}: heap de JS usado, pico {fmt_mib(w['pico usedSize (bytes)'])} MiB "
                f"(durante los trimestres {fmt_mib(during_ticks)} MiB; durante los hashes {fmt_mib(during_hash)} MiB); "
                f"heap reservado, pico {fmt_mib(w['pico totalSize (bytes)'])} MiB")
        rss = mem["renderer RSS [ms desde 1970, KiB]"]
        say(f"  memoria renderer (RSS): al empezar {rss[0][1] / 1024:.0f} MiB, pico {max(v for _, v in rss) / 1024:.0f} MiB")
    else:
        rows = [l.split("\t") for l in (BENCH / f"{label}-safari-rss.tsv").read_text().splitlines()[1:]]
        per = {}
        for ms, pid, kib in rows:
            per.setdefault(pid, []).append((int(ms), int(kib)))
        pid, samples = max(per.items(), key=lambda kv: max(v for _, v in kv[1]) - kv[1][0][1])
        base = samples[0][1]
        say(f"  memoria WebContent (pid {pid}, RSS): al empezar {base / 1024:.0f} MiB, pico {max(v for _, v in samples) / 1024:.0f} MiB "
            f"(aumento {(max(v for _, v in samples) - base) / 1024:.0f} MiB)")
        marks = [json.loads(l) for l in (BENCH / f"{label}-marks.jsonl").read_text().splitlines()]
        at = {m["event"]: m["serverMs"] for m in marks}
        for c in "AB":
            if f"{c}-start" in at and f"{c}-end" in at:
                win = [(at[f"{c}-start"], at[f"{c}-end"])]
                p = peak_in([(ms, v * 1024) for ms, v in samples], win)
                x = next(x for x in r["results"] if x["capsule"] == c)
                pt = peak_in([(ms, v * 1024) for ms, v in samples], x["tickWindows"])
                ph = peak_in([(ms, v * 1024) for ms, v in samples], x["hashWindows"])
                say(f"  memoria en la ventana de {c}: pico {fmt_mib(p)} MiB, aumento sobre el comienzo {fmt_mib(None if p is None else p - base * 1024)} MiB "
                    f"(durante los trimestres {fmt_mib(pt)} MiB; durante los hashes {fmt_mib(ph)} MiB; RSS del proceso)")
    say("")

say("RESULTADO: " + ("todos los hashes coinciden con Node" if not fail else f"NO coinciden o faltan: {', '.join(fail)}"))
text = "\n".join(lines) + "\n"
(BENCH / f"summary{SUFFIX}.txt").write_text(text)
print(text, end="")
sys.exit(1 if fail else 0)
