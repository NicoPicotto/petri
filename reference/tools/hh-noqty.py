"""Hogares sin bienes de consumo (cantidad total 0) al llegar el bloque de hogares del evento 75 (volcado
tick-T-ev-75-in-4-HouseholdsWithDole.jsonl). Rama de Households.updateExpectations (215–229): con cantidad 0 la
observación del precio es la expectativa vigente. Uso: python3 -I hh-noqty.py <volcado> [...]"""
import json, sys
import gzip as _gzip
import os as _os


def _dump_exists(p):
    """Volcado sin comprimir o .gz (volcados comprimidos, decisión de Nico, 2026-11-16)."""
    return _os.path.exists(p) or _os.path.exists(p + '.gz')


def _open_dump(p):
    return open(p) if _os.path.exists(p) else _gzip.open(p + '.gz', 'rt')


for path in sys.argv[1:]:
    n = zero = 0
    with _open_dump(path) as f:
        meta = json.loads(f.readline())['meta']
        hh = set(meta['populations'][3])
        for line in f:
            o = json.loads(line)
            if o['id'] not in hh:
                continue
            n += 1
            sm = o['agent']['SimpleAbstractAgent.stockMatrix'][0]
            qty = 0
            for lst in sm:
                for it in lst:
                    if isinstance(it, dict) and 'ConsumptionGood' in str(it.get('@class', '')):
                        qty += int(it['AbstractItem.quantity'])
            zero += qty == 0
    print(f'{path.split("/")[-3]}: {n} hogares, {zero} sin bienes de consumo')
