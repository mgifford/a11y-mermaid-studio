/*
 * AGPL-3.0-or-later License - See LICENSE file for full text
 * Copyright (c) 2026 Mike Gifford
 *
 * Checks the colours that the app really uses: the theme variables given to
 * Mermaid, and the custom properties in styles.css.
 */

import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import path from 'path';
import {
  CATEGORY_COLORS,
  CATEGORY_LABEL,
  DIAGRAM_BACKGROUND,
  THEME_CSS,
  THEME_VARIABLES,
  buildDarkThemeSource,
  lightenBlackOutlines,
  prefixReferencedIds,
} from '../mermaid-theme.js';

const read = (file) => readFileSync(path.resolve(process.cwd(), file), 'utf8');
const css = read('styles.css');
const html = read('index.html');

const channels = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const luminance = (hex) => {
  const [r, g, b] = channels(hex)
    .map((v) => v / 255)
    .map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a, b) => {
  const [dark, light] = [luminance(a), luminance(b)].sort((x, y) => x - y);
  return (light + 0.05) / (dark + 0.05);
};
// The CSS filter that Mermaid puts on timeline boxes
const brighten = (hex) => `#${channels(hex)
  .map((v) => Math.min(255, Math.round(v * 1.2)).toString(16).padStart(2, '0'))
  .join('')}`;

