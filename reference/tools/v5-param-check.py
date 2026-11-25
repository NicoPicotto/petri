"""Chequeo de V5 (pedido de Nico, 2026-11-20): el parámetro de cada escenario llega a los agentes.

Lee el volcado del oráculo al principio del tick 2 (después de un tick completo) de cada escenario
(`reference/p0/runs/oracle/v5-param-<escenario>/state/tick-2.jsonl.gz`, de `run-oracle.sh` con V5_SCENARIO) y recorre el
JSON de cada agente juntando todas las apariciones de los cinco parámetros de V5. Pasa si, en cada escenario:
  - cada parámetro aparece en tantos agentes como en el base (riskAversionC/K: 10 bancos; capacityWeight y
    cashFlowRateWeight: 100 empresas de consumo; shareOfExpIncomeAsDeposit, por separado: 20 empresas de capital y 100
    de consumo), y
  - todas las apariciones valen lo esperado: el valor del escenario en su parámetro y el del base en los otros.
σ (Nico, 2026-11-21): los escenarios sc05 y sc15 cambian solo las 100 de consumo; las 20 de capital quedan en el base.

El oráculo es el fuente de 2015 instrumentado, no el `.jar`; los dos leen el mismo XML con Spring, y el `.jar` de cada
réplica usa un XML generado con el mismo v5_scenario.py (run-v5-jar.sh controla que difiere del base solo en esas líneas).

Uso: python3 -I v5-param-check.py  (desde reference/tools). Código 0 si pasan los 10 (y el base, como control).
"""
import gzip
import importlib.util
import json
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
spec = importlib.util.spec_from_file_location("v5s", os.path.join(HERE, "v5_scenario.py"))
v5s = importlib.util.module_from_spec(spec)
spec.loader.exec_module(v5s)

RUNS = os.path.join(HERE, "..", "p0", "runs", "oracle")
COUNTS = {"riskAversionC": 10, "riskAversionK": 10, "capacityWeight": 100, "cashFlowRateWeight": 100,
          "shareOfExpIncomeAsDeposit@capital": 20, "shareOfExpIncomeAsDeposit@consumption": 100}
FIELDS = {k.split("@")[0] for k in COUNTS}
CLASS_TAG = {"modellone.agents.CopyOfCapitalFirm2WagesEnd": "capital",
             "modellone.agents.CopyOfConsumptionFirm2WagesEnd": "consumption"}


def walk(node, found):
    if isinstance(node, dict):
        for k, v in node.items():
            if k in FIELDS and isinstance(v, (int, float)):
                found.append((k, float(v)))
            else:
                walk(v, found)
    elif isinstance(node, list):
        for v in node:
            walk(v, found)


def check(name, expected):
    path = os.path.join(RUNS, f"v5-param-{name}", "state", "tick-2.jsonl.gz")
    seen = {k: [] for k in COUNTS}
    with gzip.open(path, "rt", encoding="utf-8") as f:
        for line in f:
            d = json.loads(line)
            if "agent" not in d:
                continue
            found = []
            walk(d["agent"], found)
            tag = CLASS_TAG.get(d["agent"].get("@class"))
            for k, v in found:
                if k == "shareOfExpIncomeAsDeposit":
                    if tag is None:
                        raise SystemExit(f"shareOfExpIncomeAsDeposit en un agente de clase {d['agent'].get('@class')}")
                    k = f"{k}@{tag}"
                seen[k].append((d["id"], v))
    problems = []
    for k, n in COUNTS.items():
        agents = {a for a, _ in seen[k]}
        if len(agents) != n:
            problems.append(f"{k}: en {len(agents)} agentes, se esperaban {n}")
        bad = [(a, v) for a, v in seen[k] if v != expected[k]]
        if bad:
            problems.append(f"{k}: {len(bad)} valores distintos de {expected[k]} (p. ej. agente {bad[0][0]}: {bad[0][1]})")
    summary = ", ".join(f"{k} {sorted({v for _, v in seen[k]})} en {len({a for a, _ in seen[k]})}" for k in COUNTS)
    return problems, summary


def main():
    ok = True
    names = ["base"] + list(v5s.SCENARIOS)
    for name in names:
        expected = v5s.base_expect() if name == "base" else v5s.expect(name)
        problems, summary = check(name, expected)
        status = "ok" if not problems else "FALLA"
        ok &= not problems
        print(f"{name:7s} {status}: {summary}")
        for p in problems:
            print(f"        {p}")
    print("todos ok" if ok else "HAY FALLAS")
    sys.exit(0 if ok else 1)


if __name__ == "__main__":
    main()
