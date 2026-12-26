/*
 * AGPL-3.0-or-later License - See LICENSE file for full text
 * Copyright (c) 2026 Mike Gifford
 */

import { expect } from '@playwright/test';
import { readFileSync } from 'fs';
import { MERMAID_FILE, MERMAID_URL } from './download-mermaid.js';

export const EXAMPLES = JSON.parse(readFileSync('examples/manifest.json', 'utf8')).examples;
export const readExample = (example) => readFileSync(`examples/${example.file}`, 'utf8');

/**
 * Open the app and wait for its first diagram.
 *
 * Only Mermaid is available from outside. The app has fallbacks for its SVG
 * formatters, and Sa11y adds its own panel, which is not ours to test.
 */
export async function openApp(page) {
  await page.route(/^https:/, (route) => (
    route.request().url() === MERMAID_URL
      ? route.fulfill({ path: MERMAID_FILE, contentType: 'text/javascript' })
      : route.abort()
  ));
  await page.goto('/');
  await expect(page.locator('#preview-dark svg')).toBeVisible({ timeout: 15000 });
}

/** Type a diagram into the editor and wait until both previews show it */
export async function renderDiagram(page, source) {
  const title = source.match(/%%\s*accTitle\s*(.+)/)[1].trim();
  const editor = page.locator('#mermaid-source');
  await editor.fill('');
  await expect(page.locator('.preview-pane svg')).toHaveCount(0);
  await editor.fill(source);
  for (const pane of ['#preview-light', '#preview-dark']) {
    await expect(page.locator(`${pane} svg > title`)).toHaveText(title);
  }
}

const luminance = (color) => {
  const [r, g, b] = color
    .map((v) => v / 255)
    .map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};

/** WCAG contrast of a CSS rgb()/rgba() colour, with opacity, on an [r, g, b] background */
export function contrastOn(cssColor, background, opacity = 1) {
  const [r, g, b, alpha = 1] = cssColor.match(/[\d.]+/g).map(Number);
  const a = alpha * opacity;
  const color = [r, g, b].map((v, i) => v * a + background[i] * (1 - a));
  const [dark, light] = [luminance(color), luminance(background)].sort((x, y) => x - y);
  return (light + 0.05) / (dark + 0.05);
}

/** Count the colours in a screenshot, as [r, g, b], most common first */
export function countColors(page, screenshot) {
  return page.evaluate(async (base64) => {
    const image = new Image();
    image.src = `data:image/png;base64,${base64}`;
    await image.decode();
    const canvas = new OffscreenCanvas(image.width, image.height);
    const context = canvas.getContext('2d');
    context.drawImage(image, 0, 0);
    const pixels = context.getImageData(0, 0, image.width, image.height).data;
    const counts = new Map();
    for (let i = 0; i < pixels.length; i += 4) {
      const color = pixels.slice(i, i + 3).join();
      counts.set(color, (counts.get(color) || 0) + 1);
    }
    return [...counts]
      .sort((a, b) => b[1] - a[1])
      .map(([color, count]) => ({ color: color.split(',').map(Number), count }));
  }, screenshot.toString('base64'));
}

/**
 * Find text in a preview with less than 4.5:1 contrast.
 *
 * axe-core skips most SVG text, because it cannot tell what is behind it. This
 * hides the text, takes a screenshot, and compares the text colour with every
 * colour that fills a good part of the area behind the text.
 */
export async function findLowContrastText(page, pane) {
  const hideText = await page.addStyleTag({
    content: `
      #toast-container { display: none; }
      ${pane} svg :is(text, tspan) { visibility: hidden !important; }
      ${pane} svg foreignObject * { -webkit-text-fill-color: transparent !important; }`,
  });
  const screenshot = await page.locator(pane).screenshot();

  const texts = await page.evaluate(async ([selector, base64]) => {
    const image = new Image();
    image.src = `data:image/png;base64,${base64}`;
    await image.decode();
    const canvas = Object.assign(document.createElement('canvas'), {
      width: image.width,
      height: image.height,
    });
    const context = canvas.getContext('2d');
    context.drawImage(image, 0, 0);
    const pixels = context.getImageData(0, 0, image.width, image.height).data;

    const paneElement = document.querySelector(selector);
    const origin = paneElement.getBoundingClientRect();
    const walker = document.createTreeWalker(paneElement.querySelector('svg'), NodeFilter.SHOW_TEXT);
    const found = [];

    while (walker.nextNode()) {
      const node = walker.currentNode;
      const element = node.parentElement;
      if (!node.data.trim() || element.closest('style, title, desc, defs')) continue;
      const range = document.createRange();
      range.selectNodeContents(node);
      const box = range.getBoundingClientRect();
      if (box.width < 1) continue;

      const counts = new Map();
      let total = 0;
      for (let y = Math.max(0, Math.floor(box.top - origin.top)); y < Math.min(image.height, box.bottom - origin.top); y += 2) {
        for (let x = Math.max(0, Math.floor(box.left - origin.left)); x < Math.min(image.width, box.right - origin.left); x += 2) {
          const i = (y * image.width + x) * 4;
          const color = pixels.slice(i, i + 3).join();
          counts.set(color, (counts.get(color) || 0) + 1);
          total += 1;
        }
      }

      let opacity = 1;
      for (let e = element; e !== paneElement; e = e.parentElement) opacity *= getComputedStyle(e).opacity;
      const style = getComputedStyle(element);
      found.push({
        text: node.data.trim(),
        color: element.closest('text') ? style.fill : style.color,
        opacity,
        backgrounds: [...counts]
          .filter(([, count]) => count / total > 0.12)
          .map(([color]) => color.split(',').map(Number)),
      });
    }
    return found;
  }, [pane, screenshot.toString('base64')]);
  await hideText.evaluate((style) => style.remove());

  // An empty list must mean "no problems", not "nothing was measured"
  expect(texts.filter((t) => t.backgrounds.length).length).toBeGreaterThan(0);

  return texts.flatMap(({ text, color, opacity, backgrounds }) => backgrounds
    .map((background) => [background, contrastOn(color, background, opacity)])
    .filter(([, ratio]) => ratio < 4.5)
    .map(([background, ratio]) => `"${text}": ${ratio.toFixed(2)}:1, ${color} on rgb(${background})`));
}

/** Find connecting lines in a preview with less than 3:1 contrast with its background */
export async function findLowContrastLines(page, pane) {
  const { background, lines } = await page.evaluate((selector) => {
    const paneElement = document.querySelector(selector);
    return {
      background: getComputedStyle(paneElement).backgroundColor,
      // Mind maps and timelines underline their boxes with .node-line, as decoration
      lines: [...paneElement.querySelectorAll('svg :is(line, path):not([class*="node-line"])')]
        .map((element) => ({ element, style: getComputedStyle(element) }))
        .filter(({ element, style }) => (
          (element.localName === 'line' || style.fill === 'none')
          && style.stroke !== 'none' && parseFloat(style.strokeWidth) > 0
        ))
        .map(({ element, style }) => ({
          name: `${element.localName}.${element.getAttribute('class') || element.parentElement.getAttribute('class')}`,
          color: style.stroke,
          opacity: Number(style.strokeOpacity),
        })),
    };
  }, pane);
  const rgb = background.match(/\d+/g).slice(0, 3).map(Number);
  return [...new Set(lines
    .map(({ name, color, opacity }) => [name, color, contrastOn(color, rgb, opacity)])
    .filter(([, , ratio]) => ratio < 3)
    .map(([name, color, ratio]) => `${name}: ${ratio.toFixed(2)}:1, ${color}`))];
}
