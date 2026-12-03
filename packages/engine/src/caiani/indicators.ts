/**
 * Indicadores de la app para el port (P6, aprobado por Nico el 2026-12-02). **Solo leen el estado** (no entran al hash) y se
 * calculan, como en `reference/tools/port-v4.test.ts`, con los reportes de `caianiReports` después del evento 37:
 * - `cAvPrice`: precio medio de los bienes de consumo (`cAvPrice1.csv`); la inflación interanual se calcula en la vista;
 * - `unemployment`: tasa de desempleo (cociente; `unemployment1.csv`);
 * - `avgWageEmployed`: salario medio de los ocupados (unidades de Caiani; el de `p5.csv`), y `realWage` = ese salario /
 *   `cAvPrice` (la medida de P5, plan-port-caiani.md, sec. 7);
 * - `realGDP`: Σ ventas reales + Σ inversión real × `kAvPrice` / `cAvPrice` de las empresas de consumo (unidades reales de
 *   Caiani), como `analyze_baseline.py` (`levels.realGDP`). Python suma con `np.nansum` (por pares): acá la suma es en
 *   orden, así que puede diferir en los últimos bits. Los NaN se saltean, como `nansum`.
 */
import type { CaianiReports } from './reports';
import type { CaianiState } from './state';

export interface CaianiIndicators {
  /** Trimestre (ronda de JMAB). */
  tick: number;
  cAvPrice: number;
  unemployment: number;
  avgWageEmployed: number;
  realWage: number;
  realGDP: number;
}

function nansum(xs: readonly number[]): number {
  let total = 0;
  for (const x of xs) if (!Number.isNaN(x)) total += x;
  return total;
}

export function caianiIndicators(s: CaianiState, r: CaianiReports): CaianiIndicators {
  let employed = 0;
  let wages = 0;
  for (const h of s.households) {
    if (h.employer !== null) {
      employed += 1;
      wages += h.wage;
    }
  }
  const avgWageEmployed = employed > 0 ? wages / employed : 0;
  const realGDP = nansum(r.cFirmsRealSales) + (nansum(r.cFirmsRealInvestment) * r.kAvPrice) / r.cAvPrice;
  return { tick: s.round, cAvPrice: r.cAvPrice, unemployment: r.unemployment, avgWageEmployed, realWage: avgWageEmployed / r.cAvPrice, realGDP };
}

/** Estado de un hogar en la grilla: desocupado, empleado privado (empresa de consumo o de capital) o empleado público. */
export const HOUSEHOLD_STATUS = { UNEMPLOYED: 0, PRIVATE: 1, PUBLIC: 2 } as const;

/** Escribe en `out` (un byte por hogar, en el orden de creación de `s.households`) el estado de cada hogar. */
export function householdStatus(s: CaianiState, out: Uint8Array): Uint8Array {
  if (out.length !== s.households.length) throw new Error(`householdStatus: ${out.length} lugares para ${s.households.length} hogares`);
  const gov = s.government.id;
  s.households.forEach((h, i) => {
    out[i] = h.employer === null ? HOUSEHOLD_STATUS.UNEMPLOYED : h.employer === gov ? HOUSEHOLD_STATUS.PUBLIC : HOUSEHOLD_STATUS.PRIVATE;
  });
  return out;
}
