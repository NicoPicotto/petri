/**
 * Servidor del arnés de medición de P6 (paso 3): la configuración de la app más un punto de entrada para que la página
 * (bench.html) guarde sus marcas y resultados en reference/p0/runs/p6/bench/. Solo para `vite` en desarrollo; no cambia la
 * app. Correr: pnpm --filter @petri/app bench (puerto 5174).
 */
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { defineConfig, mergeConfig, type Plugin } from 'vite';
import base from './vite.config';

const OUT = fileURLToPath(new URL('../../reference/p0/runs/p6/bench/', import.meta.url));

function benchResults(): Plugin {
  return {
    name: 'p6-bench-results',
    configureServer(server) {
      server.middlewares.use('/__p6-bench', (req, res) => {
        let body = '';
        req.on('data', (c: Buffer) => (body += c.toString('utf8')));
        req.on('end', () => {
          mkdirSync(OUT, { recursive: true });
          // Hora del servidor (ms desde 1970): el mismo reloj que el muestreo de memoria de los scripts.
          const at = Date.now();
          const data = JSON.parse(body) as { label?: string };
          const label = (data.label ?? 'manual').replace(/[^\w.-]/g, '_');
          if (req.url === '/mark') appendFileSync(`${OUT}${label}-marks.jsonl`, JSON.stringify({ ...data, serverMs: at }) + '\n');
          else writeFileSync(`${OUT}${label}-result.json`, JSON.stringify({ ...data, serverMs: at }, null, 1));
          res.end('ok');
        });
      });
    },
  };
}

export default mergeConfig(base, defineConfig({ plugins: [benchResults()], server: { port: 5174, strictPort: true } }));
