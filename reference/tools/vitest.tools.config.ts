// Configuración de vitest para las herramientas de diagnóstico de reference/tools (fuera de la suite).
// Correr desde packages/engine: npx vitest run -c ../../reference/tools/vitest.tools.config.ts <filtro>
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: { dir: __dirname, include: ['*.test.ts'], testTimeout: 1_800_000 },
});
