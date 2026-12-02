"""Agrega las unidades a las salidas de P5 ya escritas (norma de Nico, 2026-12-02: toda salida de vigilancia y todo
informe dice la unidad en el encabezado de cada columna). Las réplicas nuevas ya salen así de port-v4.test.ts
(P5_COLUMNS, COUNTER_UNITS, KNOB_UNITS: las tablas de abajo son copia de esas, y se controlan contra el archivo).

Cambia solo etiquetas, nunca un número:
- data/p5.csv: el encabezado viejo (exacto) → el de P5_COLUMNS; el cuerpo, intacto (SHA-256 antes y después);
- knobs.tsv: encabezado con la unidad del tick y una columna "unidad" (KNOB_UNITS);
- run.log: claves de "adaptaciones" y "vigilancias" con su unidad; "perilla antes del tick" con la unidad; "contadores P5"
  y "ratios del evento 0" con las unidades que les faltaban.
Control: la misma cantidad de líneas y, en cada línea, la misma secuencia de números antes y después. Idempotente (lo
que ya tiene unidades no se toca).
Uso: python3 -I p5-units-relabel.py DIR...   (carpetas con run-XX/, p. ej. reference/p0/runs/p5/A)
"""
import hashlib
import json
import os
import re
import sys

HERE = os.path.dirname(os.path.abspath(__file__))

P5_COLUMNS = [
    ("tick", "trimestre"), ("publicEmployees", "cantidad"), ("publicWageBill", "µ"), ("dole", "µ"), ("govAccountBefore29", "µ"),
    ("bondIssue", "bonos"), ("cbBondPurchase", "bonos"), ("bankBonds", "µ"), ("cbBonds", "µ"), ("treasuryAdvance", "µ"),
    ("avgEmployedWage", "u. Caiani"), ("rama1Banks", "cantidad"), ("maxEmployableOverOffer", "cociente"), ("bondInterest", "µ"),
    ("cDefaults", "cantidad"), ("kDefaults", "cantidad"), ("bankDefaults", "cantidad"), ("negHHDepositsCum", "cantidad acumulada"),
    ("negTaxAmount", "µ"),
]
COUNTER_UNITS = {
    "negativeHouseholdDeposits": "cantidad", "minHouseholdDeposit": "µ", "negativeHouseholdDepositsAtClose": "cantidad",
    "negativeTaxes": "cantidad", "bailoutNonFiniteRatios": "cantidad", "bailoutRatiosExcluded": "cantidad",
}
KNOB_UNITS = {
    "governmentLaborDemand": "puestos", "treasuryAdvanceLaborThreshold": "puestos",
    "unemploymentBenefit": "cociente del salario medio", "householdIncomeTaxRate": "tasa (cociente)", "profitTaxRate": "tasa (cociente)",
}
OLD_P5_HEADER = ",".join(n for n, _ in P5_COLUMNS)
NEW_P5_HEADER = ",".join(f"{n} ({u})" for n, u in P5_COLUMNS)
NUM = re.compile(r"-?\d+(?:\.\d+)?(?:e[-+]?\d+)?|Infinity|NaN")


def check_tables_against_tool():
    """Las tablas de acá tienen que ser las de port-v4.test.ts."""
    src = open(os.path.join(HERE, "port-v4.test.ts"), encoding="utf8").read()
    for n, u in P5_COLUMNS:
        assert f"['{n}', '{u}']" in src, f"P5_COLUMNS distinta en port-v4.test.ts: {n}"
    for table in (COUNTER_UNITS, KNOB_UNITS):
        for k, u in table.items():
            assert f"{k}: '{u}'" in src, f"unidad distinta en port-v4.test.ts: {k}"


def labeled(obj):
    out = {}
    for k, v in obj.items():
        if " (" in k:
            out[k] = v
            continue
        if k not in COUNTER_UNITS:
            raise SystemExit(f"contador sin unidad conocida: {k}")
        out[f"{k} ({COUNTER_UNITS[k]})"] = v
    return out


def relabel_log_line(line):
    m = re.match(r"^(adaptaciones|vigilancias) (\{.*\})$", line)
    if m:
        return f"{m.group(1)} {json.dumps(labeled(json.loads(m.group(2))), ensure_ascii=False, separators=(',', ':'))}"
    m = re.match(r"^perilla antes del tick (\d+) (\S+) (\S+) (\S+)$", line)
    if m:
        t, k, old, new = m.groups()
        return f"perilla antes del tick {t}: {k} {old} → {new} ({KNOB_UNITS[k]})"
    if line.startswith("contadores P5:") and "(cociente)" not in line:
        line = line.replace("superávit (emisión 0 en el evento 29) ", "superávit (emisión 0 en el evento 29; ticks) ")
        line = line.replace("máximo empleables / oferta ", "máximo empleables / oferta (cociente) ")
        line = line.replace("parte mínima del BC ", "parte mínima del BC (cociente de la emisión) ")
        line = re.sub(r"empleo público al final (\d+);", r"empleo público al final \1 puestos;", line)
        return line
    m = re.match(r"^ratios del evento 0 del tick (\d+): (.*)$", line)
    if m:
        return f"ratios del evento 0 del tick {m.group(1)} (cociente): {m.group(2)}"
    return line


def nums(line):
    return NUM.findall(line)


def relabel_run(rd):
    changed = []
    p5 = os.path.join(rd, "data", "p5.csv")
    if os.path.exists(p5):
        text = open(p5, encoding="utf8").read()
        head, _, body = text.partition("\n")
        if head == OLD_P5_HEADER:
            h0 = hashlib.sha256(body.encode()).hexdigest()
            new = NEW_P5_HEADER + "\n" + body
            assert hashlib.sha256(new.partition("\n")[2].encode()).hexdigest() == h0
            open(p5, "w", encoding="utf8").write(new)
            changed.append("p5.csv")
        elif head != NEW_P5_HEADER:
            raise SystemExit(f"{p5}: encabezado desconocido")
    kn = os.path.join(rd, "knobs.tsv")
    if os.path.exists(kn):
        lines = open(kn, encoding="utf8").read().splitlines()
        if lines and lines[0] == "tick\tperilla\tanterior\tnuevo":
            out = ["tick (trimestre)\tperilla\tunidad\tanterior\tnuevo"]
            for ln in lines[1:]:
                t, k, old, new = ln.split("\t")
                out.append(f"{t}\t{k}\t{KNOB_UNITS[k]}\t{old}\t{new}")
                assert out[-1].split("\t")[::2] == [t, KNOB_UNITS[k], new] and out[-1].split("\t")[3] == old
            open(kn, "w", encoding="utf8").write("\n".join(out) + "\n")
            changed.append("knobs.tsv")
    log = os.path.join(rd, "run.log")
    if os.path.exists(log):
        old = open(log, encoding="utf8").read().split("\n")
        new = [relabel_log_line(ln) for ln in old]
        assert len(new) == len(old)
        for a, b in zip(old, new):
            assert nums(a) == nums(b), f"{log}: cambió un número en la línea\n{a}\n{b}"
        if new != old:
            open(log, "w", encoding="utf8").write("\n".join(new))
            changed.append("run.log")
    return changed


def main():
    check_tables_against_tool()
    total = 0
    for d in sys.argv[1:]:
        for r in sorted(os.listdir(d)):
            rd = os.path.join(d, r)
            if r.startswith("run-") and os.path.isdir(rd):
                c = relabel_run(rd)
                total += bool(c)
                print(f"{rd}: {', '.join(c) if c else 'sin cambios'}")
    print(f"réplicas con cambios: {total}")


if __name__ == "__main__":
    main()
