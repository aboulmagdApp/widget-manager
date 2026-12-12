import { defineConfig } from '@playwright/test';

// Runs against production builds: `npm run build && npm run build:examples` first.
export default defineConfig({
  testDir: 'e2e',
  globalSetup: './e2e/servers.mjs',
  globalTimeout: 600_000,
  workers: 1,
  reporter: 'list',
  // Uses the installed Chrome, so no browser download. Override with PW_CHANNEL=msedge.
  use: { channel: process.env.PW_CHANNEL ?? 'chrome' },
});
