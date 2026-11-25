"""Trayectoria del depósito de los hogares que JMAB deja negativo después del aporte de los dueños (P4, 2026-11-18).
Lee los volcados de una corrida del oráculo con DUMP_EVENTS alrededor del caso (p4-neg-s<semilla>) y, para cada hogar con
algún depósito < 0 en algún volcado, imprime evento a evento: saldo de cada depósito (banco), efectivo, bienes de consumo
(valor), depositAmount, cashAmount, demand, ingresos (interestsReceived, dividendsReceived), salario y empleador.
Uso: python3 -I neg-deposit-jmab.py <carpeta de la corrida>
"""
import glob, gzip, json, os, re, sys

d = sys.argv[1]
files = glob.glob(os.path.join(d, 'state', 'tick-*-ev-*.jsonl.gz'))
key = lambda f: tuple(int(x) for x in re.search(r'tick-(\d+)-ev-(\d+)', f).groups())
files.sort(key=key)
snap = {}
for f in files:
    hh = {}
    for line in gzip.open(f, 'rt'):
        l = json.loads(line)
        if l.get('pop') != 3:
            continue
        a = l['agent']
        sm = a['SimpleAbstractAgent.stockMatrix'][0]
        deps = [(it['AbstractItem.value'], it['AbstractItem.liabilityHolder'].get('@agent')) for it in sm[1]]
        hh[l['id']] = dict(deps=deps, cash=sum(it['AbstractItem.value'] for it in sm[0]),
                           goods=sum(it['AbstractItem.value'] for it in sm[2]),
                           depAmt=a['Households.depositAmount'], cashAmt=a['Households.cashAmount'], demand=a['Households.demand'],
                           intr=a['Households.interestsReceived'], div=a['Households.dividendsReceived'],
                           wage=a['AbstractHousehold.wage'], emp=(a['AbstractHousehold.employer'] or {}).get('@agent'))
    snap[key(f)] = hh
neg = sorted({h for s in snap.values() for h, v in s.items() if any(x < 0 for x, _ in v['deps'])})
print(f'hogares con depósito negativo en algún volcado: {neg}')
for h in neg:
    print(f'== hogar {h}')
    for k in sorted(snap):
        v = snap[k].get(h)
        if v is None:
            continue
        print(f'  tick {k[0]} ev {k[1]:>2}: dep {[(round(x, 6), b) for x, b in v["deps"]]} cash {v["cash"]:.6f} bienes {v["goods"]:.4f} '
              f'depAmt {v["depAmt"]:.6f} cashAmt {v["cashAmt"]:.6f} demand {v["demand"]:.6f} int {v["intr"]:.6f} div {v["div"]:.6f} '
              f'salario {v["wage"]:.4f} empleador {v["emp"]}')
