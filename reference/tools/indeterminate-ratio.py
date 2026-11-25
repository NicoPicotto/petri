"""Vigilancia del cociente indeterminado (pedido de Nico, 2026-11-16; reglas-caiani.md, sec. 40): cuántos ticks tienen un
ratio de capital de un banco con préstamos dentro de la tolerancia de montos de 0 (|préstamos| <= 2 µ), en las corridas de
400 trimestres ya hechas, sin correr nada (reportes de JMAB):
- banksCapitalRatio1.csv, fila t: Bank.getCapitalRatio() = patrimonio rezagado / préstamos, el valor del evento 0 del tick t
  (MicroBankCRComputer), el que lee el evento 6;
- banksTotalCredit1.csv, fila t: préstamos del banco en el reporte TIC 44 del tick t (MicroOutstandingCreditComputer), a
  mitad del tick: no son los del evento 0 del tick siguiente (en los ticks 280 y 298 hay un residuo de 10⁻¹⁴ en el reporte y
  el ratio del tick siguiente es ±∞, o sea préstamos 0.0 en el evento 0).
Clases, por el valor del ratio: ±∞ o NaN (préstamos 0.0 en el evento 0: indeterminado seguro, fuera del promedio); finito
con |ratio| > 10 (los normales están en ~0,01–0,2: residuo de préstamos en el evento 0, finito arbitrario, que entra al
promedio si el patrimonio es > 0); finito normal con crédito <= 2 µ en el reporte de ese tick o del anterior (para ver si se
escapa algún residuo con ratio de apariencia normal).
Uso: python3 -I indeterminate-ratio.py [dir de corridas]"""
import csv
import math
import os
import sys

O = sys.argv[1] if len(sys.argv) > 1 else '../p0/runs/oracle'
TOL = 2e-6
RUNS = ['p3-bkb-s12345', 'p3-bkb-s101', 'p3-bkb-s102', 'p3-bkb-s103', 'p3-bkb-s104', 'p3-bkb-s105', 'p3-bkb-s106']


def rows(path):
    out = {}
    with open(path) as f:
        for r in csv.reader(f):
            if r:
                out[int(r[0])] = [float(x) for x in r[1:]]
    return out


tot = {'ticks': 0, 'inf': 0, 'nan': 0, 'grande': 0, 'credito': 0}
for run in RUNS:
    d = os.path.join(O, run, 'data')
    cr, credit = rows(os.path.join(d, 'banksCapitalRatio1.csv')), rows(os.path.join(d, 'banksTotalCredit1.csv'))
    ticks = set()
    c = {'inf': [], 'nan': [], 'grande': [], 'credito': []}
    for t in sorted(cr):
        for b, ratio in enumerate(cr[t]):
            near = any(t + k in credit and not math.isnan(credit[t + k][b]) and abs(credit[t + k][b]) <= TOL for k in (-1, 0))
            if math.isnan(ratio):
                c['nan'].append((t, b))
            elif math.isinf(ratio):
                c['inf'].append((t, b))
            elif abs(ratio) > 10:
                c['grande'].append((t, b))
            elif near:
                c['credito'].append((t, b))
            else:
                continue
            ticks.add(t)
    rng = f'{min(ticks)}–{max(ticks)}' if ticks else '—'
    banks = sorted({8253 + b for v in c.values() for _, b in v})
    print(f'{run}: {len(ticks)} ticks (rango {rng}); bancos {banks}; ±∞ {len(c["inf"])}, NaN {len(c["nan"])}, '
          f'finito con |ratio| > 10 {len(c["grande"])} {c["grande"][:5]}, crédito <= 2 µ con ratio normal {len(c["credito"])} {c["credito"][:5]}')
    tot['ticks'] += len(ticks)
    for k in c:
        tot[k] += len(c[k])
print(f'total: {tot["ticks"]} ticks de {7 * 400}; banco-ticks: ±∞ {tot["inf"]}, NaN {tot["nan"]}, '
      f'finito grande {tot["grande"]}, crédito <= 2 µ con ratio normal {tot["credito"]}')
