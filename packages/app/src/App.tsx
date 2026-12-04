import { useEffect, useState, useSyncExternalStore } from 'react';
import { CaianiCoordinator } from './capsule/caianiCoordinator';
import { CaianiCapsulePanel } from './components/caiani/CaianiCapsulePanel';
import { CaianiCharts } from './components/caiani/CaianiCharts';
import { CaianiRunControls } from './components/caiani/CaianiRunControls';
import { parseCaianiRunFile } from './run/caianiRunFile';

function Lab({ coordinator }: { coordinator: CaianiCoordinator }) {
  const version = useSyncExternalStore(coordinator.subscribe, coordinator.getVersion);
  const { A, B } = coordinator.views;
  const v = coordinator.verification;

  return (
    <main>
      <CaianiRunControls coordinator={coordinator} />
      {coordinator.loading && !coordinator.error && <p className="banner">Cargando el estado precalentado (trimestre 200)…</p>}
      {coordinator.error && <p className="banner banner-error">Error en el motor: {coordinator.error}</p>}
      {v?.kind === 'verified' && (
        <p className="banner banner-ok" data-testid="verified">
          Reproducción verificada ✓ — hash A {v.hashes.A} · B {v.hashes.B}
        </p>
      )}
      {v?.kind === 'mismatch' && (
        <p className="banner banner-error" data-testid="mismatch">
          La reproducción no coincide: {v.detail}
        </p>
      )}
      <div className="capsules">
        <CaianiCapsulePanel view={A} coordinator={coordinator} />
        <CaianiCapsulePanel view={B} coordinator={coordinator} />
      </div>
      <CaianiCharts a={A} b={B} version={version} />
    </main>
  );
}

/**
 * Solo en desarrollo (verificación automática de P6, pasos 5 y 6): `window.__petri` expone el coordinador a los scripts
 * de prueba, y `?verify=<url del archivo de corrida>` lo importa al cargar; con `&report=<etiqueta>` manda el resultado al
 * servidor del arnés (vite.bench.config.ts), que lo guarda en reference/p0/runs/p6/bench/; con `&blank=1`, al terminar
 * va a about:blank (libera la memoria de la pestaña).
 */
async function devHooks(c: CaianiCoordinator): Promise<void> {
  if (c.disposed) return; // React en desarrollo monta dos veces: el primer coordinador se descarta.
  (window as unknown as { __petri: CaianiCoordinator }).__petri = c;
  const params = new URLSearchParams(location.search);
  const url = params.get('verify');
  if (!url || !c.start) return;
  const label = params.get('report');
  const started = Date.now();
  let result: Record<string, unknown>;
  try {
    const run = parseCaianiRunFile(await (await fetch(url)).json(), c.start);
    const v = await c.importRun(run);
    result = { verification: v, error: c.error, tickMs: { A: c.views.A.tickMs, B: c.views.B.tickMs }, wallMs: Date.now() - started };
  } catch (err) {
    result = { error: err instanceof Error ? err.message : String(err) };
  }
  if (label) {
    await fetch('/__p6-bench/result', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ label, userAgent: navigator.userAgent, ...result }),
    });
  }
  // blank=1: al terminar, about:blank (la pestaña libera la memoria de las cápsulas).
  if (params.get('blank') === '1') location.replace('about:blank');
}

export function App() {
  const [coordinator, setCoordinator] = useState<CaianiCoordinator | null>(null);

  useEffect(() => {
    const c = new CaianiCoordinator();
    setCoordinator(c);
    void c.reset().then(() => (import.meta.env.DEV ? devHooks(c) : undefined));
    return () => c.dispose();
  }, []);

  return coordinator ? <Lab coordinator={coordinator} /> : null;
}
