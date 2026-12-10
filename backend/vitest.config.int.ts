import { defineConfig } from 'vitest/config';

/**
 * Integration specs: real PostgreSQL, real Prisma, real transactions.
 * They need TEST_DATABASE_URL (see backend/.env.example) and are wiped per test.
 */
export default defineConfig({
  resolve: { tsconfigPaths: true },
  test: {
    globals: true,
    root: './',
    include: ['**/*.int.spec.ts'],
    // Races share one database; never run these files in parallel.
    fileParallelism: false,
    testTimeout: 30_000,
  },
});
