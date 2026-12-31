import path from 'path';
import { defineConfig } from 'vitest/config';

// Tests run against a throwaway local database, never the one in .env:
// tests/global-setup.ts copies TEST_TEMPLATE_DB (default "mpt_test_template", a
// copy of mpt_community kept apart so a dev server on mpt_community doesn't
// block it, with every migration applied) to "mpt_test" before each run.
// Needs the local Postgres on port 5433 (see the project notes).
const TEST_DATABASE_URL = 'postgresql://stephanochatham@localhost:5433/mpt_test';

export default defineConfig({
  resolve: { alias: { '@': path.resolve(import.meta.dirname, 'src') } },
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
    globalSetup: ['tests/global-setup.ts'],
    setupFiles: ['tests/setup.ts'],
    // CLOUDINARY_FOLDER_ROOT: tests run as "local", which has no default root;
    // "magicpintrader" keeps the existing tests' photo URLs valid
    env: { DATABASE_URL: TEST_DATABASE_URL, AUTH_SECRET: 'test-only-secret', CLOUDINARY_FOLDER_ROOT: 'magicpintrader' },
    fileParallelism: false, // the files share one database
    testTimeout: 20_000,
    // next-auth imports "next/server" without a file extension, which Node's
    // own loader can't resolve; letting Vite load it fixes that. Only tests
    // that use the real auth.ts load next-auth (the rest mock it).
    server: { deps: { inline: ['next-auth'] } },
  },
});
