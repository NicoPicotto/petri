"""V5, lado del port con el depósito de hogar negativo portado (Nico, 2026-11-26; reglas-caiani.md, sec. 19).

Corre la cola fija de reference/p0/runs/v5-port/cola-neg.txt (una réplica por línea: `GRUPO ESCENARIO SEMILLA`, en
orden), de a P en paralelo, cada una con `port-v4.test.ts` (400 trimestres).

Grupos (lista aprobada por Nico el 2026-11-26):
- C: control sin la rama con el motor actual. D: las réplicas completas que tuvieron un depósito de hogar negativo
  transitorio (vigilancia negativeHouseholdDeposits > 0). Las dos se corren **fuera de lugar**, en
  v5-port/<escenario>/control-neg/run-XX, y se compara el hash del estado final con el de la réplica vieja (run-XX):
  - igual: la vieja queda válida, en su lugar (la nueva queda en control-neg/ como registro);
  - distinto, en D: la nueva la reemplaza (pasa a run-XX) y la vieja va a motor-viejo/;
  - distinto, en C: se para todo (donde la rama no corre, el motor actual tiene que dar lo mismo); no se mueve nada.
- A, A2 (semillas cortadas por la rama vieja), B (semillas nuevas), G (γ1 = 0): en su lugar, run-XX; si había una
  réplica del motor viejo (OLD_ENGINE), la carpeta y su vitest-N.log pasan antes a motor-viejo/.
Nada se borra (solo una réplica del motor nuevo cortada a mitad por una pausa, que se rehace).

Reglas de la tanda (Nico, 2026-11-26): sin reemplazos; una réplica que corta (el control del evento 24, cualquier
error, o sin DONE) para su escenario (v5-port/<escenario>/PARADO-neg.txt, se respeta al retomar): no se lanzan más
réplicas suyas (las que corren terminan) y sigue el siguiente. Si una réplica nueva da otro hash del motor que el de
arranque (alguien tocó src/), se para todo.

Ventana: espera a DESDE; no lanza réplicas desde HASTA ni con v5-port/PAUSE; espera a las que corren y sale. Lo que no
entra queda para la noche siguiente (se relanza con el OK de Nico; retoma desde el disco). Antes de arrancar, si hay otra
corrida larga (java o vitest) espera a que termine, sin pasar de HASTA.

γ1 = 0 (corte del criterio, propuesta aprobada por Nico el 2026-11-29; plan-port-caiani.md, sec. 4): las réplicas
de STOP_SCENARIOS corren con STOP_AT_EVENT=1 (port-v4.test.ts): terminan con DONE en el trimestre del evento de la
enmienda 3, o a los 400 trimestres si no lo tienen. En esos escenarios, una réplica con ERROR cuyo run.log anota el
evento antes del error vale como hecha (las semillas 1 y 2, del 2026-11-26, o un error en los eventos 29–37 del
trimestre del evento) y no para el escenario; un error sin el evento antes lo para, como siempre.

Solo informa el estado de las corridas y los hashes (no mira resultados; Nico). Registro: v5-port/tandas-neg.log y
estado-neg.txt, con el tamaño de reference/ al empezar y al terminar.

Uso (desde la raíz del repo): python3 -I reference/tools/run-v5-port-neg.py P "AAAA-MM-DD HH:MM" "AAAA-MM-DD HH:MM"
Se copia a un temporal y corre desde la copia con caffeinate -is (docs/arquitectura.md).
Solo para probar en chico: V5_PORT_OUT (carpeta con su cola-neg.txt), V5_PORT_TICKS.
"""
import datetime
import hashlib
import os
import re
import shutil
import subprocess
import sys
import tempfile
import time

OLD_ENGINE = "38e6d99a28f22bba"  # motor de la tanda del 2026-11-22/23 (v5-port)
CHECK = ("C", "D")  # grupos que se corren fuera de lugar y se comparan por hash
STOP_SCENARIOS = ("g1-0",)  # corte en el trimestre del evento (enmienda 3; Nico, 2026-11-29)
EVENT_RE = re.compile(r"^primer rescate con ratios no finitos en el tick (\d+)$", re.M)
ERROR_RE = re.compile(r"^ERROR en el tick .*$", re.M)


