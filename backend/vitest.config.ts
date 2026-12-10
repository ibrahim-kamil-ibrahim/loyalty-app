import { defineConfig } from 'vitest/config';

export default defineConfig({
  // Resolves the path aliases declared in tsconfig.json, including the ones
  // added by `nest g library`. Requires Vite 8, which ships this option.
  resolve: { tsconfigPaths: true },
  test: {
    globals: true,
    root: './',
    include: ['**/*.spec.ts'],
    // Integration specs need a real PostgreSQL (TEST_DATABASE_URL); they run
    // via `npm run test:int` instead.
    exclude: ['**/node_modules/**', '**/*.int.spec.ts'],
  },
});
