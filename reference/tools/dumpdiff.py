"""Diff de dos volcados del oráculo: por población, qué campos cambian, en cuántos agentes, un ejemplo.
Uso: python3 -I dumpdiff.py antes.jsonl despues.jsonl [max_ejemplos]
Ignora los @oid (se renumeran en cada volcado)."""
import json, re, sys
from collections import defaultdict

import gzip as _gzip
import os as _os


def _dump_exists(p):
    """Volcado sin comprimir o .gz (volcados comprimidos, decisión de Nico, 2026-11-16)."""
    return _os.path.exists(p) or _os.path.exists(p + '.gz')


def _open_dump(p):
    return open(p) if _os.path.exists(p) else _gzip.open(p + '.gz', 'rt')


def flat(x, p, out):
    if isinstance(x, dict):
        for k, v in x.items():
            if k == '@oid':
                continue
            flat(v, p + '.' + k, out)
    elif isinstance(x, list):
        out[p + '#len'] = len(x)
        for i, v in enumerate(x):
            flat(v, p + '[' + str(i) + ']', out)
    else:
        out[p] = x

def load(path):
    meta = None
    agents = {}
    with _open_dump(path) as f:
        for line in f:
            j = json.loads(line)
            if 'meta' in j:
                meta = j['meta']
            else:
                agents[j['id']] = (j['pop'], j['agent'])
    return meta, agents

a_meta, a = load(sys.argv[1])
b_meta, b = load(sys.argv[2])
nex = int(sys.argv[3]) if len(sys.argv) > 3 else 1
for key in ['populations', 'markets', 'aggregate']:
    fa, fb = {}, {}
    flat(a_meta.get(key), key, fa)
    flat(b_meta.get(key), key, fb)
    ch = [k for k in set(fa) | set(fb) if fa.get(k) != fb.get(k)]
    if ch:
        groups = defaultdict(list)
        for k in ch:
            groups[re.sub(r'\[\d+\]', '[#]', k)].append(k)
        for g, ks in sorted(groups.items()):
            k = ks[0]
            print(f'meta {g}: {len(ks)} cambios; ej {k}: {fa.get(k)} -> {fb.get(k)}')
res = defaultdict(lambda: defaultdict(list))
for aid in sorted(set(a) | set(b)):
    if aid not in a or aid not in b:
        print('agente solo en uno:', aid)
        continue
    pop, ja = a[aid]
    _, jb = b[aid]
    fa, fb = {}, {}
    flat(ja, '', fa)
    flat(jb, '', fb)
    for k in set(fa) | set(fb):
        va, vb = fa.get(k, '<falta>'), fb.get(k, '<falta>')
        if va != vb:
            g = re.sub(r'\[\d+\]', '[#]', k)
            res[pop][g].append((aid, k, va, vb))
for pop in sorted(res):
    print(f'== población {pop}')
    for g, lst in sorted(res[pop].items()):
        ags = len({x[0] for x in lst})
        print(f'  {g}: {ags} agentes, {len(lst)} valores')
        for ex in lst[:nex]:
            print(f'      ej agente {ex[0]} {ex[1]}: {ex[2]} -> {ex[3]}')
