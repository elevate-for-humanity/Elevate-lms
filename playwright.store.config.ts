import { defineConfig, devices } from '@playwright/test';

const publicSuite = 'store-funnel.spec.ts';
const responsiveCases = /buyers can filter|guided setup|a buyer can add|mobile calculator/;

export default defineConfig({
  testDir: './tests',
  workers: 2,
  retries: 0,
  // 30s is ample for these public-page assertions against a deployed
  // store. The former 120s timeout burned ~10 minutes per run whenever a
  // locator waited on an element that could never appear (five projects
  // × 120s), masking stale expectations as slow failures.
  timeout: 30_000,
  use: { trace: 'off', screenshot: 'off', video: 'off' },
  projects: [
    { name: 'desktop-chrome', testMatch: publicSuite, use: devices['Desktop Chrome'] },
    { name: 'laptop-chrome', testMatch: publicSuite, grep: responsiveCases, use: { ...devices['Desktop Chrome'], viewport: { width: 1280, height: 720 } } },
    { name: 'tablet-chrome', testMatch: publicSuite, grep: responsiveCases, use: { ...devices['iPad Pro 11'], browserName: 'chromium' } },
    { name: 'iphone-webkit', testMatch: publicSuite, grep: responsiveCases, use: devices['iPhone 13'] },
    { name: 'android-chrome', testMatch: publicSuite, grep: responsiveCases, use: devices['Pixel 7'] },
    { name: 'store-account', testMatch: 'store-purchases-acceptance.spec.ts', use: devices['Desktop Chrome'] },
  ],
});
