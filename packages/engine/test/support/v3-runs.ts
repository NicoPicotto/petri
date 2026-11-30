/**
 * Corridas de referencia del V3 (semilla 12345 salvo las indicadas): volcados al principio del tick y después de los eventos
 * 0–37 (y 74, 75), el registro de sorteos y de decisiones del oráculo, y los CSV de los reportes del .jar (`data/`). Las usan
 * caiani-v3.test.ts y caiani-reports-v3.test.ts. Movidas acá desde caiani-v3.test.ts el 2026-11-17 (sin cambios).
 */
import type { RuleParams } from '../../src/caiani';

/**
 * γ2 = 0 (escenario `g2-0` de V5: `consumptionInvestmentStrategy.capacityWeight` = 0, línea 2127 del `modelFile.xml` del
 * lanzador; en el port, `investmentCapacityWeight`, como `reference/tools/v5_scenario.py --port g2-0`). El V3 verifica que el
 * XML de la corrida del oráculo tenga ese valor (`XML_PROPERTY` en caiani-v3.test.ts).
 */
export const RULES_G2_0: Partial<RuleParams> = { investmentCapacityWeight: 0 };

/** Una corrida de referencia del V3 (ver `ALL_RUNS`). */
export interface V3Run {
  run: string;
  tick: number;
  /** Solo el suelto de esos eventos. */
  only?: readonly number[];
  /**
   * Suelto de los eventos `from`–`to` y encadenado desde el principio del tick hasta `to` (comparando después de cada evento).
   * Lo usan las corridas `p5-neg-g20-s*` (pedido de Nico, 2026-11-25: eventos 20–24, y 0–37 en s11).
   */
  range?: { from: number; to: number };
  /** Reglas de la corrida, sobre las del base (escenarios de V5). */
  rules?: Partial<RuleParams>;
  /**
   * Eventos fuera de la comparación punto a punto (limitación documentada, no una tolerancia; decisión de Nico, 2026-11-25):
   * ni su suelto ni el encadenado desde ese evento (que hereda su diferencia); el control de las anotaciones tampoco los
   * corre. Cada uno con su motivo en `why`.
   */
  excluded?: { events: readonly number[]; why: string };
}

/**
 * Evento 21 de s6 y s29: limitación documentada (decisión de Nico, 2026-11-25, opción 2; reglas-caiani.md, sec. 19,
 * "Limitación del V3: aportes mal condicionados"). El aporte del último hogar (57,6 y 70,6 unidades; mecanismo 1) es
 * D·w/W·lᵢ/Λ con Λ = 3,1 µ y 1,2 µ, un residuo: número de condición a/Λ ~ 2·10⁷ y 6·10⁷; en s29, además, la empresa 8231
 * cruza Λ = 0. Con los `double` de JMAB el port da los mismos aportes a 52–55 µ (orden de las sumas;
 * `reference/tools/neg-bailout-v3-diag.test.ts`). El resto de esas corridas se verifica como siempre.
 */
const EXCLUDED_21 = { events: [21], why: 'aporte mal condicionado (Λ residual de 1–3 µ, a/Λ ~ 10⁷): limitación documentada' } as const;

