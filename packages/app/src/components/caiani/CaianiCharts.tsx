/** Gráficos A vs. B superpuestos (uPlot), uno por indicador, con la unidad en el título. Eje x: trimestre (ronda de JMAB). */
import { useEffect, useRef } from 'react';
import uPlot from 'uplot';
import 'uplot/dist/uPlot.min.css';
import type { CapsuleView, Series } from '../../capsule/caianiCoordinator';

interface ChartSpec {
  title: string;
  pick: (s: Series) => (number | null)[];
  digits: number;
}

const CHARTS: ChartSpec[] = [
  { title: 'Inflación interanual de bienes de consumo (%)', pick: (s) => s.inflationYoY, digits: 2 },
  { title: 'Desempleo (%)', pick: (s) => s.unemployment, digits: 1 },
  { title: 'Salario real (salario medio de los ocupados / precio medio de consumo)', pick: (s) => s.realWage, digits: 3 },
  { title: 'PBI real (unidades reales de Caiani)', pick: (s) => s.realGDP, digits: 0 },
];

function cssVar(name: string): string {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}

const fmt = (digits: number) => (v: number) => v.toLocaleString('es-AR', { maximumFractionDigits: digits, minimumFractionDigits: digits });

function Chart({ spec, a, b, version }: { spec: ChartSpec; a: CapsuleView; b: CapsuleView; version: number }) {
  const container = useRef<HTMLDivElement>(null);
  const plot = useRef<uPlot | null>(null);

  const data = (): uPlot.AlignedData => {
    const n = Math.min(a.series.tick.length, b.series.tick.length);
    return [a.series.tick.slice(0, n), spec.pick(a.series).slice(0, n), spec.pick(b.series).slice(0, n)];
  };

  useEffect(() => {
    const el = container.current;
    if (!el) return;
    const f = fmt(spec.digits);
    const axis = { stroke: cssVar('--text-muted'), grid: { stroke: cssVar('--grid') }, ticks: { stroke: cssVar('--grid') } };
    const opts: uPlot.Options = {
      width: el.clientWidth,
      height: 180,
      legend: { show: true },
      scales: { x: { time: false } },
      axes: [
        { ...axis, label: 'trimestre', values: (_u, vals) => vals.map((v) => String(v)) },
        { ...axis, size: 70, values: (_u, vals) => vals.map((v) => f(v)) },
      ],
      series: [
        { label: 'trimestre', value: (_u, v) => (v === null ? '—' : String(v)) },
        { label: 'A', stroke: cssVar('--capsule-a'), width: 1.5, value: (_u, v) => (v === null ? '—' : f(v)) },
        { label: 'B', stroke: cssVar('--capsule-b'), width: 1.5, value: (_u, v) => (v === null ? '—' : f(v)) },
      ],
    };
    plot.current = new uPlot(opts, data(), el);
    const resize = new ResizeObserver(() => plot.current?.setSize({ width: el.clientWidth, height: 180 }));
    resize.observe(el);
    return () => {
      resize.disconnect();
      plot.current?.destroy();
      plot.current = null;
    };
    // El gráfico se crea una vez; los datos se actualizan en el efecto de abajo.
  }, []);

  useEffect(() => {
    plot.current?.setData(data());
  }, [version]);

  return (
    <figure className="chart">
      <figcaption>{spec.title}</figcaption>
      <div ref={container} />
    </figure>
  );
}

export function CaianiCharts({ a, b, version }: { a: CapsuleView; b: CapsuleView; version: number }) {
  return (
    <section className="charts" aria-label="Gráficos A vs. B">
      {CHARTS.map((spec) => (
        <Chart key={spec.title} spec={spec} a={a} b={b} version={version} />
      ))}
    </section>
  );
}
