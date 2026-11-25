"""Ramas del evento 25 (dividendos) en un volcado del evento 24: por empresa, ganancia después de impuestos,
primer depósito y qué rama toma FixedShareOfProfitsToPopulationAsShareOfWealthDividends.payDividends.
Uso: python3 -I ev25-branches.py tick-T-ev-24.jsonl T"""
import json, sys
import gzip as _gzip
import os as _os


def _dump_exists(p):
    """Volcado sin comprimir o .gz (volcados comprimidos, decisión de Nico, 2026-11-16)."""
    return _os.path.exists(p) or _os.path.exists(p + '.gz')


def _open_dump(p):
    return open(p) if _os.path.exists(p) else _gzip.open(p + '.gz', 'rt')


path, t = sys.argv[1], sys.argv[2]
with _open_dump(path) as f:
    meta = json.loads(f.readline())
    agents = [json.loads(l)['agent'] for l in f]
counts = {}
for a in agents:
    if 'AbstractFirm.dividends' not in a: continue
    share = 0.9
    p = a['SimpleAbstractAgent.passedValues'].get('4', {}).get('passedValues', {}).get(t)
    deps = a['SimpleAbstractAgent.stockMatrix'][0][1]
    dep = deps[0]['AbstractItem.value'] if deps else None
    if a['SimpleAbstractAgent.defaulted']: k = 'quebrada'
    elif p is None or p <= 0: k = 'sin ganancia'
    elif not dep > p * share: k = 'depósito <= dividendos (no paga)'
    elif p > dep: k = 'ganancia recortada al depósito'
    else: k = 'paga'
    counts[k] = counts.get(k, 0) + 1
print(t, counts)
