"""Escenarios de V5 (criterio fijado con Nico el 2026-11-20; plan-port-caiani.md, sec. 4).

Un escenario cambia un parámetro del `Model/modelFile.xml` del lanzador del paper. Se edita por número de línea y se
controla el texto exacto antes y después: si el XML no es el del lanzador, falla en vez de cambiar otra cosa.

σ (Nico, 2026-11-21): solo el de las empresas de consumo (`consumptionFirmPrototype.shareOfExpIncomeAsDeposit`, línea
2013), como el barrido publicado (caiani-referencia.md). Escenarios `sc05` y `sc15`. Los de la primera tanda que cambiaban
las dos propiedades (capital y consumo), `s05` y `s15`, quedan en LEGACY: fuera del criterio, solo para reproducir esas
50 réplicas (reference/p0/runs/v5-jar/s05, s15); no salen en --list.

Uso:
  python3 -I v5_scenario.py <escenario> <modelFile.xml>   edita el archivo en el lugar (también los de LEGACY)
  python3 -I v5_scenario.py --list                         escenarios del criterio, uno por línea
  python3 -I v5_scenario.py --expect <escenario>           valores esperados en los agentes (JSON, para el chequeo)
  python3 -I v5_scenario.py --port <escenario>             parámetros del port que cambia (JSON: RuleParams de params.ts)

Lo usan run-oracle.sh (V5_SCENARIO), v5-param-check.py, run-v5-jar.sh y v5-port-scenario.test.ts.
"""
import json
import sys

# Parámetro lógico -> (línea de modelFile.xml, propiedad en el XML, valor del base, nombre en el port, clave del chequeo)
PARAMS = {
    "riskAversionC": (2286, "riskAversionC", "3.922445", "riskAversionC", "riskAversionC"),
    "riskAversionK": (2287, "riskAversionK", "21.513347", "riskAversionK", "riskAversionK"),
    "gamma1": (2128, "cashFlowRateWeight", "0.01", "investmentCashFlowWeight", "cashFlowRateWeight"),
    "gamma2": (2127, "capacityWeight", "0.02", "investmentCapacityWeight", "capacityWeight"),
    "sigmaK": (1548, "shareOfExpIncomeAsDeposit", "1", "shareOfExpIncomeAsDepositCapital", "shareOfExpIncomeAsDeposit@capital"),
    "sigmaC": (2013, "shareOfExpIncomeAsDeposit", "1", "shareOfExpIncomeAsDepositConsumption", "shareOfExpIncomeAsDeposit@consumption"),
}

# escenario -> lista de (parámetro lógico, valor como se escribe en el XML)
SCENARIOS = {
    "rc1": [("riskAversionC", "1")],
    "rc8": [("riskAversionC", "8")],
    "rk5": [("riskAversionK", "5")],
    "rk40": [("riskAversionK", "40")],
    "g1-0": [("gamma1", "0")],
    "g1-004": [("gamma1", "0.04")],
    "g2-0": [("gamma2", "0")],
    "g2-004": [("gamma2", "0.04")],
    "sc05": [("sigmaC", "0.5")],
    "sc15": [("sigmaC", "1.5")],
}
# Fuera del criterio (primera tanda, 2026-11-20/21): σ en las dos propiedades.
LEGACY = {
    "s05": [("sigmaK", "0.5"), ("sigmaC", "0.5")],
    "s15": [("sigmaK", "1.5"), ("sigmaC", "1.5")],
}


def changes(name):
    if name in SCENARIOS:
        return SCENARIOS[name]
    if name in LEGACY:
        return LEGACY[name]
    raise SystemExit(f"escenario desconocido: {name}")


def base_expect():
    return {p[4]: float(p[2]) for p in PARAMS.values()}


def expect(name):
    e = base_expect()
    for param, value in changes(name):
        e[PARAMS[param][4]] = float(value)
    return e


def port(name):
    return {PARAMS[param][3]: float(value) for param, value in changes(name)}


def apply(text, name):
    lines = text.split("\n")
    expected_lines = []
    for param, value in changes(name):
        line_no, prop, base, _, _ = PARAMS[param]
        old = f'<property name="{prop}" value="{base}"'
        cur = lines[line_no - 1]
        if cur.count(old) != 1:
            raise SystemExit(f"línea {line_no}: no está {old!r} (¿no es el modelFile.xml del lanzador?): {cur.strip()!r}")
        lines[line_no - 1] = cur.replace(old, f'<property name="{prop}" value="{value}"')
        expected_lines.append(line_no)
    out = "\n".join(lines)
    # Control: cambian exactamente las líneas previstas.
    changed = [i + 1 for i, (a, b) in enumerate(zip(text.split("\n"), out.split("\n"))) if a != b]
    if changed != sorted(expected_lines):
        raise SystemExit(f"cambiaron las líneas {changed}, se esperaban {sorted(expected_lines)}")
    return out


def main(argv):
    if argv[1:] == ["--list"]:
        print("\n".join(SCENARIOS))
    elif len(argv) == 3 and argv[1] == "--expect":
        print(json.dumps(expect(argv[2])))
    elif len(argv) == 3 and argv[1] == "--port":
        print(json.dumps(port(argv[2])))
    elif len(argv) == 3:
        name, path = argv[1], argv[2]
        changes(name)
        # newline="": se preservan los CRLF del XML del lanzador (solo cambian las líneas del escenario).
        with open(path, encoding="utf-8", newline="") as f:
            text = f.read()
        with open(path, "w", encoding="utf-8", newline="") as f:
            f.write(apply(text, name))
    else:
        raise SystemExit(__doc__)


if __name__ == "__main__":
    main(sys.argv)
