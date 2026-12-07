import { defineConfig } from '@playwright/test';

const router = process.env.MIDDY_LIVE_ROUTER ? process.env.VALHALLA_URL : 'http://127.0.0.1:4181';
if (!router) throw new Error('Set VALHALLA_URL when running the live router tests.');

export default defineConfig({
  testDir: './tests', testMatch: '**/*.spec.ts',
  use: { baseURL: 'http://127.0.0.1:4173' },
  webServer: [
    ...(!process.env.MIDDY_LIVE_ROUTER ? [{ command: 'node tests/router-fixture.ts', url: router }] : []),
    { command: 'npm run dev -- --host 127.0.0.1 --port 4173 --strictPort', url: 'http://127.0.0.1:4173', env: { VALHALLA_URL: router }, reuseExistingServer: false },
  ],
  projects: [
    { name: 'desktop', use: { viewport: { width: 1440, height: 900 } } },
    { name: 'mobile', use: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 1 } },
  ],
});
