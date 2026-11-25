"""V5, lado del port (orden de Nico, 2026-11-21; criterio en plan-port-caiani.md, sec. 4).

50 réplicas de 400 trimestres por escenario en los escenarios del criterio menos γ1 = 0 (que espera el informe de la
vigilancia del oráculo), de a P en paralelo. Cada réplica es `port-v4.test.ts` con V5_SCENARIO y SEED, en
reference/p0/runs/v5-port/<escenario>/run-XX/ (DONE si terminó sin error).

Reglas fijadas antes de correr (plan, sec. 4, "Cortes del port"):
- semillas 1..50 en cada escenario; una réplica que corta por **la rama del base que no se porta** (depósito de hogar
  negativo al cerrar el evento 20 o 21: `ERROR en el tick …` con "queda negativo" y "al cerrar el evento") se reemplaza
  con la semilla siguiente del escenario (51, 52, …);
- con **más de 3** reemplazos en un escenario, o con **cualquier otro error** (otro mensaje, o sin DONE ni ERROR), ese
  escenario se para: no se lanzan más réplicas suyas (las que están corriendo terminan) y se sigue con el siguiente.
Una réplica de reemplazo se lanza solo si las terminadas con DONE más las que corren no llegan a 50.

Ventana: reference/p0/runs/v5-jar/window.conf (la misma que el `.jar`; UNTIL=AAAA-MM-DD HH:MM o START/END=HHMM) y
reference/p0/runs/v5-jar/PAUSE: fuera de la ventana no se lanzan réplicas, se espera a que terminen las que corren y se
sale. Se puede volver a lanzar: retoma desde lo que hay en disco (una carpeta sin DONE ni ERROR, cortada a mitad por una
pausa, se rehace desde cero).

Solo informa el estado de las corridas (DONE, cortes, escenarios parados): no mira resultados (Nico, 2026-11-21).
Registro: reference/p0/runs/v5-port/tandas.log y estado.txt.

Uso: python3 -I run-v5-port.py P   (desde reference/tools; normalmente lo lanza run-v5-night.sh)
Solo para probar el lanzador en chico: V5_PORT_OUT (carpeta), V5_PORT_TICKS, V5_PORT_NEED y V5_PORT_SCENARIOS
("rc1 sc05"); sin ellas, los valores del criterio.
"""
import datetime
import os
import re
import shutil
import subprocess
import sys
import time

HERE = os.path.dirname(os.path.abspath(__file__))
REF = os.path.dirname(HERE)
ENGINE = os.path.join(REF, "..", "packages", "engine")
OUT = os.environ.get("V5_PORT_OUT") or os.path.join(REF, "p0", "runs", "v5-port")
JAR_OUT = os.path.join(REF, "p0", "runs", "v5-jar")
LOG = os.path.join(OUT, "tandas.log")
NEED = int(os.environ.get("V5_PORT_NEED", "50"))
TICKS = os.environ.get("V5_PORT_TICKS", "400")
MAX_REPLACEMENTS = 3
EXCLUDED = {"g1-0"}  # espera el informe de la vigilancia (Nico, 2026-11-21)
BRANCH = re.compile(r"^ERROR en el tick \d+: .*queda negativo.*al cerrar el evento", re.M)


def log(msg):
    with open(LOG, "a", encoding="utf-8") as f:
        f.write(f"{datetime.datetime.now():%Y-%m-%d %H:%M:%S} {msg}\n")


def allowed():
    if os.path.exists(os.path.join(JAR_OUT, "PAUSE")):
        return False
    conf = {}
    try:
        with open(os.path.join(JAR_OUT, "window.conf"), encoding="utf-8") as f:
            for line in f:
                if "=" in line:
                    k, v = line.strip().split("=", 1)
                    conf[k] = v
    except FileNotFoundError:
        return False
    now = datetime.datetime.now()
    if "UNTIL" in conf:
        return now < datetime.datetime.strptime(conf["UNTIL"], "%Y-%m-%d %H:%M")
    if "START" in conf and "END" in conf:
        n, s, e = int(now.strftime("%H%M")), int(conf["START"]), int(conf["END"])
        return s <= n < e if s <= e else (n >= s or n < e)
    return False


def run_dir(sc, seed):
    return os.path.join(OUT, sc, f"run-{seed:02d}")


def classify(sc, seed):
    """'done', 'branch', 'error: …' o None (sin empezar o cortada a mitad sin error: se rehace)."""
    d = run_dir(sc, seed)
    if os.path.exists(os.path.join(d, "DONE")):
        return "done"
    try:
        text = open(os.path.join(d, "run.log"), encoding="utf-8").read()
    except FileNotFoundError:
        return None
    if BRANCH.search(text):
        return "branch"
    m = re.search(r"^ERROR en el tick .*$", text, re.M)
    if m:
        return "error: " + m.group(0)[:200]
    return None


