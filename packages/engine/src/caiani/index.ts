/**
 * Port de Caiani et al. (2016): infraestructura de P1 (docs/plan-port-caiani.md, docs/ledger-contratos.md).
 * Convive con el motor de la Fase 0 y del tramo 1a. No se exporta desde src/index.ts (los nombres chocan): la app lo usa por
 * la subruta `@petri/engine/caiani` (P6, 2026-12-02).
 */
export * from './money';
export * from './ledger';
export * from './payments';
export * from './flows';
export * from './normal';
export * from './rng';
export * from './params';
export * from './state';
export * from './init';
export * from './events';
export * from './decisions';
export * from './derived';
export * from './tick';
export * from './reports';
export * from './sha256';
export * from './hash';
export * from './serialize';
export * from './knobs';
export * from './indicators';
export * from './warm';
export * from './capsule';
