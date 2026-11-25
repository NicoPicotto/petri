/**
 * Diagnóstico del corte "el depósito del hogar quedaría negativo" (evento 20/21, FirmBankruptcyFireSales; reglas-caiani.md,
 * sec. 19) que apareció en 8 de las 50 réplicas de la tanda 1 de V4 (2026-11-18). Solo lee el estado; no cambia el motor.
 * Corre la semilla SEED en PRNG hasta el tick del corte; en ese tick guarda, antes de cada evento, el patrimonio de cada
 * hogar (depósitos, efectivo, bienes) y el `bailoutCost` de cada empresa. Cuando un evento tira el error, informa para el
 * hogar del mensaje: su depósito, su efectivo, el valor de sus bienes, su patrimonio, el patrimonio total de los hogares
 * y las empresas que quebraron en el evento (aporte de los dueños), con la cota del aporte del hogar a todas ellas:
 * Σ aporte × patrimonio / patrimonio total (antes del evento, sin los movimientos de las quiebras anteriores del lote).
 * Correr desde packages/engine:
 *   SEED=35 npx vitest run -c ../../reference/tools/vitest.tools.config.ts neg-deposit-diag
 * Salida: reference/p0/runs/oracle/neg-deposit-diag-s<SEED>.txt
 */
import { it } from 'vitest';
import { appendFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import * as C from '../../packages/engine/src/caiani';
import { contractIds, contractOf } from '../../packages/engine/src/caiani/ledger';
import { Rng } from '../../packages/engine/src/rng';

const ORACLE = fileURLToPath(new URL('../p0/runs/oracle/', import.meta.url));
const SEED = Number(process.env.SEED ?? 35);
const TICKS = Number(process.env.TICKS ?? 400);

it('diagnóstico del depósito de hogar negativo', async () => {
  const out = `${ORACLE}neg-deposit-diag-s${SEED}.txt`;
  writeFileSync(out, `semilla ${SEED}\n`);
  const rng = new C.PrngCaianiRng(Rng.fromSeed(SEED));
  const s = C.initialize(rng);
  const units = (ids: number[]) => ids.reduce((x, id) => x + contractOf(s.ledger, id).amount, 0) / 1e6;
  for (let t = 1; t <= TICKS; t++) {
    s.round += 1;
    C.beginPeriod(s.ledger);
    for (const ev of C.CAIANI_TICK_EVENTS) {
      const before =
        ev.id === 20 || ev.id === 21
          ? {
              hh: new Map(
                s.households.map((h) => [
                  h.id,
                  {
                    dep: units(contractIds(s.ledger, h.id, 'assets', 'deposit')),
                    cash: units(contractIds(s.ledger, h.id, 'assets', 'cash')),
                    goods: h.consumptionGoods.reduce((x, g) => x + g.value, 0),
                    wealth: C.householdNetWealth(s, h),
                  },
                ]),
              ),
              cost: new Map([...s.consumptionFirms, ...s.capitalFirms].map((f) => [f.id, f.bailoutCost])),
            }
          : null;
      try {
        ev.run(s, rng);
      } catch (err) {
        const msg = (err as Error).message;
        appendFileSync(out, `tick ${t}, evento ${ev.id}: ${msg}\n`);
        const m = /hogar (\d+)/.exec(msg);
        if (before && m) {
          const id = Number(m[1]);
          const h = before.hh.get(id)!;
          let total = 0;
          for (const v of before.hh.values()) total += v.wealth;
          const dist = [...before.hh.values()].map((v) => v.dep).sort((a, b) => a - b);
          appendFileSync(out, `hogar ${id} antes del evento: depósito ${h.dep}, efectivo ${h.cash}, bienes ${h.goods}, patrimonio ${h.wealth}\n`);
          appendFileSync(out, `patrimonio total de los hogares ${total}; depósitos de los hogares: mínimo ${dist[0]}, p1 ${dist[Math.floor(dist.length / 100)]}, mediana ${dist[dist.length >> 1]}\n`);
          let share = 0;
          for (const f of [...s.consumptionFirms, ...s.capitalFirms]) {
            const c0 = before.cost.get(f.id);
            if (f.bailoutCost !== c0) {
              const cost = f.bailoutCost / 1e6;
              share += (cost * h.wealth) / total;
              appendFileSync(out, `empresa ${f.id} quebró: aporte de los dueños ${cost}; parte proporcional del hogar ${(cost * h.wealth) / total}\n`);
            }
          }
          appendFileSync(out, `suma de las partes del hogar ${share} contra su depósito ${h.dep} (bienes / patrimonio ${(h.goods / h.wealth).toFixed(3)})\n`);
        }
        return;
      }
    }
    if (t % 50 === 0) appendFileSync(out, `tick ${t} ok\n`);
    await new Promise<void>((resolve) => setImmediate(resolve));
  }
}, 86_400_000);
