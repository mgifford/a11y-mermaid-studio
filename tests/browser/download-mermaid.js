/*
 * AGPL-3.0-or-later License - See LICENSE file for full text
 * Copyright (c) 2026 Mike Gifford
 */

/**
 * Downloads the version of Mermaid that app.js uses, once for all tests.
 * It is kept in .cache/, so later runs do not need the network.
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'fs';
import path from 'path';

export const MERMAID_URL = readFileSync('app.js', 'utf8').match(/mermaidCDN: '([^']+)'/)[1];
export const MERMAID_FILE = path.resolve('.cache', MERMAID_URL.replace(/\W+/g, '-'));

export default async function downloadMermaid() {
  if (existsSync(MERMAID_FILE)) return;
  const response = await fetch(MERMAID_URL);
  if (!response.ok) throw new Error(`${MERMAID_URL}: HTTP ${response.status}`);
  const source = await response.text();
  mkdirSync(path.dirname(MERMAID_FILE), { recursive: true });
  writeFileSync(MERMAID_FILE, source);
}
