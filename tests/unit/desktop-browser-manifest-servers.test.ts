import { afterEach, expect, it, vi } from 'vitest';

const originalArgs = process.argv;
const manifest = '/tmp/runner/desktop-browser-cases-2.txt';
afterEach(() => {
  process.argv = originalArgs;
  vi.unstubAllEnvs();
});

it.each([
  { args: ['--test-list', manifest], ports: ['3000', '3001', '3002'] },
  { args: [`--test-list=${manifest}`], ports: ['3000', '3001', '3002'] },
  { args: ['--test-list-invert', manifest], ports: ['3000', '3001', '3002'] },
  { args: ['--test-list', manifest, 'tests/e2e/student-login-flow.spec.ts'], ports: ['3000', '3002'] },
])('starts the local services required by a desktop test manifest and any true spec filter: $args', async ({ args, ports }) => {
  for (const name of ['PLAYWRIGHT_APPS', 'PLAYWRIGHT_BASE_URL', 'PLAYWRIGHT_MARKETING_URL', 'PLAYWRIGHT_ADMIN_URL', 'PLAYWRIGHT_LMS_URL']) {
    vi.stubEnv(name, '');
  }
  process.argv = ['node', 'playwright', 'test', '--project=desktop-chrome', ...args,
    '--reporter=line,html,json', '--grep-invert', 'registered-apprenticeship-authenticated'];
  vi.resetModules();
  const { default: config } = await import('../../playwright.config');
  const servers = Array.isArray(config.webServer) ? config.webServer : [];
  expect(servers.map(server => new URL(server.url!).port).sort()).toEqual(ports);
});
