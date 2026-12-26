/*
 * AGPL-3.0-or-later License - See LICENSE file for full text
 * Copyright (c) 2026 Mike Gifford
 */

import { expect, test } from '@playwright/test';
import {
  EXAMPLES, findLowContrastLines, findLowContrastText, openApp, readExample, renderDiagram,
} from './helpers.js';

for (const example of EXAMPLES) {
  test(`${example.id} has enough contrast in both previews`, async ({ page }) => {
    await openApp(page);
    await renderDiagram(page, readExample(example));

    for (const pane of ['#preview-light', '#preview-dark']) {
      expect.soft(await findLowContrastText(page, pane), `${pane} text`).toEqual([]);
      expect.soft(await findLowContrastLines(page, pane), `${pane} lines`).toEqual([]);
    }
    // The app shows the light diagram in the dark pane when the dark one fails
    await expect(page.locator('#preview-dark svg')).toHaveId('mermaid-diagram-dark');
  });
}
