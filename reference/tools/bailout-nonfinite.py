"""Rescates de bancos con el ratio de capital de otro banco no finito, en las réplicas del .jar (P4, 2026-11-17).

El port cortó la semilla 2 de la prueba de humo en el tick 384, evento 28: el ratio objetivo del rescate (promedio del ratio
de capital de los otros bancos + U(0; 0,1)) no es finito. Busca en las réplicas del .jar los ticks donde (a) algún banco
tiene ratio de capital no finito (reporte banksCapitalRatio, el del evento 0) y (b) en el mismo tick otro banco tiene un
costo de rescate > 0 o no finito (banksBailoutCost), y qué costo de rescate quedó.
Uso: python3 -I bailout-nonfinite.py <carpeta con run-XX/data>
"""
import csv
import math
import os
import sys

root = sys.argv[1]
nonfinite_ticks = 0
cases = []
runs = sorted(d for d in os.listdir(root) if d.startswith('run-'))
for r in runs:
    data = os.path.join(root, r, 'data')
    try:
        car = {int(row[0]): [float(x) for x in row[1:]] for row in csv.reader(open(os.path.join(data, 'banksCapitalRatio1.csv'))) if row}
        bc = {int(row[0]): [float(x) for x in row[1:]] for row in csv.reader(open(os.path.join(data, 'banksBailoutCost1.csv'))) if row}
    except FileNotFoundError:
        continue
    for t, ratios in car.items():
        bad = [i for i, x in enumerate(ratios) if not math.isfinite(x)]
        if not bad:
            continue
        nonfinite_ticks += 1
        costs = bc.get(t, [])
        rescued = [(i, c) for i, c in enumerate(costs) if i not in bad and (c != 0 or not math.isfinite(c))]
        if rescued:
            cases.append((r, t, [(i, ratios[i]) for i in bad], rescued))
print(f'réplicas: {len(runs)}; ticks con algún ratio no finito: {nonfinite_ticks}; de esos, con otro banco rescatado: {len(cases)}')
for c in cases[:30]:
    print(c)
