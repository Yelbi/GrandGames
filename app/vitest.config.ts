import { defineConfig } from 'vitest/config';

// Tests de la lógica compartida (shared/) y del servidor (server/). Corren en
// Node: no hay DOM, así que los componentes de React quedan fuera.
export default defineConfig({
  test: {
    include: ['tests/**/*.test.ts', 'tests/**/*.test.tsx'],
    environment: 'node',
  },
});