def scenarios():
    out = subprocess.run(["python3", "-I", os.path.join(HERE, "v5_scenario.py"), "--list"], capture_output=True,
                         text=True, check=True).stdout.split()
    only = os.environ.get("V5_PORT_SCENARIOS", "").split()
    return [s for s in out if s not in EXCLUDED and (not only or s in only)]


def main():
    p = int(sys.argv[1]) if len(sys.argv) > 1 else 6
    os.makedirs(OUT, exist_ok=True)
    scs = scenarios()
    # Estado desde el disco (retoma).
    st = {}
    for sc in scs:
        d = os.path.join(OUT, sc)
        seeds = sorted(int(n[4:]) for n in os.listdir(d) if re.fullmatch(r"run-\d+", n)) if os.path.isdir(d) else []
        done, branch, stop = [], [], None
        for seed in seeds:
            c = classify(sc, seed)
            if c == "done":
                done.append(seed)
            elif c == "branch":
                branch.append(seed)
            elif c is not None:
                stop = f"semilla {seed}: {c}"
        st[sc] = {"done": done, "branch": branch, "stop": stop, "pending": [s for s in seeds if classify(sc, s) is None]}
        if len(branch) > MAX_REPLACEMENTS and not stop:
            st[sc]["stop"] = f"{len(branch)} reemplazos (más de {MAX_REPLACEMENTS})"
        st[sc]["next"] = max(seeds + [0]) + 1
    log(f"inicio: {len(scs)} escenarios ({', '.join(scs)}), {NEED} por escenario, {p} en paralelo; "
        + "; ".join(f"{sc} {len(st[sc]['done'])} DONE" for sc in scs if st[sc]["done"]))
    running = {}  # Popen -> (sc, seed)

    def launch(sc, seed):
        d = run_dir(sc, seed)
        shutil.rmtree(d, ignore_errors=True)
        os.makedirs(os.path.join(OUT, sc), exist_ok=True)
        env = dict(os.environ, SEED=str(seed), TICKS=TICKS, OUT=os.path.join(OUT, sc), V5_SCENARIO=sc)
        out = open(os.path.join(OUT, sc, f"vitest-{seed}.log"), "w", encoding="utf-8")
        pr = subprocess.Popen(["npx", "vitest", "run", "-c", "../../reference/tools/vitest.tools.config.ts", "port-v4"],
                              cwd=ENGINE, env=env, stdout=out, stderr=subprocess.STDOUT)
        running[pr] = (sc, seed, time.time())

    def next_job():
        for sc in scs:
            s = st[sc]
            if s["stop"]:
                continue
            live = sum(1 for (x, _, _) in running.values() if x == sc)
            if len(s["done"]) + live >= NEED:
                continue
            if s["pending"]:
                return sc, s["pending"].pop(0)
            seed = s["next"]
            s["next"] += 1
            return sc, seed
        return None

    while True:
        for pr in list(running):
            if pr.poll() is None:
                continue
            sc, seed, t0 = running.pop(pr)
            c = classify(sc, seed)
            secs = int(time.time() - t0)
            s = st[sc]
            if c == "done":
                s["done"].append(seed)
                log(f"{sc} semilla {seed}: DONE, {secs} s (código {pr.returncode})")
            elif c == "branch":
                s["branch"].append(seed)
                log(f"{sc} semilla {seed}: corta por la rama del base que no se porta ({secs} s); reemplazos {len(s['branch'])}")
                if len(s["branch"]) > MAX_REPLACEMENTS and not s["stop"]:
                    s["stop"] = f"{len(s['branch'])} reemplazos (más de {MAX_REPLACEMENTS})"
                    log(f"{sc}: ESCENARIO PARADO: {s['stop']}")
            else:
                why = c or f"sin DONE ni ERROR (código {pr.returncode})"
                if not s["stop"]:
                    s["stop"] = f"semilla {seed}: {why}"
                    log(f"{sc}: ESCENARIO PARADO: {s['stop']}")
                else:
                    log(f"{sc} semilla {seed}: {why}")
        ok = allowed()
        while ok and len(running) < p:
            job = next_job()
            if job is None:
                break
            launch(*job)
        if not running:
            break
        time.sleep(15)
    reason = "terminado" if allowed() else "fuera de la ventana o PAUSE"
    lines = []
    for sc in scs:
        s = st[sc]
        lines.append(f"{sc}: {len(s['done'])} DONE de {NEED}; cortes por la rama {len(s['branch'])} "
                     f"({', '.join(map(str, s['branch'])) or '-'}); {'PARADO: ' + s['stop'] if s['stop'] else 'sigue'}")
    with open(os.path.join(OUT, "estado.txt"), "w", encoding="utf-8") as f:
        f.write(f"{datetime.datetime.now():%Y-%m-%d %H:%M} ({reason})\n" + "\n".join(lines) + "\n")
    log(f"fin ({reason}): " + " | ".join(lines))


if __name__ == "__main__":
    main()
