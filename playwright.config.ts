import { defineConfig } from '@playwright/test';

const PORT = 8795;

export default defineConfig({
  testDir: 'test/browser',
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  // One deployment of the demo takes 4 seconds, and an order takes one after another.
  expect: { timeout: 12_000 },
  timeout: 45_000,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: { trace: 'retain-on-failure', viewport: { width: 1280, height: 800 } },
  // The tests open addresses such as "#/apps/checkout", so the page itself is decided here.
  projects: [
    { name: 'served', use: { baseURL: `http://127.0.0.1:${PORT}/demo.html` } },
    { name: 'file', grep: /@main/, use: { baseURL: new URL('dist/releaseship-demo.html', import.meta.url).href } },
  ],
  webServer: { command: 'node scripts/preview.ts', env: { PORT: String(PORT) }, url: `http://127.0.0.1:${PORT}/demo.html` },
});