def relaunch_from_copy():
    if os.environ.get("PETRI_SCRIPT_COPY"):
        return
    me = os.path.abspath(__file__)
    fd, copy = tempfile.mkstemp(prefix="run-v5-port-neg.", suffix=".py")
    os.close(fd)
    shutil.copy(me, copy)
    env = dict(os.environ, PETRI_SCRIPT_COPY=copy, PETRI_REF=os.path.dirname(os.path.dirname(me)))
    os.execvpe("caffeinate", ["caffeinate", "-is", sys.executable, "-I", copy] + sys.argv[1:], env)


relaunch_from_copy()

REF = os.environ["PETRI_REF"]
ENGINE = os.path.join(REF, "..", "packages", "engine")
SRC = os.path.join(ENGINE, "src") + os.sep
OUT = os.environ.get("V5_PORT_OUT") or os.path.join(REF, "p0", "runs", "v5-port")
TICKS = os.environ.get("V5_PORT_TICKS", "400")
LOG = os.path.join(OUT, "tandas-neg.log")


def log(msg):
    with open(LOG, "a", encoding="utf-8") as f:
        f.write(f"{datetime.datetime.now():%Y-%m-%d %H:%M:%S} {msg}\n")


def engine_hash():
    """Como engineHash() de port-v4.test.ts: sha256 de (ruta relativa, \\0, contenido) de src/, en orden de ruta."""
    h = hashlib.sha256()

    def walk(d):
        for name in sorted(os.listdir(d)):
            p = os.path.join(d, name)
            if os.path.isdir(p):
                walk(p)
            else:
                h.update(p[len(SRC):].encode() + b"\0")
                with open(p, "rb") as f:
                    h.update(f.read())

    walk(SRC)
    return h.hexdigest()[:16]


def du_ref():
    return subprocess.run(["du", "-sk", REF], capture_output=True, text=True).stdout.split()[0]


def read(p):
    try:
        with open(p, encoding="utf-8") as f:
            return f.read()
    except FileNotFoundError:
        return None


def home(sc, seed):
    return os.path.join(OUT, sc, f"run-{seed:02d}")


def ctl(sc, seed):
    return os.path.join(OUT, sc, "control-neg", f"run-{seed:02d}")


def motor_of(d):
    m = re.search(r"^hash del motor (\w+)", read(os.path.join(d, "run.log")) or "", re.M)
    return m.group(1) if m else None


def status(d, sc=None):
    """None (no existe, del motor viejo o cortada a mitad sin error), 'done' o 'error: …' (motor nuevo).

    En STOP_SCENARIOS, un ERROR con el evento de la enmienda 3 anotado antes vale como 'done'."""
    text = read(os.path.join(d, "run.log"))
    if text is None or motor_of(d) in (None, OLD_ENGINE):
        return None
    if os.path.exists(os.path.join(d, "DONE")):
        return "done"
    m = ERROR_RE.search(text)
    if m and sc in STOP_SCENARIOS:
        ev = EVENT_RE.search(text)
        if ev and ev.start() < m.start():
            return "done"
    return "error: " + m.group(0)[:300] if m else None


def how_done(d):
    """Para el registro: cómo terminó una réplica hecha."""
    text = read(os.path.join(d, "run.log")) or ""
    ev = EVENT_RE.search(text)
    if not os.path.exists(os.path.join(d, "DONE")):
        return f"error después del evento del tick {ev.group(1)}, vale (corte del criterio)"
    if "corte del criterio (enmienda 3)" in text:
        return f"corte en el trimestre del evento ({ev.group(1)})"
    return f"evento en el tick {ev.group(1)}" if ev else "sin evento"


def state_hash(d):
    return (read(os.path.join(d, "state-hash")) or "").strip() or None


def to_old(sc, seed):
    """run-XX (motor viejo) y su vitest-N.log pasan a motor-viejo/."""
    d = home(sc, seed)
    old = os.path.join(OUT, sc, "motor-viejo")
    os.makedirs(old, exist_ok=True)
    if os.path.exists(os.path.join(old, os.path.basename(d))):
        raise RuntimeError(f"ya existe {old}/{os.path.basename(d)}")
    shutil.move(d, old)
    vlog = os.path.join(OUT, sc, f"vitest-{seed}.log")
    if os.path.exists(vlog):
        shutil.move(vlog, os.path.join(old, os.path.basename(vlog)))


def other_long_runs():
    out = subprocess.run(["pgrep", "-fl", "benchmarkModel|oracle.jar|java .*jmab|vitest"], capture_output=True,
                         text=True).stdout
    return out.splitlines()


