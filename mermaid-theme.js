/*
 * AGPL-3.0-or-later License - See LICENSE file for full text
 * Copyright (c) 2026 Mike Gifford
 */

/**
 * Colours for the light and dark diagrams.
 *
 * These override the parts of Mermaid's `default` and `dark` themes that do not
 * meet WCAG 2.2 AA contrast: 4.5:1 for text (SC 1.4.3), and 3:1 for the lines
 * and shapes that are needed to understand a diagram (SC 1.4.11).
 * tests/mermaid-theme.test.js checks the pairs.
 */

export const DIAGRAM_BACKGROUND = { light: '#ffffff', dark: '#1a1a1a' };

// Mermaid uses these for branches, sections and slices, with the label on top.
// Timelines brighten them by 20%, so the light set needs some extra contrast.
export const CATEGORY_COLORS = {
  light: [
    '#1f4e9c', '#7a2a6b', '#0b5345', '#7b341e', '#4a3a9e', '#5b4300',
    '#8b1e3f', '#14532d', '#374151', '#6b21a8', '#0c4a6e', '#5f370e',
  ],
  dark: [
    '#8ecbff', '#f5b0e0', '#7fe0c3', '#ffb68a', '#c3b8ff', '#f0d264',
    '#ffa8b8', '#9be29b', '#c9d1d9', '#e0b0ff', '#86d9f0', '#e6c49c',
  ],
};
export const CATEGORY_LABEL = DIAGRAM_BACKGROUND;

function categoryVariables(mode) {
  const label = CATEGORY_LABEL[mode];
  const variables = {
    pieOpacity: '1',
    pieSectionTextColor: label,
    pieStrokeColor: label, // Separates neighbouring slices
  };
  CATEGORY_COLORS[mode].forEach((color, i) => {
    variables[`cScale${i}`] = color;
    variables[`cScaleLabel${i}`] = label;
    variables[`pie${i + 1}`] = color;
    if (i < 8) {
      variables[`git${i}`] = color;
      variables[`gitBranchLabel${i}`] = label;
      // The outline of a highlighted commit
      variables[`gitInv${i}`] = mode === 'dark' ? '#ffffff' : '#000000';
    }
  });
  return variables;
}

export const THEME_VARIABLES = {
  light: {
    ...categoryVariables('light'),
    pieOuterStrokeColor: '#595959',
    actorBorder: '#6b5fb8',
    actorLineColor: '#767676',
    labelBoxBorderColor: '#6b5fb8',
    noteBorderColor: '#767633',
    clusterBorder: '#767633',
    requirementBorderColor: '#6b5fb8',
    tagLabelBorder: '#6b5fb8',
    // Gantt: white text on normal and critical bars, black on active and done bars
    taskTextColor: '#ffffff',
    taskTextLightColor: '#ffffff',
    taskTextDarkColor: '#000000',
    taskBkgColor: '#4a50b5',
    taskBorderColor: '#2f348a',
    activeTaskBkgColor: '#bfc7ff',
    activeTaskBorderColor: '#4a50b5',
    doneTaskBkgColor: '#d3d3d3',
    doneTaskBorderColor: '#595959',
    critBkgColor: '#b91c1c',
    critBorderColor: '#7f1d1d',
  },
  dark: {
    ...categoryVariables('dark'),
    pieOuterStrokeColor: '#aaaaaa',
    edgeLabelBackground: '#333333',
    noteTextColor: '#ffffff',
    noteBorderColor: '#aaaaaa',
    clusterBorder: '#aaaaaa',
    tagLabelBorder: '#aaaaaa',
    commitLabelColor: '#ffffff',
    // Gantt: Mermaid uses one colour for text on active and done bars and for text
    // next to a bar, so all bars are dark and stand out by their borders
    taskTextColor: '#ffffff',
    taskTextLightColor: '#ffffff',
    taskTextDarkColor: '#ffffff',
    taskTextOutsideColor: '#ffffff',
    taskBkgColor: '#3d3a78',
    taskBorderColor: '#a89ef5',
    activeTaskBkgColor: '#1f4e79',
    activeTaskBorderColor: '#8ecbff',
    doneTaskBkgColor: '#4a4a4a',
    doneTaskBorderColor: '#b0b0b0',
    critBkgColor: '#8b1a1a',
    critBorderColor: '#ff9a9a',
    sectionBkgColor: '#262626',
    sectionBkgColor2: '#262626',
    altSectionBkgColor: '#1a1a1a',
    excludeBkgColor: '#404040',
  },
};

// For colours that Mermaid hard-codes, and that no theme variable changes
export const THEME_CSS = {
  light: '.face { stroke: #757575; } .commit-label-bkg { opacity: 1; }'
    // Timelines draw these lines in the label colour, which is the background here
    + ' .lineWrapper line { stroke: #333333 !important; }',
  dark: '.commit-label-bkg { opacity: 1; }'
    + ' .lineWrapper line { stroke: #d3d3d3 !important; }',
};

/**
 * Build a copy of the Mermaid source with the dark theme injected.
 * Strips an existing %%{init: ...}%% directive so ours takes effect.
 * Used only for the dark preview pane; the light SVG is the one to export.
 *
 * The directive goes after YAML front matter, which Mermaid only recognises at
 * the very start of the source.
 */
export function buildDarkThemeSource(mermaidSource) {
  const frontMatter = mermaidSource.match(/^\s*---\s*\n[\s\S]*?\n\s*---\s*\n/)?.[0] ?? '';
  const diagram = mermaidSource
    .slice(frontMatter.length)
    .replace(/^\s*%%\{\s*init(?:ialize)?\s*:[\s\S]*?\}%%\s*\n?/, '');
  const init = JSON.stringify({
    theme: 'dark',
    themeVariables: THEME_VARIABLES.dark,
    themeCSS: THEME_CSS.dark,
  });
  return `${frontMatter}%%{init: ${init}}%%\n${diagram}`;
}

/** Lighten the outline of class diagram namespaces, which Mermaid sets inline to black */
export function lightenBlackOutlines(svg) {
  return svg.replace(/(style="[^"]*\bstroke:\s*)black\b/g, '$1#aaaaaa');
}

/**
 * Prefix the ids of the markers and symbols that an SVG refers to.
 *
 * Mermaid gives some of them fixed ids, such as "arrowhead". With two diagrams
 * in one page, the second would use the markers, and so the colours, of the first.
 */
export function prefixReferencedIds(svg, prefix) {
  const ids = new Set(
    [...svg.matchAll(/(?:url\(#|href="#)([\w-]+)/g)]
      .map((match) => match[1])
      .filter((id) => !id.startsWith(prefix) && svg.includes(`id="${id}"`)),
  );
  return [...ids].reduce(
    (result, id) => result
      .replaceAll(`id="${id}"`, `id="${prefix}-${id}"`)
      .replace(new RegExp(`#${id}(?![\\w-])`, 'g'), `#${prefix}-${id}`),
    svg,
  );
}