/** Corridas de referencia: volcados al principio del tick y después de los eventos 0–37 (semilla 12345 salvo la 293). */
export const ALL_RUNS: V3Run[] = [
  { run: 'p3-t1', tick: 1 },
  { run: 'p3-t50', tick: 50 },
  // Una quiebra por deuda en el evento 20 (empresa 8168) y cuatro por salarios en el 21.
  { run: 'p3-t81', tick: 81 },
  // Quiebras con dos depósitos: 8164 y 8182 en el evento 20; 8159 en el 21 (aporte de los dueños = toda la pérdida).
  // Ejercita el techo sobre el neto (evento 19: depósito que cobra y paga todo) y el aporte negativo (evento 20:
  // la pérdida total de 8164 cruza 0 en el último hogar). reglas-caiani.md, sec. 18 y 19.
  { run: 'p3-t108', tick: 108 },
  // Semilla 102: el único adelanto del BC con saldo en el tick 292 (banco 8256, 994,90) se paga en el evento 23.
  // Evento 10: la empresa 8204 pide 6,6·10⁻¹⁴ de crédito (residuo de JMAB); en µ es 0 y el port la desactiva: decisión
  // frágil dada vuelta, informada y no falla; el encadenado se corta ahí (reglas-caiani.md, sec. 22).
  { run: 'p3-s102-t293', tick: 293 },
  // Primer episodio del depósito de una quiebra que la empresa sigue usando: 8164 quiebra con dos depósitos en el
  // evento 21 y en el 27 elige el banco del segundo, que quedó fuera de la lista del banco (reglas-caiani.md, sec. 19).
  { run: 'p3-t128', tick: 128 },
  // Quiebra de un banco (evento 28): 8259, con préstamos (reglas-caiani.md, sec. 27).
  { run: 'p3-t133', tick: 133 },
  // Semilla 102, en la racha de 8258 (ticks 297–314): quiebra todos los trimestres sin préstamos y el rescate la deja en
  // patrimonio 0 (reglas-caiani.md, sec. 27).
  { run: 'p3-s102-t300', tick: 300 },
  // Quiebra de un banco con el encadenado completo hasta el evento 28 (candidatas, 2026-11-14): 8255 en el 146 y 8253
  // en el 161 (semilla 12345).
  { run: 'p3-t146', tick: 146 },
  { run: 'p3-t161', tick: 161 },
  // Semilla 102, tick 292: el único tick conocido con un pedido de adelantos de Basilea positivo (banco 8256, 994,90,
  // evento 36) y el mercado del evento 37 abierto (reglas-caiani.md, sec. 29 y 35). Volcados 0–37, 74 y 75 y el
  // principio del tick 293 (para la V3 que cruza ticks). El encadenado se corta en el evento 10 (8204 pide un crédito
  // residual, como en los ticks 293 y 300): el 36 y el 37 con el mercado abierto quedan verificados solo en el suelto.
  { run: 'p3-s102-t292', tick: 292 },
  // Semilla 104, tick 103 (2026-11-16): hogares con cantidad entera 0 en el evento 75 (uno con bienes truncados a 0 y tres
  // sin bienes; vigilancia `p3-hh0-s*`, reglas-caiani.md, sec. 39).
  // En el evento 19 hay una decisión frágil dada vuelta respecto de JMAB (8202: "depósito < monto" a distancia 0, como en
  // el tick 133) que arrastraba a otros agentes del mismo evento; hasta d1 corría solo los bloques del 75. Con d1 (el
  // registro de decisiones del oráculo) se toma la rama de JMAB y el tick corre entero (paso 6, 2026-11-17).
  { run: 'p3-s104-t103', tick: 103 },
  // Depósito de hogar negativo (P5/V5, aprobado por Nico el 2026-11-25; reglas-caiani.md, sec. 19). Escenario γ2 = 0
  // (`reference/tools/run-neg-v3-oracle.sh`, 2026-11-24): volcados de los eventos 0–37, 74 y 75 (sin los de adentro del 75).
  // Semilla 2, tick 91: un depósito de hogar negativo al cerrar el evento 20 (aporte de los dueños, −0,0071), en 0 desde el 21.
  { run: 'p5-neg-g20-s2', tick: 91, range: { from: 20, to: 24 }, rules: RULES_G2_0 },
  // Semillas 6 y 29, ticks 204 y 207: negativo al cerrar el evento 21 (−13,21 y −35,83), igual en el 22 y el 23, y en 0
  // después del 24 (el impuesto negativo).
  // El evento 21 de estas dos queda fuera (`EXCLUDED_21`): se verifican el suelto de 20, 22, 23 y 24 (el 24 arranca del
  // depósito negativo de JMAB y verifica el impuesto negativo) y el encadenado hasta el 20.
  { run: 'p5-neg-g20-s6', tick: 204, range: { from: 20, to: 24 }, rules: RULES_G2_0, excluded: EXCLUDED_21 },
  { run: 'p5-neg-g20-s29', tick: 207, range: { from: 20, to: 24 }, rules: RULES_G2_0, excluded: EXCLUDED_21 },
  // Semilla 11, ticks 222 y 223 (eventos 0–37 de cada uno): negativo dentro del lote del evento 21 del 222 (0 al cerrar),
  // y un caso nuevo del evento 20 en el 223 (−0,0072 al cerrar, en 0 desde el 21).
  { run: 'p5-neg-g20-s11', tick: 222, range: { from: 0, to: 37 }, rules: RULES_G2_0 },
  { run: 'p5-neg-g20-s11', tick: 223, range: { from: 0, to: 37 }, rules: RULES_G2_0 },
];
