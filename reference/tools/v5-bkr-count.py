"""V5: depósito de hogar negativo en JMAB por escenario (vigilancia del 2026-11-23/24, pedido de Nico), eventos 20 y 21.

Lee bankruptcy.tsv (oracle.BankruptcyWatch; línea "bkr": 1 "bkr", 2 ronda, 3 evento, 4 empresa, ..., 9 aporte de los
dueños, 10 mínimo de los depósitos de hogares después del aporte, 11 cantidad de depósitos de hogares negativos en ese
momento, incluidos los de antes). Caso nuevo = una quiebra cuyo conteo (col. 11) sube respecto de la quiebra anterior del
mismo tick (o es > 0 en la primera quiebra del tick).

Por corrida:
- evento 20: alguna quiebra del evento 20 con conteo > 0. Es exacto: en JMAB ningún depósito de hogar negativo pasa del
  evento 24 (`Households.payTaxes`: con liquidez negativa, impuestos = min(impuestos, liquidez) = liquidez < 0 y el
  depósito queda en 0; el gobierno paga), así que todo negativo visto en el evento 20 nació en ese evento. En el 20 no
  hay cobros después del aporte (P4): es la medida comparable al corte del port ("queda negativo al cerrar el evento 20");
- evento 21, dentro del lote: alguna quiebra del evento 21 que sube el conteo respecto de la quiebra anterior del mismo
  tick.
Corrección (2026-11-24): la primera versión tomaba como caso nuevo solo una suba del conteo respecto de la quiebra
anterior de la corrida (de cualquier tick) y daba un "evento 21 que persiste" en γ2 = 0, s11, tick 222. Era un caso nuevo
del evento 20 del tick 223, no un negativo que sigue (el del 222 lo deja en 0 el evento 24). Los conteos por corrida del
evento 20 no cambian.

Uso: python3 -I v5-bkr-count.py <carpeta> [<carpeta> ...]   (cada carpeta: p3-bkr*/bankruptcy.tsv o p3-bkr-s*/...)
"""
import glob
import os
import sys


def scan(path):
    rows = []
    for line in open(path):
        r = line.rstrip('\n').split('\t')
        if r[0] == 'bkr':
            rows.append((int(r[1]), int(r[2]), r[3], float(r[9]), int(r[10])))
    ev20, ev21, cases = False, False, []
    prev, prev_tick = 0, None
    for rnd, ev, firm, mn, neg in rows:
        if rnd != prev_tick:
            prev, prev_tick = 0, rnd  # el evento 24 del tick anterior dejó todo en 0
        if ev == 20 and neg > 0 and neg > prev:
            ev20 = True
            cases.append((rnd, ev, firm, mn, neg))
        elif ev == 21 and neg > prev:
            ev21 = True
            cases.append((rnd, ev, firm, mn, neg))
        prev = neg
    return ev20, ev21, cases


def main():
    for root in sys.argv[1:]:
        files = sorted(glob.glob(os.path.join(root, 'p3-bkr*', 'bankruptcy.tsv')))
        n20 = n21 = 0
        detail = []
        for f in files:
            ev20, ev21, cases = scan(f)
            n20 += ev20
            n21 += ev21
            if cases:
                name = os.path.basename(os.path.dirname(f))
                cs = '; '.join(f'tick {c[0]} evento {c[1]} empresa {c[2]} mínimo {c[3]:.6g} negativos {c[4]}' for c in cases)
                detail.append(f'  {name}: {cs}')
        print(f'== {root}: {len(files)} corridas; evento 20: {n20}; evento 21 dentro del lote: {n21}')
        print('\n'.join(detail))


if __name__ == '__main__':
    main()
