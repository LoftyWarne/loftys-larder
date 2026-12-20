import { defineConfig, devices } from '@playwright/test';

import base from './playwright.config.ts';

// Runs chosen specs at a phone and a desktop width and saves how each test
// ended, for the FEAT skills' screen check. CI never uses it. A spec written
// for one width may fail at the other: its screenshot is still the point.
export default defineConfig({
  ...base,
  retries: 0,
  use: { ...base.use, screenshot: 'on' },
  projects: [
    { name: 'phone', use: { ...devices['Pixel 7'] } },
    { name: 'desktop', use: { ...devices['Desktop Chrome'] } },
  ],
});
