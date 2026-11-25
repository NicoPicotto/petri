/**
 * Diagnóstico (2026-11-16, pedido de Nico): estado de las empresas zombis 8204 y 8227 en el tick 300 de la semilla 102,
 * después del evento 9, y la oferta del banco (`expectedReturnCreditSupply`) con un pedido de 1 µ (el que tendría el port
 * con un residuo de JMAB entre 0,5 y 1 µ) y con el residuo de JMAB.
 * Correr desde packages/engine: npx vitest run -c ../../reference/tools/vitest.tools.config.ts zombie-loan
 */
import { it } from 'vitest';
import { fileURLToPath } from 'node:url';
import * as C from '../../packages/engine/src/caiani';
import { idMaps, readDump, stateFromDump } from '../../packages/engine/test/support/jmab-dump';

const DIR = fileURLToPath(new URL('../p0/runs/oracle/p3-s102-t300/state/', import.meta.url));

it('zombis del tick 300: estado y oferta del banco', () => {
  const d = readDump(`${DIR}tick-300-ev-9.jsonl`);
  const { toJ } = idMaps(d.meta);
  const s = stateFromDump(d);
  for (const f of s.consumptionFirms.filter((x) => [8204, 8227].includes(toJ(x.id)))) {
    const j = d.agents.get(toJ(f.id))!;
    const loans = C.contractIds(s.ledger, f.id, 'liabilities', 'loan').map((c) => C.contractOf(s.ledger, c).amount);
    const deps = C.contractIds(s.ledger, f.id, 'assets', 'deposit').map((c) => C.contractOf(s.ledger, c).amount);
    const ocf = C.getLag(f.lags, C.LAG.OPERATINGCASHFLOW, s.round, 1);
    const bank = s.banks.find((b) => b.id === f.previousLender)!;
    const offer = (req: number) => C.expectedReturnCreditSupply(s, bank, f, req, true);
    console.log(
      `empresa ${toJ(f.id)}: pedido JMAB ${j['ConsumptionFirm.creditDemanded']}, port ${f.creditDemanded} µ; empleados ${f.employees.length}; ` +
        `capital ${f.capitalGoods.length} añadas (${f.capitalGoods.map((g) => g.quantity).join(',')}); préstamos ${JSON.stringify(loans)} µ; ` +
        `depósitos ${JSON.stringify(deps)} µ; ocf(t−1) ${ocf}; tasa del banco ${C.loanInterestRate(bank)}; ` +
        `oferta con 1 µ: ${offer(1e-6)}; con 0,9 µ: ${offer(9e-7)}; con el residuo de JMAB: ${offer(j['ConsumptionFirm.creditDemanded'] as number)}`,
    );
  }
});
