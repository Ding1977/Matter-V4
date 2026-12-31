import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'

const primitivesShim = fileURLToPath(new URL(
  './packages/client/ui-matter/tests/primitives-shim.mjs',
  import.meta.url,
))

export default defineConfig({
  esbuild: { jsx: 'automatic' },
  resolve: {
    alias: {
      '@deepseek-ai/dsh-client-ui-primitives/client': primitivesShim,
    },
  },
  test: {
    include: ['scripts/**/*.spec.ts', 'packages/**/*.spec.ts', 'packages/**/*.spec.tsx'],
    environment: 'node',
  },
})
