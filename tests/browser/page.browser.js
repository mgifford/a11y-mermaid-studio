/*
 * AGPL-3.0-or-later License - See LICENSE file for full text
 * Copyright (c) 2026 Mike Gifford
 */

import { expect, test } from '@playwright/test';
import { createRequire } from 'module';
import {
  EXAMPLES, contrastOn, countColors, openApp, readExample, renderDiagram,
} from './helpers.js';

const AXE = createRequire(import.meta.url).resolve('axe-core/axe.min.js');
const FLOWCHART = readExample(EXAMPLES.find((e) => e.id === 'flowchart-basic'));
const DARK = 'rgb(26, 26, 26)';
const LIGHT = 'rgb(255, 255, 255)';

const toRgb = (color) => color.match(/\d+/g).slice(0, 3).map(Number);

async function findAxeViolations(page) {
  await page.addScriptTag({ path: AXE });
  return page.evaluate(async () => {
    const { violations } = await window.axe.run({
      runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'],
      rules: { 'label-content-name-mismatch': { enabled: true } }, // Experimental in axe
    });
    return violations.flatMap(({ id, nodes }) => nodes.map((node) => (
      `${id}: ${node.target.join(' ')}: ${node.failureSummary}`
    )));
  });
}

const THEMES = [
  { name: 'light', colorScheme: 'light', background: LIGHT },
  { name: 'dark', colorScheme: 'dark', background: DARK },
  { name: 'light, chosen on a dark system', colorScheme: 'dark', toggle: true, background: LIGHT },
  { name: 'dark, chosen on a light system', colorScheme: 'light', toggle: true, background: DARK },
];

for (const { name, colorScheme, toggle, background } of THEMES) {
  test.describe(`Theme: ${name}`, () => {
    test.use({ colorScheme });

    test.beforeEach(async ({ page }) => {
      await openApp(page);
      // With the keyboard, so that the browser keeps showing where the focus is
      if (toggle) await page.locator('#theme-toggle-btn').press('Enter');
      await expect(page.locator('body')).toHaveCSS('background-color', background);
    });

    test('axe finds no violations with a diagram', async ({ page }) => {
      await renderDiagram(page, FLOWCHART);
      // Notifications cover part of the page; the next test includes them
      await page.addStyleTag({ content: '#toast-container { display: none; }' });
      expect(await findAxeViolations(page)).toEqual([]);
    });

    test('axe finds no violations with an error', async ({ page }) => {
      await page.locator('#mermaid-source').fill('flowchart TD\n  A[[[');
      await expect(page.locator('#editor-error')).toBeVisible();
      await page.locator('#render-help').evaluate((details) => { details.open = true; });
      await expect(page.locator('.toast-message.error')).toBeVisible();
      expect(await findAxeViolations(page)).toEqual([]);
    });

    test('keyboard focus is visible on every control', async ({ page }) => {
      await page.addStyleTag({ content: '#toast-container { display: none; }' });
      await page.keyboard.press('Tab');
      await page.locator('.skip-link').focus();
      const reached = [];
      for (let i = 0; i < 40; i += 1) {
        const focus = await page.evaluate(() => {
          const element = document.activeElement;
          if (element === document.body) return null;
          const { outlineStyle, outlineWidth, outlineColor } = getComputedStyle(element);
          return {
            id: element.id || element.className || element.textContent.trim(),
            outlineStyle,
            outlineWidth: parseFloat(outlineWidth),
            outlineColor,
          };
        });
        if (!focus || reached.includes(focus.id)) break;
        reached.push(focus.id);
        expect.soft(focus.outlineStyle, focus.id).not.toBe('none');
        expect.soft(focus.outlineWidth, focus.id).toBeGreaterThanOrEqual(2);
        expect.soft(contrastOn(focus.outlineColor, toRgb(background)), focus.id).toBeGreaterThanOrEqual(3);
        await page.keyboard.press('Tab');
      }
      expect(reached).toEqual(expect.arrayContaining([
        'skip-link', 'random-btn', 'theme-toggle-btn', 'mermaid-source', 'splitter',
        'mode-beautiful', 'svg-code', 'copy-svg-btn', 'export-btn',
      ]));
      expect(reached).not.toContain('svg-code-highlight'); // Hidden from assistive technology
    });
  });
}

for (const width of [320, 768]) {
  test(`does not scroll sideways at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await openApp(page);
    await renderDiagram(page, FLOWCHART);
    const root = page.locator('html');
    expect(await root.evaluate((e) => e.scrollWidth - e.clientWidth)).toBe(0);
  });
}

test('the SVG format can be changed with the keyboard after rendering', async ({ page }) => {
  await openApp(page);
  await renderDiagram(page, FLOWCHART);
  const beautiful = page.getByRole('radio', { name: /^Beautiful/ });
  await expect(beautiful).toBeChecked();
  await beautiful.press('ArrowRight');
  await expect(page.getByRole('radio', { name: /^Optimized/ })).toBeChecked();
});

test.describe('Forced colours', () => {
  test.use({ contextOptions: { forcedColors: 'active' } });

  test('the SVG code can be read', async ({ page }) => {
    await openApp(page);
    // Measured in a screenshot, because two layers of text could cover each other
    const colors = await countColors(page, await page.locator('#svg-code').screenshot());
    const total = colors.reduce((sum, { count }) => sum + count, 0);
    const [{ color: background }] = colors;
    const readable = colors
      .filter(({ color }) => contrastOn(`rgb(${color})`, background) >= 4.5)
      .reduce((sum, { count }) => sum + count, 0);
    expect(readable / total).toBeGreaterThan(0.02);
  });
});
