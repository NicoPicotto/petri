"""Resumen de la vigilancia de cleanSM (evento 75; clean.tsv, oracle.CleanWatch) y de los préstamos a pedidos residuales
(reserves.tsv, columnas nuevas del 2026-11-16). Pedido de Nico, 2026-11-16.

Uso: python3 -I clean-summary.py <dir de corridas> <prefijo> <semilla> [<semilla> ...]   (corridas <prefijo><semilla>)

Por semilla:
- por evento y clase de ítem: trimestres, ítems sacados en cero y con valor (valor o cantidad ≠ 0), máx |valor|;
- préstamos sacados con valor: cuántos, cuántos vencidos (edad > plazo), cuántos con |valor| ≥ 1e-6 (un saldo de verdad,
  no un residuo de punto flotante) y el máximo;
- bonos sacados con valor (cantidad ≠ 0): cuántos;
- préstamos a pedidos residuales con el pedido entre 0,5 y 1 µ: estado de la empresa (préstamos, capital, ocf).
"""
import os, sys
from collections import defaultdict

base, prefix = sys.argv[1], sys.argv[2]
for seed in sys.argv[3:]:
    d = os.path.join(base, f'{prefix}{seed}')
    agg = defaultdict(lambda: [set(), 0, 0, 0.0])
    loans = [0, 0, 0, 0.0]
    bonds = 0
    with open(os.path.join(d, 'clean.tsv')) as f:
        for line in f:
            p = line.rstrip('\n').split('\t')
            if p[0] == 'sum':
                a = agg[(p[2], p[3])]
                a[0].add(p[1]); a[1] += int(p[4]); a[2] += int(p[5]); a[3] = max(a[3], float(p[8]))
            elif p[0] == 'rmv':
                if p[4] == 'Loan':
                    v = abs(float(p[7]))
                    loans[0] += 1
                    loans[1] += int(p[9]) > int(p[10])
                    loans[2] += v >= 1e-6
                    loans[3] = max(loans[3], v)
                elif p[4] == 'Bond':
                    bonds += 1
    print(f'=== semilla {seed}')
    for (ev, cls), a in sorted(agg.items()):
        print(f'  evento {ev} {cls:16} trimestres {len(a[0]):4}  en cero {a[1]:8}  con valor {a[2]:9}  máx|valor| {a[3]:.3g}')
    print(f'  préstamos sacados con valor: {loans[0]}; vencidos (edad > plazo) {loans[1]}; con |valor| ≥ 1 µ {loans[2]}; máx |valor| {loans[3]:.3g}')
    print(f'  bonos sacados con cantidad ≠ 0: {bonds}')
    rp = os.path.join(d, 'reserves.tsv')
    if os.path.exists(rp):
        with open(rp) as f:
            for line in f:
                p = line.rstrip('\n').split('\t')
                if p[0] == 'resloan' and len(p) >= 12 and float(p[3]) >= 5e-7:
                    print(f'  pedido residual ≥ 0,5 µ: tick {p[1]} empresa {p[2]} pedido {float(p[3]):.3g} préstamo {p[4]} activa {p[5]}; '
                          f'préstamos {p[7]} (Σ {p[8]}), capital {p[9]} añadas ({p[10]} u.), ocf(t−1) {p[11]}')
