/**
 * Diagnóstico del evento 24 (P3, 2026-11-13; docs/reglas-caiani.md, sec. 23): por cada cuenta de reservas y la del
 * gobierno, diferencia observada con JMAB en el evento suelto, error de entrada propio, error de entrada que traen los
 * impuestos (impuesto del port − LAG_TAXES de JMAB) y el resto. Herramienta de trabajo, fuera de la suite.
 * Correr desde packages/engine: npx vitest run -c ../../reference/tools/vitest.tools.config.ts ev24-diag
 */
import { it } from 'vitest';
import { fileURLToPath } from 'node:url';
import { readDump, stateFromDump, idMaps, INPUT_VALUES } from '../../packages/engine/test/support/jmab-dump';
import { taxesEvent, contractIds, contractOf, LAG } from '../../packages/engine/src/caiani';

const ORACLE = fileURLToPath(new URL('../p0/runs/oracle/', import.meta.url));
for (const [run, tick] of [['p3-t50', 50], ['p3-t1', 1], ['p3-t81', 81], ['p3-t108', 108], ['p3-s102-t293', 293]] as const) {
  it(`diag ${run}`, () => {
    const dir = `${ORACLE}${run}/state/`;
    const before = readDump(`${dir}tick-${tick}-ev-23.jsonl`);
    const after = readDump(`${dir}tick-${tick}-ev-24.jsonl`);
    const s = stateFromDump(before);
    const { toJ } = idMaps(before.meta);
    const input = INPUT_VALUES.get(s)!;
    const start = new Map<number, number>();
    for (const k in s.ledger.contracts) start.set(s.ledger.contracts[k]!.id, s.ledger.contracts[k]!.amount);
    taxesEvent(s);
    const L = s.ledger;
    const gov = contractIds(L, s.government.id, 'assets', 'reserves')[0]!;
    // error de entrada de cada pago: (impuesto del port − impuesto de JMAB) en µ
    const pred = new Map<number, number>();
    const add = (c: number, v: number) => pred.set(c, (pred.get(c) ?? 0) + v);
    let maxHh = 0;
    const agents = [...s.households, ...s.consumptionFirms, ...s.capitalFirms, ...s.banks];
    for (const a of agents) {
      const pl = a.lags[LAG.TAXES]![tick]!;
      const jl = (after.agents.get(toJ(a.id))!['SimpleAbstractAgent.passedValues'] as any)[String(LAG.TAXES)].passedValues[String(tick)] as number;
      const err = (pl - jl) * 1e6;
      if (s.households.includes(a as any)) maxHh = Math.max(maxHh, Math.abs(err));
      add(gov, err);
      const isBank = s.banks.includes(a as any);
      if (isBank) add(contractIds(L, a.id, 'assets', 'reserves')[0]!, -err);
      else {
        const dep = contractOf(L, contractIds(L, a.id, 'assets', 'deposit')[0]!);
        add(dep.id, -err);
        add(contractIds(L, dep.issuer, 'assets', 'reserves')[0]!, -err);
      }
    }
    const rows: string[] = [];
    for (const c of [gov, ...s.banks.map((b) => contractIds(L, b.id, 'assets', 'reserves')[0]!)]) {
      const jv = (() => {
        const ct = contractOf(L, c);
        const it = (after.agents.get(toJ(ct.holder))!['SimpleAbstractAgent.stockMatrix'] as any)[0][6][0];
        return it['AbstractItem.value'] * 1e6;
      })();
      const obs = contractOf(L, c).amount - jv;
      const own = (start.get(c) ?? 0) - (input.get(c) ?? 0);
      rows.push(`${toJ(contractOf(L, c).holder)}: observado ${obs.toFixed(2)} µ, δ propio ${own.toFixed(2)}, entrada de los pagos ${(pred.get(c) ?? 0).toFixed(2)}, resto ${(obs - own - (pred.get(c) ?? 0)).toFixed(2)}`);
    }
    console.log(`${run}: error de entrada máx de un impuesto de hogar ${maxHh.toFixed(3)} µ\n  ${rows.join('\n  ')}`);
  }, 300000);
}
