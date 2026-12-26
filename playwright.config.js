/*
 * AGPL-3.0-or-later License - See LICENSE file for full text
 * Copyright (c) 2026 Mike Gifford
 */

import { defineConfig } from '@playwright/test';

const PORT = 8123;

export default defineConfig({
  testDir: './tests/browser',
  // Not *.test.js or *.spec.js, so that Vitest does not pick these files up
  testMatch: '*.browser.js',
  globalSetup: './tests/browser/download-mermaid.js',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  reporter: 'list',
  use: {
    baseURL: `http://127.0.0.1:${PORT}`,
    viewport: { width: 1280, height: 1000 },
    // GitHub's runners already have Chrome, so CI does not download a browser
    channel: process.env.CI ? 'chrome' : undefined,
  },
  webServer: {
    command: `python3 -m http.server ${PORT} --bind 127.0.0.1`,
    port: PORT,
    stdout: 'ignore',
    stderr: 'ignore',
  },
});
