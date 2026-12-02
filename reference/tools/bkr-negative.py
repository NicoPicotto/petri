"""Depósito de hogar negativo después del aporte de los dueños (FirmBankruptcyFireSales) en JMAB, contra la tasa del port
(P4, pedido de Nico, 2026-11-18).

Lado JMAB: bankruptcy.tsv de las corridas de la vigilancia (oracle.BankruptcyWatch; líneas "bkr": ronda, evento, empresa,
nDep, dep2, liquidez, deuda, aporte, mínimo de los depósitos de hogares después del aporte, cantidad de negativos).
Un caso nuevo = una quiebra cuyo conteo de negativos sube respecto de la quiebra anterior de la misma corrida (el conteo es
de todos los depósitos negativos en ese momento, también los de antes).
Lado port: run.log de las réplicas de V4 (port-v4.test.ts): el corte "quedaría negativo" y los ticks corridos.
Uso: python3 -I bkr-negative.py <carpeta oracle> <carpeta port-v4>
"""
import glob
import os
import re
import sys

oracle, port = sys.argv[1], sys.argv[2]

runs = sorted(glob.glob(os.path.join(oracle, 'p3-bkr*', 'bankruptcy.tsv')))
tot_bk = tot_contrib = 0
cases = []
near = {'<0.01': 0, '0.01-0.05': 0, '0.05-0.1': 0}
ticks_jmab = 0
for f in runs:
    name = os.path.basename(os.path.dirname(f))
    prev_neg = 0
    last_round = 0
    for line in open(f):
        r = line.rstrip('\n').split('\t')
        if r[0] != 'bkr':
            continue
        tot_bk += 1
        rnd, aporte, mn, neg = int(r[1]), float(r[8]), float(r[9]), int(r[10])
        last_round = max(last_round, rnd)
        if aporte > 0:
            tot_contrib += 1
            if 0 <= mn < 0.01:
                near['<0.01'] += 1
            elif 0.01 <= mn < 0.05:
                near['0.01-0.05'] += 1
            elif 0.05 <= mn < 0.1:
                near['0.05-0.1'] += 1
        if neg > prev_neg:
            cases.append((name, rnd, int(r[2]), r[3], aporte, mn, neg))
        prev_neg = neg
    ticks_jmab += 400
print(f'JMAB: {len(runs)} corridas (400 trimestres c/u), {tot_bk} quiebras, {tot_contrib} con aporte')
print(f'  mínimo después del aporte, cerca de 0: {near}')
print(f'  casos con depósito de hogar negativo: {len(cases)} en {len(set(c[0] for c in cases))} corridas')
for c in cases:
    print(f'    {c[0]} tick {c[1]} evento {c[2]} empresa {c[3]}: aporte {c[4]:.4f}, mínimo {c[5]!r}, negativos {c[6]}')

cuts = 0  # réplicas cortadas porque el depósito quedó negativo al cerrar el evento
watched = 0  # aportes que dejaron un depósito de hogar negativo dentro del lote (vigilancia del port, desde 2026-11-18)
mins = []
ticks_port = 0
nport = 0
for log in sorted(glob.glob(os.path.join(port, 'run-*', 'run.log'))):
    nport += 1
    d = os.path.dirname(log)
    txt = open(log).read()
    m = re.search(r'ERROR en el tick (\d+): (.*)', txt)
    if m:
        ticks_port += int(m.group(1))
        if 'negativo' in m.group(2) and 'hogar' in m.group(2):
            cuts += 1
    else:
        ticks_port += 400 if os.path.exists(os.path.join(d, 'DONE')) else 0
    w = re.search(r'^vigilancias (\{.*\})$', txt, re.M)
    if w:
        import json
        # Claves con la unidad entre paréntesis desde el 2026-12-02 (port-v4.test.ts, COUNTER_UNITS): se le saca.
        v = {k.split(" (")[0]: x for k, x in json.loads(w.group(1)).items()}
        if v.get('negativeHouseholdDeposits'):
            watched += v['negativeHouseholdDeposits']
            mins.append((os.path.basename(d), v['minHouseholdDeposit'] / 1e6, bool(m and 'negativo' in m.group(2))))
    elif m and 'negativo' in m.group(2) and 'hogar' in m.group(2):
        watched += 1  # réplicas de antes de la vigilancia: el corte es el caso
print(f'port: {nport} réplicas, {ticks_port} trimestres corridos; aportes con depósito de hogar negativo dentro del lote: '
      f'{watched}; de ellos quedaron negativos al cerrar el evento (corte): {cuts}')
for r in mins:
    print(f'    {r[0]}: mínimo {r[1]:.6f}{" (corte)" if r[2] else " (se resuelve en el evento)"}')
cuts = watched
rate = cuts / ticks_port
print(f'port: {nport} réplicas, {ticks_port} trimestres corridos, {cuts} casos de depósito de hogar negativo '
      f'({rate * 400:.3f} por corrida de 400 trimestres)')
exp = rate * ticks_jmab
# Poisson: P(0) y P(<= observados) con la tasa del port
import math
obs = len(cases)
p_le = sum(math.exp(-exp) * exp ** k / math.factorial(k) for k in range(obs + 1))
print(f'esperado en JMAB con la tasa del port: {exp:.2f} en {ticks_jmab // 400} corridas; observado {obs}; '
      f'P(<= {obs} | Poisson {exp:.2f}) = {p_le:.4f}')

# Comparación justa con el port (que se corta en el primer caso): solo el primer caso de cada corrida de JMAB, con la
# exposición hasta ese tick.
first = {}
for c in cases:
    first.setdefault(c[0], c[1])
exp_ticks = sum(first.get(os.path.basename(os.path.dirname(f)), 400) for f in runs)
exp1 = rate * exp_ticks
obs1 = len(first)
p1 = sum(math.exp(-exp1) * exp1 ** k / math.factorial(k) for k in range(obs1 + 1))
print(f'primer caso por corrida: JMAB {obs1} en {len(runs)} corridas (exposición {exp_ticks} trimestres); '
      f'esperado con la tasa del port {exp1:.2f}; P(<= {obs1}) = {p1:.4f}; corridas con caso: JMAB {obs1}/{len(runs)}, port {cuts}/{nport}')
