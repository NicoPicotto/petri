"""¿Los valores publicados (Summary Baseline) caen dentro de la variación esperable de la media de un lote?

Uso: python3 -I compare_published.py <resumen.json de analyze_baseline.py>

Razonamiento:
- El filtro HP es lineal, así que "Average Trend" (promedio en la ventana del promedio entre réplicas de la
  tendencia) es igual al promedio entre réplicas de m_i = promedio de la tendencia de la réplica i en la
  ventana. Las réplicas son independientes, así que la media publicada de un lote de N_pub réplicas es una
  media de N_pub valores m_i.
- Si el .jar y la configuración son los mismos, publicado − nuestra media tiene esperanza 0 y desvío
  s * sqrt(1/n + 1/N_pub), con s el desvío entre nuestras n réplicas. Se informa z = diferencia / ese desvío,
  el p-valor bilateral con la t de Student (n − 1 grados de libertad) y el intervalo de predicción al 95%
  para la media de un lote de N_pub réplicas.
- N_pub: 25 (lanzador, baseline.prop) y 100 (lo que dice la sec. 5 del paper). Con 100 el intervalo es
  más angosto.
- Chequeo sin supuestos: cuántas de nuestras réplicas individuales quedan por debajo del valor publicado.
"""
import json
import math
import sys

PUBLISHED = {  # Summary Tables Quasi-SS.xlsx, hoja "Summary Baseline", fila "Average Trend"
    "realGDP": 36760.0,  # 3.676e+04 (4 cifras en la extracción)
    "unemp": 0.0784,
    "realinv": 6962.0,
    "realcons": 29790.0,  # 2.979e+04
    "inflationC%": 0.4245,
    "inflationK%": 0.4607,
    "netIncomeGrowth": 0.4231,
    "leverageB": 5.049,
    "leverageC": 0.7456,
}


def t_cdf(t, df):
    # Función de distribución de la t de Student por la beta incompleta regularizada (fracción continua).
    x = df / (df + t * t)
    a, b = df / 2.0, 0.5
    ib = betainc(a, b, x)
    return 1 - 0.5 * ib if t > 0 else 0.5 * ib


def betainc(a, b, x):
    if x <= 0:
        return 0.0
    if x >= 1:
        return 1.0
    lbeta = math.lgamma(a + b) - math.lgamma(a) - math.lgamma(b) + a * math.log(x) + b * math.log(1 - x)
    if x < (a + 1) / (a + b + 2):
        return math.exp(lbeta) * cf(a, b, x) / a
    return 1 - math.exp(lbeta) * cf(b, a, 1 - x) / b


def cf(a, b, x, it=300, eps=1e-14):
    qab, qap, qam = a + b, a + 1, a - 1
    c, d = 1.0, 1 - qab * x / qap
    d = 1 / (d if abs(d) > 1e-300 else 1e-300)
    h = d
    for m in range(1, it):
        m2 = 2 * m
        aa = m * (b - m) * x / ((qam + m2) * (a + m2))
        d = 1 + aa * d; d = 1 / (d if abs(d) > 1e-300 else 1e-300)
        c = 1 + aa / c if abs(c) > 1e-300 else 1e300
        h *= d * c
        aa = -(a + m) * (qab + m) * x / ((a + m2) * (qap + m2))
        d = 1 + aa * d; d = 1 / (d if abs(d) > 1e-300 else 1e-300)
        c = 1 + aa / c if abs(c) > 1e-300 else 1e300
        de = d * c
        h *= de
        if abs(de - 1) < eps:
            break
    return h


def t_quantile(p, df):
    lo, hi = 0.0, 50.0
    for _ in range(200):
        mid = (lo + hi) / 2
        if t_cdf(mid, df) < p:
            lo = mid
        else:
            hi = mid
    return (lo + hi) / 2


def main():
    res = json.load(open(sys.argv[1]))
    per_run = res["per_run"]
    n = len(per_run)
    print(f"réplicas usadas: {n}; caídas (desempleo > 0,8): {len(res['crashed'])} {res['crashed']}")
    tq = t_quantile(0.975, n - 1)
    for c, pub in PUBLISHED.items():
        v = [per_run[r][c] for r in per_run]
        mean = sum(v) / n
        s = math.sqrt(sum((x - mean) ** 2 for x in v) / (n - 1))
        below = sum(1 for x in v if x < pub)
        print(f"\n{c}: publicado {pub:g} | nuestra media {mean:.4f} | desvío entre réplicas {s:.4f} "
              f"| réplicas por debajo del publicado: {below}/{n} (mín {min(v):.4f}, máx {max(v):.4f})")
        for npub in (25, 100):
            se = s * math.sqrt(1 / n + 1 / npub)
            z = (pub - mean) / se
            p = 2 * (1 - t_cdf(abs(z), n - 1))
            lo, hi = mean - tq * se, mean + tq * se
            verdict = "dentro" if lo <= pub <= hi else "AFUERA"
            print(f"   lote de {npub:3d}: IP95% de su media [{lo:.4f}, {hi:.4f}]  z = {z:+.2f}  p = {p:.2g}  -> {verdict}")


if __name__ == "__main__":
    main()