describe.each(['light', 'dark'])('Diagram colours: %s', (mode) => {
  const v = THEME_VARIABLES[mode];
  const background = DIAGRAM_BACKGROUND[mode];

  it.each(CATEGORY_COLORS[mode])('%s works with its label and on the background', (color) => {
    expect(contrast(color, CATEGORY_LABEL[mode])).toBeGreaterThanOrEqual(4.5);
    expect(contrast(brighten(color), CATEGORY_LABEL[mode])).toBeGreaterThanOrEqual(4.5);
    expect(contrast(color, background)).toBeGreaterThanOrEqual(3);
  });

  it('gives all twelve categories a colour and a label', () => {
    for (let i = 0; i < 12; i += 1) {
      expect(v[`cScale${i}`]).toBe(CATEGORY_COLORS[mode][i]);
      expect(v[`cScaleLabel${i}`]).toBe(CATEGORY_LABEL[mode]);
      expect(v[`pie${i + 1}`]).toBe(CATEGORY_COLORS[mode][i]);
    }
  });

  it('has readable text on every kind of Gantt bar', () => {
    expect(contrast(v.taskTextColor, v.taskBkgColor)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(v.taskTextColor, v.critBkgColor)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(v.taskTextDarkColor, v.activeTaskBkgColor)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(v.taskTextDarkColor, v.doneTaskBkgColor)).toBeGreaterThanOrEqual(4.5);
  });

  it('does not draw timeline lines in the background colour', () => {
    const color = THEME_CSS[mode].match(/\.lineWrapper line \{ stroke: (#[0-9a-f]{6})/)[1];
    expect(contrast(color, background)).toBeGreaterThanOrEqual(3);
  });

  it('has a visible border on every kind of Gantt bar', () => {
    for (const name of ['task', 'activeTask', 'doneTask', 'crit']) {
      expect(contrast(v[`${name}BorderColor`], background)).toBeGreaterThanOrEqual(3);
    }
  });
});

describe('Dark diagram source', () => {
  const init = (source) => JSON.parse(source.match(/%%\{init: (.*)\}%%/)[1]);

  it('adds the dark theme and its colours', () => {
    const source = buildDarkThemeSource('pie\n "a" : 1');
    expect(init(source)).toEqual({ theme: 'dark', themeVariables: THEME_VARIABLES.dark, themeCSS: THEME_CSS.dark });
    expect(source.endsWith('\npie\n "a" : 1')).toBe(true);
  });

  it('replaces an existing init directive', () => {
    const source = buildDarkThemeSource("%%{init: {'theme': 'forest'}}%%\npie");
    expect(source).not.toContain('forest');
    expect(source.match(/%%\{/g)).toHaveLength(1);
  });

  it('keeps YAML front matter first', () => {
    const source = buildDarkThemeSource('---\ntitle: T\n---\nflowchart TD\n A --> B');
    expect(source).toMatch(/^---\ntitle: T\n---\n%%\{init: .*\}%%\nflowchart TD/);
  });
});

describe('Black outlines in the dark diagram', () => {
  it('are lightened only where they are set inline', () => {
    expect(lightenBlackOutlines('<rect style="fill: none; stroke: black !important"/><path stroke="black"/>'))
      .toBe('<rect style="fill: none; stroke: #aaaaaa !important"/><path stroke="black"/>');
  });
});

describe('Ids in the dark diagram', () => {
  it('renames markers where they are defined, styled and used', () => {
    const svg = '<svg id="dark"><style>#dark #arrowhead path{fill:red}#arrowhead-b{fill:#abc}</style>'
      + '<marker id="arrowhead"/><marker id="dark-end"/><g id="other"/>'
      + '<path marker-end="url(#arrowhead)"/><path marker-end="url(#dark-end)"/></svg>';
    expect(prefixReferencedIds(svg, 'dark')).toBe(
      '<svg id="dark"><style>#dark #dark-arrowhead path{fill:red}#arrowhead-b{fill:#abc}</style>'
      + '<marker id="dark-arrowhead"/><marker id="dark-end"/><g id="other"/>'
      + '<path marker-end="url(#dark-arrowhead)"/><path marker-end="url(#dark-end)"/></svg>',
    );
  });
});

describe('Page colours in styles.css', () => {
  const block = (selector) => {
    const start = css.indexOf(`${selector} {`);
    expect(start).toBeGreaterThan(-1);
    const body = css.slice(start, css.indexOf('}', start));
    return Object.fromEntries(
      [...body.matchAll(/--color-([\w-]+):\s*(#[0-9a-f]{6})/gi)].map((m) => [m[1], m[2]]),
    );
  };
  const light = block(':root');
  const systemDark = block(':root:not([data-theme="light"])');
  const chosenDark = block('html[data-theme="dark"]');

  it('uses the same dark colours for the system setting and the theme button', () => {
    expect(chosenDark).toEqual(systemDark);
  });

  it.each([['light', light], ['dark', { ...light, ...chosenDark }]])('%s theme', (_name, c) => {
    for (const text of ['text', 'muted', 'primary', 'success', 'error', 'info']) {
      expect(contrast(c[text], c.bg), text).toBeGreaterThanOrEqual(4.5);
    }
    for (const button of ['primary', 'primary-hover']) {
      expect(contrast(c['on-primary'], c[button]), button).toBeGreaterThanOrEqual(4.5);
    }
    for (const edge of ['control-border', 'focus']) {
      expect(contrast(c[edge], c.bg), edge).toBeGreaterThanOrEqual(3);
    }
  });
});

describe('Page structure', () => {
  it('does not give visible-text buttons a different accessible name (WCAG 2.5.3)', () => {
    for (const id of ['copy-svg-btn', 'export-btn']) {
      expect(html.match(new RegExp(`<button id="${id}"[^>]*>`))[0]).not.toContain('aria-label');
    }
  });

  it('updates the size hints without removing the radio buttons in the same labels', () => {
    const app = read('app.js');
    expect(app).not.toMatch(/(beautiful|optimized)Label\.innerHTML/);
    expect(html).toContain('id="size-beautiful"');
    expect(html).toContain('id="size-optimized"');
  });

  it('passes the colours to Mermaid', () => {
    expect(read('app.js')).toContain('themeVariables: THEME_VARIABLES.light');
    expect(contrast(THEME_CSS.light.match(/#[0-9a-f]{6}/)[0], '#ffffff')).toBeGreaterThanOrEqual(3);
  });
});
