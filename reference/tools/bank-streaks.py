"""Rachas de bancos zombi: ticks seguidos en que un banco tiene ratio de capital no finito (P4, pedido de Nico, 2026-11-17).

Lado del .jar: banksCapitalRatio1.csv de cada réplica (el ratio del evento 0, una columna por banco en orden de id).
Lado del port: bank-ratios-s<semilla>.tsv (reference/tools/bank-ratios.test.ts), mismo formato de valores.
Para cada banco, una racha = ticks consecutivos con ratio no finito (+inf, -inf o NaN). Informa la distribución del largo
de las rachas, si la racha llega al final de la corrida (cortada), y el patrón del signo dentro de cada racha: secuencia de
símbolos (+ = +inf, - = -inf, N = NaN), cuántas alternan estrictamente tick a tick y las corridas del mismo signo.
Uso: python3 -I bank-streaks.py jar <carpeta con run-XX/data | carpeta de una corrida con data/> [...]
     (p. ej. las 100 de baseline más las 7 de la vigilancia del oráculo: ../p0/runs/baseline ../p0/runs/oracle/p3-bkb-s*)
     python3 -I bank-streaks.py port <archivo.tsv> [<archivo.tsv> ...]
"""
import csv
import math
import os
import sys
from collections import Counter


def sym(x):
    if math.isnan(x):
        return 'N'
    if x == math.inf:
        return '+'
    if x == -math.inf:
        return '-'
    return None


def streaks(series, last_tick):
    """series: {tick: [ratio por banco]}. Devuelve [(banco, inicio, largo, signos, cortada)]."""
    out = []
    ticks = sorted(series)
    nb = len(series[ticks[0]])
    for b in range(nb):
        cur = None
        for t in ticks:
            s = sym(series[t][b])
            if s is not None:
                if cur and cur[1] + cur[2] == t:
                    cur[2] += 1
                    cur[3] += s
                else:
                    if cur:
                        out.append(tuple(cur) + (False,))
                    cur = [b, t, 1, s]
            elif cur:
                out.append(tuple(cur) + (False,))
                cur = None
        if cur:
            out.append(tuple(cur) + (cur[1] + cur[2] - 1 == last_tick,))
    return out


def report(name, all_streaks, nruns):
    lens = Counter(s[2] for _, s in all_streaks)
    print(f'== {name}: {nruns} corridas, {len(all_streaks)} rachas en {len(set(r for r, _ in all_streaks))} corridas')
    print('   largo: cantidad  ->  ' + ', '.join(f'{k}: {v}' for k, v in sorted(lens.items())))
    print(f'   cortadas por el final de la corrida (o por el corte del port): {sum(1 for _, s in all_streaks if s[4])}')
    pats = Counter()
    strict_alt = 0
    multi = 0
    for _, s in all_streaks:
        sg = s[3]
        if len(sg) > 1:
            multi += 1
            if all(a != b for a, b in zip(sg, sg[1:])):
                strict_alt += 1
        pats[''.join(sorted(set(sg)))] += 1
    print(f'   símbolos presentes por racha: {dict(pats)}; rachas de 2+ ticks: {multi}, de ellas alternan estrictamente: {strict_alt}')
    for r, s in sorted(all_streaks, key=lambda x: -x[1][2])[:40]:
        print(f'   {r} banco#{s[0]} desde el tick {s[1]}, {s[2]} ticks{" (cortada)" if s[4] else ""}: {s[3]}')


def read_csv_series(path):
    return {int(r[0]): [float(x) for x in r[1:]] for r in csv.reader(open(path)) if r}


def main():
    mode = sys.argv[1]
    allst = []
    if mode == 'jar':
        runs = []
        for root in sys.argv[2:]:
            if os.path.isdir(os.path.join(root, 'data')):
                runs.append((os.path.basename(root.rstrip('/')), root))
            else:
                runs += [(d, os.path.join(root, d)) for d in sorted(os.listdir(root)) if d.startswith('run-')]
        for r, path in runs:
            ser = read_csv_series(os.path.join(path, 'data', 'banksCapitalRatio1.csv'))
            # Réplica del port cortada por un error (port-v4.test.ts): el ratio del evento 0 del tick que cortó está en
            # run.log; la racha que llega a ese tick se marca cortada.
            log = os.path.join(path, 'run.log')
            if os.path.exists(log):
                for line in open(log):
                    if line.startswith('ratios del evento 0 del tick '):
                        t, vals = line[len('ratios del evento 0 del tick '):].split(':', 1)
                        ser[int(t)] = [float(x) for x in vals.strip().split(',')]
            allst += [(r, s) for s in streaks(ser, max(ser))]
        report(os.environ.get('LADO', '.jar'), allst, len(runs))
    else:
        files = sys.argv[2:]
        for f in files:
            ser = {}
            cut = None
            for row in csv.DictReader(open(f), delimiter='\t'):
                vals = [v for k, v in row.items() if k.startswith('b')]
                if row['error']:
                    cut = int(row['tick'])
                    if not all(vals):
                        break
                ser[int(row['tick'])] = [float(v) for v in vals]
            last = max(ser)
            allst += [(os.path.basename(f), s) for s in streaks(ser, last)]
            print(f'{os.path.basename(f)}: {last} ticks' + (f', cortada en el tick {cut}' if cut else ''))
        report('port', allst, len(files))


main()
