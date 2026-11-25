"""Resumen de la vigilancia de los eventos 33–37 y del pedido residual de crédito (reserves.tsv, oracle.ReservesWatch).

Uso: python3 -I rsv-summary.py <dir de corridas> <semilla> [<semilla> ...]   (corridas p3-rsv-s<semilla>)
Por semilla:
- evento 33: trimestres con algún banco activo en MKT_ADVANCES al llegar (y el máximo);
- evento 35: llamadas del mecanismo; bancos sin emisión, racionados, con reservas insuficientes;
- evento 36: pedidos de Basilea positivos (bancos × trimestres), trimestres con alguno, monto máximo;
- evento 37: trimestres con el mercado abierto; bancos activos después del mercado; adelantos del mecanismo (33 y 37),
  sin cuenta de reservas, con pedido ≤ 0;
- evento 10: pedidos residuales (0 < pedido < 1e-6) por trimestre, empresas distintas, préstamos del mercado a un pedido
  residual (cuántos dejan a la empresa activa y cuántos abren un depósito nuevo), y préstamos de verdad posteriores a una
  empresa con un residuo (trimestres desde el residuo).
"""
import os, sys
from collections import Counter, defaultdict

base = sys.argv[1]
for seed in sys.argv[2:]:
    path = os.path.join(base, f'p3-rsv-s{seed}', 'reserves.tsv')
    rows = defaultdict(list)
    with open(path) as f:
        for line in f:
            p = line.rstrip('\n').split('\t')
            rows[p[0]].append(p[1:])
    mkt = rows['mkt']
    m33 = [r for r in mkt if r[1] == '33']
    m37 = [r for r in mkt if r[1] == '37']
    ticks = len(m33)
    print(f'=== semilla {seed}: {ticks} trimestres con el evento 33, {len(m37)} con el 37')
    print(f'  33: trimestres con bancos activos al llegar: {sum(1 for r in m33 if int(r[2]) > 0)} (máximo {max((int(r[2]) for r in m33), default=0)})')
    b35 = rows['bond35']
    print(f'  35: llamadas {len(b35)}; sin emisión {sum(r[3] == "true" for r in b35)}; racionados {sum(r[5] == "true" for r in b35)}; '
          f'reservas insuficientes {sum(r[6] == "true" for r in b35)}')
    bas = rows['basel']
    print(f'  36: pedidos de Basilea positivos (bancos × trimestres) {len(bas)}; trimestres con alguno {len({r[0] for r in bas})}; '
          f'máximo {max((float(r[2]) for r in bas), default=0):.4g}' + (f'; casos {[(int(r[0]), int(r[1]), round(float(r[2]), 2)) for r in bas][:12]}' if bas else ''))
    rm = rows['resmech']
    print(f'  37: trimestres con el mercado abierto {sum(1 for r in m37 if int(r[2]) > 0)}; con bancos activos después {sum(1 for r in m37 if int(r[3]) > 0)}; '
          f'adelantos del mecanismo {len(rm)} (en el 33: {sum(1 for r in m33 if int(r[2]) > 0)}); sin cuenta de reservas {sum(r[3] == "true" for r in rm)}; '
          f'pedido ≤ 0 {sum(r[4] == "true" for r in rm)}')
    res = rows['resid']
    rl = rows['resloan']
    real = rows['realloan']
    firms = Counter(r[1] for r in res)
    print(f'  10: pedidos residuales {len(res)} en {len({r[0] for r in res})} trimestres; empresas distintas {len(firms)} {dict(firms.most_common(5))}')
    print(f'      préstamos a un pedido residual {len(rl)}: dejan a la empresa activa {sum(r[4] == "true" for r in rl)}; abren un depósito nuevo '
          f'{sum(r[5] == "true" for r in rl)}; monto máximo {max((float(r[3]) for r in rl), default=0):.3g}')
    gaps = Counter(int(r[0]) - int(r[3]) for r in real)
    print(f'      préstamos de verdad después a una empresa con residuo: {len(real)}; trimestres desde el residuo {dict(sorted(gaps.items())[:10])}'
          + (f'; primeros {[(int(r[0]), int(r[1]), round(float(r[2]), 2), int(r[3])) for r in real][:6]}' if real else ''))