def main():
    p = int(sys.argv[1])
    start = datetime.datetime.strptime(sys.argv[2], "%Y-%m-%d %H:%M")
    end = datetime.datetime.strptime(sys.argv[3], "%Y-%m-%d %H:%M")
    queue = []
    with open(os.path.join(OUT, "cola-neg.txt"), encoding="utf-8") as f:
        for line in f:
            line = line.split("#", 1)[0].split()
            if line:
                queue.append((line[0], line[1], int(line[2])))
    log(f"lanzado; espera a {start:%Y-%m-%d %H:%M}, sin réplicas nuevas desde {end:%Y-%m-%d %H:%M}; "
        f"{len(queue)} en la cola, de a {p}")
    while datetime.datetime.now() < start:
        time.sleep(30)
    warned = False
    while other_long_runs() and datetime.datetime.now() < end:
        if not warned:
            log("hay otra corrida larga; espera: " + " | ".join(other_long_runs())[:400])
            warned = True
        time.sleep(60)
    motor = engine_hash()
    log(f"inicio; motor {motor}; reference/ {du_ref()} KB")

    stopped = {}  # escenario -> motivo
    stop_all = [None]
    hashes = {}  # (grupo, sc, seed) -> 'IGUAL' | 'DISTINTO (reemplaza)' | 'DISTINTO' | 'CORTA'

    def stop_scenario(sc, why):
        if sc not in stopped:
            stopped[sc] = why
            with open(os.path.join(OUT, sc, "PARADO-neg.txt"), "w", encoding="utf-8") as f:
                f.write(why + "\n")
            log(f"{sc}: ESCENARIO PARADO ({why}; PARADO-neg.txt)")

    def settle_check(g, sc, seed):
        """Réplica de C o D terminada con DONE en control-neg/: compara y, en D distinto, reemplaza. Devuelve el veredicto."""
        new, old = state_hash(ctl(sc, seed)), state_hash(home(sc, seed))
        if new and new == old:
            v = "IGUAL"
        elif g == "D":
            to_old(sc, seed)
            shutil.move(ctl(sc, seed), home(sc, seed))
            v = "DISTINTO (reemplaza)"
        else:
            v = "DISTINTO"
            if not stop_all[0]:
                stop_all[0] = f"el control sin la rama ({sc} semilla {seed}) da otro hash"
                log(f"SE PARA TODO: {stop_all[0]}")
        hashes[(g, sc, seed)] = v
        return f"hash {v} ({new} contra {old} del motor viejo)"

    # Estado desde el disco (retoma).
    for sc in {sc for _, sc, _ in queue}:
        why = read(os.path.join(OUT, sc, "PARADO-neg.txt"))
        if why:
            stopped[sc] = why.strip()
            log(f"{sc}: parado desde antes ({stopped[sc]})")
    pending = []
    for g, sc, seed in queue:
        if g in CHECK:
            if status(home(sc, seed)) == "done":  # ya reemplazada
                hashes[(g, sc, seed)] = "DISTINTO (reemplaza)"
                continue
            c = status(ctl(sc, seed))
            if c == "done":
                log(f"{sc} semilla {seed} [{g}] (retoma): " + settle_check(g, sc, seed))
                continue
        else:
            c = status(home(sc, seed), sc)
            if c == "done":
                continue
        if c is not None:
            if g in CHECK:
                hashes[(g, sc, seed)] = "CORTA"
            stop_scenario(sc, f"semilla {seed}: {c}")
            continue
        pending.append((g, sc, seed))

    running = {}  # Popen -> (g, sc, seed, t0)

    def launch(g, sc, seed):
        os.makedirs(os.path.join(OUT, sc), exist_ok=True)
        if g in CHECK:
            d = ctl(sc, seed)
            vlog = os.path.join(OUT, sc, "control-neg", f"vitest-{seed}.log")
            if os.path.exists(d):
                shutil.rmtree(d)  # motor nuevo, cortada a mitad por una pausa: se rehace
        else:
            d = home(sc, seed)
            vlog = os.path.join(OUT, sc, f"vitest-{seed}.log")
            if os.path.exists(d):
                if motor_of(d) == OLD_ENGINE:
                    to_old(sc, seed)
                    log(f"{sc} semilla {seed}: la réplica del motor viejo pasa a motor-viejo/")
                else:
                    shutil.rmtree(d)  # motor nuevo, cortada a mitad por una pausa: se rehace
        os.makedirs(os.path.dirname(d), exist_ok=True)
        env = {k: v for k, v in os.environ.items() if k not in ("PETRI_SCRIPT_COPY", "PETRI_REF")}
        env.update(SEED=str(seed), TICKS=TICKS, OUT=os.path.dirname(d), V5_SCENARIO=sc)
        if sc in STOP_SCENARIOS:
            env["STOP_AT_EVENT"] = "1"
        out = open(vlog, "w", encoding="utf-8")
        pr = subprocess.Popen(["npx", "vitest", "run", "-c", "../../reference/tools/vitest.tools.config.ts", "port-v4"],
                              cwd=ENGINE, env=env, stdout=out, stderr=subprocess.STDOUT)
        running[pr] = (g, sc, seed, time.time(), d)

    def next_job():
        for i, (g, sc, seed) in enumerate(pending):
            if sc not in stopped:
                return pending.pop(i)
        return None

    while True:
        for pr in list(running):
            if pr.poll() is None:
                continue
            g, sc, seed, t0, d = running.pop(pr)
            secs = int(time.time() - t0)
            m = motor_of(d)
            if m is not None and m != motor and not stop_all[0]:
                stop_all[0] = f"{sc} semilla {seed} corrió con el motor {m}, no {motor}"
                log(f"SE PARA TODO: {stop_all[0]}")
            c = status(d, sc)
            if c == "done":
                msg = f"{sc} semilla {seed} [{g}]: DONE, {secs} s (código {pr.returncode})"
                if sc in STOP_SCENARIOS:
                    msg += "; " + how_done(d)
                if g in CHECK:
                    msg += "; " + settle_check(g, sc, seed)
                log(msg)
            else:
                why = c or f"sin DONE ni ERROR (código {pr.returncode})"
                log(f"{sc} semilla {seed} [{g}]: CORTA, {secs} s: {why}")
                if g in CHECK:
                    hashes[(g, sc, seed)] = "CORTA"
                    if g == "C" and not stop_all[0]:
                        stop_all[0] = f"el control sin la rama ({sc} semilla {seed}) corta"
                        log(f"SE PARA TODO: {stop_all[0]}")
                stop_scenario(sc, f"semilla {seed}: {why}")
        ok = (not stop_all[0] and datetime.datetime.now() < end
              and not os.path.exists(os.path.join(OUT, "PAUSE")))
        while ok and len(running) < p:
            job = next_job()
            if job is None:
                break
            launch(*job)
        if not running:
            break
        time.sleep(15)

    left = [x for x in pending if x[1] not in stopped]
    reason = ("PARADO: " + stop_all[0]) if stop_all[0] else (
        "terminado" if not left else f"fuera de la ventana o PAUSE; faltan {len(left)}")
    lines = [f"{datetime.datetime.now():%Y-%m-%d %H:%M} ({reason}); motor {motor}"]
    groups = {}
    for g, sc, seed in queue:
        groups.setdefault(g, []).append((sc, seed))
    for g, items in groups.items():
        if g in CHECK:
            vs = [hashes.get((g, sc, seed)) for sc, seed in items]
            lines.append(f"grupo {g}: {sum(v is not None for v in vs)} de {len(items)} terminadas; "
                         f"igual {vs.count('IGUAL')}, distinto {sum(1 for v in vs if v and v.startswith('DISTINTO'))}, "
                         f"corta {vs.count('CORTA')}")
        else:
            done = sum(1 for sc, seed in items if status(home(sc, seed), sc) == "done")
            lines.append(f"grupo {g}: {done} hechas de {len(items)}")
    changed = {}
    for (g, sc, seed), v in sorted(hashes.items()):
        if v != "IGUAL":
            changed.setdefault(sc, []).append(f"{seed} [{g}] {v}")
    for sc, xs in changed.items():
        lines.append(f"cambian en {sc}: " + ", ".join(xs))
    for sc, why in stopped.items():
        lines.append(f"{sc}: PARADO ({why})")
    with open(os.path.join(OUT, "estado-neg.txt"), "w", encoding="utf-8") as f:
        f.write("\n".join(lines) + "\n")
    log(f"fin ({reason}); reference/ {du_ref()} KB")


if __name__ == "__main__":
    main()
