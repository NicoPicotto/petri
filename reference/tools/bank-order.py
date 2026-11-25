"""Control sobre los volcados (pedido de Nico, 2026-11-15): qué eventos cambian el orden de la población de bancos.

Uso: python3 -I bank-order.py <dir de la corrida> <tick>
Recorre: principio del tick t -> después de cada evento 0..75 que esté volcado -> principio del tick t + 1 (si está).
Para cada paso compara populations[2] (bancos) y, de paso, las listas de compradores y vendedores de cada mercado
que tengan bancos. Informa si falta algún volcado de la secuencia (un paso sin volcado no se puede afirmar).
"""
import json, os, sys

import gzip as _gzip
import os as _os


def _dump_exists(p):
    """Volcado sin comprimir o .gz (volcados comprimidos, decisión de Nico, 2026-11-16)."""
    return _os.path.exists(p) or _os.path.exists(p + '.gz')


def _open_dump(p):
    return open(p) if _os.path.exists(p) else _gzip.open(p + '.gz', 'rt')


d, t = sys.argv[1], int(sys.argv[2])
st = os.path.join(d, 'state')


def meta(path):
    with _open_dump(path) as f:
        return json.loads(f.readline())['meta']


seq = [(f'principio del tick {t}', os.path.join(st, f'tick-{t}.jsonl'))]
missing = []
for e in range(76):
    p = os.path.join(st, f'tick-{t}-ev-{e}.jsonl')
    if _dump_exists(p):
        seq.append((f'evento {e}', p))
    else:
        missing.append(e)
nxt = os.path.join(st, f'tick-{t + 1}.jsonl')
if _dump_exists(nxt):
    seq.append((f'principio del tick {t + 1}', nxt))
print('volcados en la secuencia:', len(seq), '| eventos sin volcado:', missing or 'ninguno',
      '| principio del tick siguiente:', 'sí' if _dump_exists(nxt) else 'no')

prev_label, prev = seq[0][0], meta(seq[0][1])
banks = set(prev['populations'][2])
changes = []
for label, path in seq[1:]:
    m = meta(path)
    pa, pb = prev['populations'][2], m['populations'][2]
    if sorted(pa) != sorted(pb):
        print(f'  {prev_label} -> {label}: CAMBIA EL CONJUNTO de bancos')
    if pa != pb:
        changes.append(label)
        print(f'  {prev_label} -> {label}: cambia el orden de populations.banks')
    for k, (ma, mb) in enumerate(zip(prev['markets'], m['markets'])):
        for side in ('buyers', 'sellers'):
            la, lb = ma.get(side) or [], mb.get(side) or []
            if la != lb and (banks & set(la)):
                print(f'      {prev_label} -> {label}: mercado {k}, {side}: cambia el orden (lista con bancos)')
    prev_label, prev = label, m
print('pasos que cambian el orden de populations.banks:', changes or 'ninguno')
