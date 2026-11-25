/**
 * Diagnóstico del corte de la corrida en PRNG de la semilla 1 (P4, medición del 2026-11-17): en el tick 134, evento 20,
 * `PaymentBatch.paySplit` tira "las primeras partes suman 3113277.000000001 > 3113277" (reparto de la liquidez de una
 * empresa quebrada entre sus préstamos, camino (a)). Repite la corrida (semilla y ticks por variable) y, cuando un
 * `paySplit` falla, vuelca el total, los pesos (saldos de los préstamos en µ), las partes en `double` y su suma. No toca el
 * motor: envuelve `PaymentBatch.prototype.paySplit`.
 * Correr desde packages/engine:
 *   SEED=1 TICKS=134 npx vitest run -c ../../reference/tools/vitest.tools.config.ts paysplit-diag
 * Salida: reference/p0/runs/oracle/paysplit-diag-s<SEED>.txt
 */
import { it } from 'vitest';
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import * as C from '../../packages/engine/src/caiani';
import { Rng } from '../../packages/engine/src/rng';

const ORACLE = fileURLToPath(new URL('../p0/runs/oracle/', import.meta.url));
const SEED = Number(process.env.SEED ?? 1);
const TICKS = Number(process.env.TICKS ?? 134);

const EVENTS: ((s: C.CaianiState, rng: C.CaianiRng) => unknown)[] = [
  (s) => C.computeExpectationsEvent(s), C.capitalPriceEvent, C.consumptionPriceEvent, C.capitalMarketFirstStepEvent,
  (s) => C.rdDecisionEvent(s), C.investmentDemandEvent, C.creditSupplyEvent, C.depositSupplyEvent,
  (s) => C.depositInterestEvent(s), (s) => C.creditDemandEvent(s), C.creditMarketEvent, C.laborSupplyEvent,
  C.laborDemandEvent, C.governmentLaborEvent, C.laborMarketEvent, (s) => C.productionEvent(s), (s) => C.rdOutcomeEvent(s),
  (s) => C.consumptionDemandEvent(s), C.consumptionMarketEvent, C.capitalMarketSecondStepEvent, (s) => C.creditInterestsEvent(s),
  C.wagePaymentEvent, (s) => C.bondInterestEvent(s), (s) => C.advanceInterestEvent(s), (s) => C.taxesEvent(s),
  (s) => C.dividendsEvent(s), (s) => C.depositDemandEvent(s), C.depositMarketEvent, C.bankBankruptcyEvent,
  (s) => C.bondSupplyEvent(s), C.bondMarketFirstStepEvent, (s) => C.bondDemandEvent(s), (s) => C.reservesDemandBondEvent(s),
  C.reservesMarketBondEvent, (s) => C.cbBondsPurchasesEvent(s), C.bondMarketSecondStepEvent, (s) => C.reservesDemandBaselEvent(s),
  C.reservesMarketBaselEvent, (s) => C.populationHandlerEvent(s), ...C.UPDATE_EXPECTATIONS_BLOCKS.map((run) => (s: C.CaianiState) => run(s)),
];

it('diagnóstico de paySplit', async () => {
  const lines: string[] = [];
  const orig = C.PaymentBatch.prototype.paySplit;
  let tick = 0;
  C.PaymentBatch.prototype.paySplit = function (this: C.PaymentBatch, from, total, weights, payOne) {
    try {
      return orig.call(this, from, total, weights, payOne);
    } catch (err) {
      let W = 0;
      for (const w of weights) W += w;
      let S = 0;
      const parts = weights.slice(0, -1).map((w) => {
        const x = (total * w) / W;
        S += x;
        return x;
      });
      lines.push(`tick ${tick}: ${(err as Error).message}`);
      lines.push(`cuenta ${from}, total ${total} µ, ${weights.length} pesos, W = ${W}`);
      lines.push(`pesos: ${JSON.stringify(weights)}`);
      lines.push(`partes (n−1): ${JSON.stringify(parts)}; S = ${S}; total − S = ${total - S}`);
      throw err;
    }
  };
  const rng = new C.PrngCaianiRng(Rng.fromSeed(SEED));
  const s = C.initialize(rng);
  try {
    for (tick = 1; tick <= TICKS; tick++) {
      s.round = tick;
      C.beginPeriod(s.ledger);
      for (const run of EVENTS) {
        run(s, rng);
        await new Promise<void>((resolve) => setImmediate(resolve));
      }
    }
    lines.push(`sin error hasta el tick ${TICKS}`);
  } catch (err) {
    lines.push(`corte: ${(err as Error).message}`);
  } finally {
    C.PaymentBatch.prototype.paySplit = orig;
    writeFileSync(`${ORACLE}paysplit-diag-s${SEED}.txt`, lines.join('\n') + '\n');
  }
}, 3_600_000);
