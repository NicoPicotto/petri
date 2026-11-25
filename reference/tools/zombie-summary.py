"""Empresas zombis con pedido residual de crédito (evento 10), por empresa, desde la vigilancia de 34–37 (reserves.tsv,
oracle.ReservesWatch; corridas p3-rsv-s<semilla>, 400 trimestres). Pedido de Nico, 2026-11-16.

Uso: python3 -I zombie-summary.py <dir de corridas> <semilla> [<semilla> ...]

Por semilla y por empresa: tipo (consumo 8133–8232, capital 8233–8252), primer y último trimestre con pedido residual,
cuántos trimestres (y si son seguidos), rango del pedido, préstamos del mercado a ese pedido (cuántos la dejan activa,
cuántos abren un depósito nuevo, monto máximo) y préstamos de verdad (≥ 1e-6) posteriores, con su monto.
Además: zombis activas por trimestre (para la ventana de V4, trimestres 301–400) y mezclas de vendedores de más.
"""
import os, sys
from collections import defaultdict


def kind(firm):
    return 'cons' if 8133 <= firm <= 8232 else ('cap' if 8233 <= firm <= 8252 else '?')


base = sys.argv[1]
allrows = []
for seed in sys.argv[2:]:
    path = os.path.join(base, f'p3-rsv-s{seed}', 'reserves.tsv')
    resid = defaultdict(list)    # empresa -> [(tick, pedido)]
    loans = defaultdict(list)    # empresa -> [(tick, monto, activa, depNuevo)]
    real = defaultdict(list)     # empresa -> [(tick, monto, tickDelResiduo)]
    lastTick = 0
    with open(path) as f:
        for line in f:
            p = line.rstrip('\n').split('\t')
            if p[0] == 'mkt':
                lastTick = max(lastTick, int(p[1]))
            elif p[0] == 'resid':
                resid[int(p[2])].append((int(p[1]), float(p[3])))
            elif p[0] == 'resloan':
                loans[int(p[2])].append((int(p[1]), float(p[4]), p[5] == 'true', p[6] == 'true'))
            elif p[0] == 'realloan':
                real[int(p[2])].append((int(p[1]), float(p[3]), int(p[4])))
    print(f'=== semilla {seed} (último trimestre {lastTick}): {len(resid)} empresas con pedido residual')
    print('  empresa tipo  desde hasta  trim seguidos  pedido máx      pedido mín      préstamos activa depNuevo montoMáx  de-verdad')
    for firm in sorted(resid, key=lambda k: resid[k][0][0]):
        r = resid[firm]
        ticks = [t for t, _ in r]
        contiguous = ticks == list(range(ticks[0], ticks[-1] + 1))
        l = loans[firm]
        rl = real[firm]
        print(f'  {firm}    {kind(firm):4}  {ticks[0]:5} {ticks[-1]:5} {len(ticks):5} {"sí" if contiguous else "NO":8} '
              f'{max(v for _, v in r):.3e}       {min(v for _, v in r):.3e}       {len(l):5}    {sum(a for _, _, a, _ in l):5} '
              f'{sum(d for _, _, _, d in l):5}    {max((m for _, m, _, _ in l), default=0):.3g}       '
              f'{len(rl)}' + (f' {[(t, round(m, 4), tr) for t, m, tr in rl][:5]}' if rl else ''))
        allrows.append((seed, firm, ticks[0], len(ticks), contiguous, len(rl)))
    active = defaultdict(int)
    for firm, r in resid.items():
        for t, _ in r:
            active[t] += 1
    w = [active.get(t, 0) for t in range(301, 401)]
    print(f'  zombis por trimestre: tick 260 {active.get(260, 0)}, 300 {active.get(300, 0)}, 350 {active.get(350, 0)}, '
          f'400 {active.get(400, 0)}; ventana de V4 (301–400): media {sum(w) / 100:.1f}, máx {max(w)}, '
          f'mezclas de más en la ventana {sum(w)}')
print()
print(f'Total: {len(allrows)} empresas; primer trimestre {min(r[2] for r in allrows)}; '
      f'todas seguidas: {all(r[4] for r in allrows)}; préstamos de verdad: {sum(r[5] for r in allrows)}')
