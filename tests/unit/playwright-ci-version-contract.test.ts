import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

it('keeps browser CI images aligned with the locked test driver and executes every browser check', () => {
  const pkg = JSON.parse(readFileSync('package.json', 'utf8'));
  const version = pkg.devDependencies['@playwright/test'];
  expect(pkg.devDependencies.playwright).toBe(version);
  for (const [file, jobs] of [
    ['design-repair-verification.yml', ['responsive-marketing', 'learning-workspace']],
    ['compliance-gate.yml', ['e2e-enrollment', 'accessibility']],
  ] as const) {
    const source = readFileSync(`.github/workflows/${file}`, 'utf8');
    for (const id of jobs) {
      const start = source.indexOf(`  ${id}:\n`);
      expect(start).toBeGreaterThan(-1);
      const tail = source.slice(start + 1);
      const next = tail.search(/\n  [a-z][a-z0-9-]*:\n/);
      const block = source.slice(start, next === -1 ? undefined : start + 1 + next);
      const image = block.match(/image: mcr\.microsoft\.com\/playwright:v([\d.]+)-noble@sha256:[a-f0-9]{64}/);
      expect(image?.[1]).toBe(version);
      expect(block).toContain('shell: bash');
      expect(block).toContain('node scripts/verify-playwright-runtime.mjs');
      expect(block).not.toContain('playwright install');
      expect(block).toMatch(/playwright test|node tests\/browser\/learning-workspace-layout\.mjs/);
    }
  }
});

it('pins production QA listeners to the local browser origin rather than the container hostname', () => {
  const source = readFileSync('playwright.config.ts', 'utf8');
  expect(source).toContain("HOSTNAME: '127.0.0.1'");
  expect(source).toContain("stdout: 'pipe'");
  expect(source).toContain("command: 'node server.js'");
  expect(source).not.toContain('start --hostname 127.0.0.1 --port ${E2E_APPS[app].port}');
  expect(source).toContain('usesLocalDevServer(app) && requested.has(app)');
  expect(source).toContain('timeout: 300_000');
});
