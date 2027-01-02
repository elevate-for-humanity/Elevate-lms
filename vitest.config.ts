import { defineConfig } from 'vitest/config';
import path from 'path';

export default defineConfig({
  // tsconfig.json uses "jsx": "preserve" for Next.js, but Vitest/esbuild needs
  // to transform JSX itself. Override here so all .tsx/.jsx files get the
  // automatic React 17+ runtime injected without requiring `import React`.
  esbuild: {
    jsx: 'automatic',
  },
  test: {
    environment: 'jsdom',
    globals: true,
    // Only include unit tests in the unit folder
    include: ['tests/unit/**/*.test.ts', 'tests/unit/**/*.test.tsx'],
    exclude: ['node_modules', 'tests/e2e/**', '**/*.spec.ts'],
    setupFiles: ['./tests/setup.ts'],
    testTimeout: 60000,
    // DB-backed suites boot PGlite and execute real migrations in
    // beforeAll. Measured ~5s unloaded, but the full suite runs ~1,900
    // files in parallel forks and the 10s default hook timeout starved
    // those setups on the CI runner (admission run 53263671792:
    // invicta-commerce-schema and website-draft-generation-cutover
    // hooks timed out while every test in them passes standalone).
    // The budget is sized to that setup work; a genuinely hung hook
    // still fails, just on the same scale as a hung test.
    hookTimeout: 120000,
  },
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './'),
      // server-only is a Next.js compile-time guard that throws when imported
      // outside the server bundle. Map it to an empty shim so unit tests
      // can import engine files that contain `import 'server-only'' without
      // crashing. Tests never run in a real server context.
      'server-only': path.resolve(__dirname, 'tests/shims/server-only.ts'),
    },
  },
});
