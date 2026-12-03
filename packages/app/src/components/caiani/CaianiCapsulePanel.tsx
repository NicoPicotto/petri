/** Panel de una cápsula del port: perilla (solo en B), grilla de hogares, indicadores, log de perillas y rendimiento. */
import type { CaianiKnobChange } from '@petri/engine/caiani';
import type { CaianiCoordinator, CapsuleView } from '../../capsule/caianiCoordinator';
import { HouseholdGrid } from './HouseholdGrid';

const KNOB_LABEL = 'Empleo público +20% financiado por el BC (G1 + F-b)';
const KNOB_HINT =
  'Empleo público 1.360 → 1.632 puestos, financiado con un adelanto del banco central al Tesoro por el gasto extra ' +
  '(extensión F-b; escenario B del criterio de la Fase 0 sobre el port). Solo de ida: no se puede apagar.';

function last<T>(xs: readonly T[]): T | undefined {
  return xs[xs.length - 1];
}

const num = (x: number | null | undefined, digits: number, unit = '') =>
  x === null || x === undefined || !Number.isFinite(x)
    ? '—'
    : `${x.toLocaleString('es-AR', { maximumFractionDigits: digits, minimumFractionDigits: digits })}${unit}`;

function median(xs: readonly number[]): number | null {
  if (xs.length === 0) return null;
  const s = [...xs].sort((a, b) => a - b);
  return s[s.length >> 1]!;
}

function Indicator({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="indicator" title={hint}>
      <span className="indicator-label">{label}</span>
      <span className="indicator-value">{value}</span>
    </div>
  );
}

function LogList({ log }: { log: CaianiKnobChange[] }) {
  if (log.length === 0) return <p className="muted">Sin cambios de perillas.</p>;
  return (
    <ol className="log">
      {log.map((e, i) => (
        <li key={i}>
          <span className="log-tick">antes del trimestre {e.tick}</span> {KNOB_LABEL}: {e.from ? 'encendida' : 'apagada'} →{' '}
          {e.to ? 'encendida' : 'apagada'}
        </li>
      ))}
    </ol>
  );
}

export function CaianiCapsulePanel({ view, coordinator }: { view: CapsuleView; coordinator: CaianiCoordinator }) {
  const s = view.series;
  const counts = [0, 0, 0];
  for (const x of view.status) counts[x] = (counts[x] ?? 0) + 1;
  const busy = coordinator.loading || coordinator.replayUntil !== null;
  const pending = view.log.find((e) => e.tick > view.tick);

  return (
    <section className={`capsule capsule-${view.id.toLowerCase()}`} aria-label={`Cápsula ${view.id}`}>
      <h2>
        <span className="capsule-swatch" aria-hidden /> Cápsula {view.id}
        <span className="muted capsule-subtitle">{view.id === 'A' ? ' — base de Caiani' : ' — con la perilla de la Fase 0'}</span>
      </h2>

      {view.id === 'B' && (
        <div className="knobs">
          <button
            className="knob-switch"
            data-testid="knob-B"
            disabled={busy || view.knobs.phase0Stimulus}
            title={KNOB_HINT}
            onClick={() => void coordinator.setKnob('B')}
          >
            {view.knobs.phase0Stimulus ? `✓ ${KNOB_LABEL}` : `Encender: ${KNOB_LABEL}`}
          </button>
          {pending && <span className="muted"> se aplica antes del trimestre {pending.tick}</span>}
        </div>
      )}

      <div className="grid-block">
        <HouseholdGrid status={view.status} />
        <div className="grid-legend">
          <span className="legend-keys">
            <i className="key key-employed" /> empleado privado ({counts[1]}) <i className="key key-public" /> empleado público ({counts[2]}){' '}
            <i className="key key-unemployed" /> desocupado ({counts[0]})
          </span>
        </div>
      </div>

      <div className="indicators">
        <Indicator label="Inflación interanual" value={num(last(s.inflationYoY), 2, ' %')} hint="100 × (P_t / P_t−4 − 1), P = precio medio de los bienes de consumo (cAvPrice)" />
        <Indicator label="Desempleo" value={num(last(s.unemployment), 1, ' %')} />
        <Indicator label="Salario real" value={num(last(s.realWage), 3)} hint="Salario medio de los ocupados / precio medio de consumo (unidades de Caiani / cAvPrice)" />
        <Indicator label="PBI real" value={num(last(s.realGDP), 0)} hint="Ventas reales + inversión real de las empresas de consumo (unidades reales de Caiani), como analyze_baseline.py" />
      </div>

      <details className="log-block" open>
        <summary>Log de perillas ({view.log.length})</summary>
        <LogList log={view.log} />
      </details>

      <p className="muted perf" data-testid={`perf-${view.id}`}>
        Rendimiento: {num(last(view.tickMs), 0, ' ms')} el último trimestre, mediana {num(median(view.tickMs), 0, ' ms')} ({view.tickMs.length}{' '}
        trimestres); carga del estado precalentado {num(view.loadMs, 0, ' ms')}
      </p>
    </section>
  );
}
