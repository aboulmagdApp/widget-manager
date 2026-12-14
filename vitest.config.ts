import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

const src = (pkg: string) => fileURLToPath(new URL(`./packages/${pkg}/src/index.ts`, import.meta.url));

export default defineConfig({
  resolve: {
    alias: {
      '@m.magd/widget-manager-core': src('core'),
      '@m.magd/widget-manager-dom': src('dom'),
      '@m.magd/widget-manager-react': src('react'),
      '@m.magd/widget-manager-angular': src('angular'),
    },
  },
  test: {
    include: ['packages/*/tests/**/*.test.{ts,tsx}'],
    environment: 'node',
  },
});
