"""Muestreo de memoria para el arnés de P6 (paso 3): cada 0,25 s, la memoria residente de los procesos cuyo comando contiene
PATRÓN (`ps -axo pid=,rss=,command=`). Escribe en SALIDA una línea por proceso y muestra: ms desde 1970, pid, RSS (KiB).
Corre hasta que lo matan. Uso: python3 -I p6-mem-sampler.py PATRÓN SALIDA"""
import subprocess
import sys
import time

pattern, out = sys.argv[1], sys.argv[2]
with open(out, "w") as f:
    f.write("ms desde 1970\tpid\tRSS (KiB)\n")
    while True:
        now = int(time.time() * 1000)
        ps = subprocess.run(["ps", "-axo", "pid=,rss=,command="], capture_output=True, text=True).stdout
        for line in ps.splitlines():
            if pattern in line and "p6-mem-sampler" not in line:
                pid, rss = line.split()[:2]
                f.write(f"{now}\t{pid}\t{rss}\n")
        f.flush()
        time.sleep(0.25)
