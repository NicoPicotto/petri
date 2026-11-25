"""Inventario de decisiones (pedido de Nico, 2026-11-16; docs/inventario-decisiones.md): por cada llamada a un helper de
decisions.ts en packages/engine/src/caiani/events.ts, la función que la contiene y los eventos del tick que llegan a ella
(grafo de llamadas por nombre dentro de events.ts, desde las funciones de cada evento de la tabla del V3).
Uso: python3 -I decision-sites.py  (desde reference/tools)"""
import re
import sys

SRC = '../../packages/engine/src/caiani/events.ts'
V3 = '../../packages/engine/test/caiani-v3.test.ts'
src = open(SRC, encoding='utf-8').read().split('\n')

funcs = {}  # nombre -> (inicio, fin)
order = []
for i, l in enumerate(src):
    m = re.match(r'^(?:export )?function ([A-Za-z0-9_]+)', l) or re.match(r'^(?:export )?const ([A-Za-z0-9_]+) = (?:\(|function)', l)
    if m:
        order.append((i, m.group(1)))
for k, (i, n) in enumerate(order):
    funcs[n] = (i, order[k + 1][0] if k + 1 < len(order) else len(src))

names = set(funcs)
calls = {}
for n, (a, b) in funcs.items():
    body = '\n'.join(src[a + 1:b])
    # llamadas y referencias (funciones pasadas como argumento)
    calls[n] = {c for c in re.findall(r'\b([A-Za-z0-9_]+)\b', body) if c in names and c != n}

v3 = open(V3, encoding='utf-8').read()
start = v3.index('const EVENTS')
end = v3.index('];', start)
table = v3[start:end]
ev_funcs = {}
for m in re.finditer(r'e: (\d+),([^{}]*?(?:\{[^{}]*\}[^{}]*?)?)\}', table):
    e = int(m.group(1))
    for f in re.findall(r'\b([A-Za-z0-9_]+)\(', m.group(2)) + re.findall(r'run: ([A-Za-z0-9_]+)\b', m.group(2)):
        if f in names:
            ev_funcs.setdefault(e, set()).add(f)
# 75: bloques de updateExpectations
for f in names:
    if f.startswith('updateExpectations'):
        ev_funcs.setdefault(75, set()).add(f)

def reach(f, seen):
    if f in seen:
        return
    seen.add(f)
    for c in calls.get(f, ()):
        reach(c, seen)

events_of = {}
for e, fs in ev_funcs.items():
    seen = set()
    for f in fs:
        reach(f, seen)
    for f in seen:
        events_of.setdefault(f, set()).add(e)

pat = re.compile(r'(?:^|[^.a-zA-Z_])(gt|ge|lt|record|rounding|flooring|ceiling)\(')
for n, (a, b) in sorted(funcs.items(), key=lambda x: x[1][0]):
    for i in range(a, b):
        l = src[i]
        if re.match(r'^\s*(\*|//)', l):
            continue
        m = pat.search(l)
        if m:
            evs = ','.join(str(e) for e in sorted(events_of.get(n, ())))
            site = re.search(r"\(\s*[`']([^`']*)[`']|\((SITE_[A-Z_]+)", l[m.start():])
            s = (site.group(1) or site.group(2)) if site else '?'
            print(f'{i + 1}\t{m.group(1)}\t{n}\t[{evs}]\t{s}')
