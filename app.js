/*
 * AGPL-3.0-or-later License - See LICENSE file for full text
 * Copyright (c) 2026 Mike Gifford
 */

/**
 * A11y Mermaid Studio
 * Transforms Mermaid diagrams into WCAG 2.2 AA-compliant, accessible SVGs
 * 
 * Core responsibilities:
 * - Load Mermaid source from user input
 * - Render Mermaid diagram as SVG via CDN
 * - Apply accessibility transformations per normative specs
 * - Validate contrast ratios (WCAG + APCA)
 * - Support light/dark mode preview
 * - Export final accessible SVG
 */

import { createModelSession, getModelState, sanitizeNarrativeHtml } from './browser-ai.js';

// Import xml-formatter for beautification
let xmlFormatter = null;

// Import SVGO for optimization
let SVGO = null;

const CONFIG = {
  mermaidVersion: '10.7.0',
  // Bump to 10.7.x to support newer diagram types like xychart and timeline
  mermaidCDN: 'https://cdn.jsdelivr.net/npm/mermaid@10.7.0/dist/mermaid.min.js',
  xmlFormatterCDN: 'https://esm.sh/xml-formatter@3.6.0',
  svgoCDN: 'https://esm.sh/svgo@3.2.0/dist/svgo.browser.js',
  examplesManifest: './examples/manifest.json',
};

// Fallback inline examples used when manifest fetch fails (e.g., file:// origin)
const INLINE_EXAMPLES = {
  'flowchart-inline.mmd': `flowchart TD
    A[Start]
    B[Process]
    C[End]
    A --> B --> C

%%accTitle Inline flowchart demo
%%accDescr Simple three-step flow from start to process to end
`,
  'gantt-inline.mmd': `gantt
    dateFormat  YYYY-MM-DD
    title Inline Gantt Demo
    section Phase 1
    Task A     :a1, 2024-01-01, 7d
    Task B     :after a1, 5d

%%accTitle Inline Gantt demo
%%accDescr Two tasks showing simple dependency from Task A to Task B
`,
};

const UNSUPPORTED_DIAGRAM_TYPES = new Set(['xychart']);

function isDiagramTypeSupported(type) {
  if (!type) return true;
  const normalized = String(type).trim().toLowerCase();
  return !UNSUPPORTED_DIAGRAM_TYPES.has(normalized);
}

const STATE = {
  svgMode: 'beautiful', // 'beautiful' or 'optimized'
  currentSvg: '', // Raw SVG from Mermaid (light theme)
  darkSvg: '',    // Dark-themed SVG for dark preview pane
  beautifiedSvg: '', // Formatted version
  optimizedSvg: '', // Optimized version
  userEdited: false, // Tracks whether user has edited the Mermaid source
  lastPreviewToastMs: 0,
  // AI enhancement state
  aiAvailable: false,
  aiModelState: 'unsupported', // see getModelState() in browser-ai.js
  aiEnabled: null, // null = not asked, true = enabled, false = disabled
  aiAudience: 'general', // 'general', 'technical', 'nontechnical', 'students', 'executives'
  aiUsageCount: 0,
  aiLastUsedAt: null,
  aiLastOutcome: null,
  aiLastResponseLength: 0,
  aiLastResponsePreview: '',
};

/**
 * Initialize the application
 */
async function initializeApp() {
  console.log('A11y Mermaid Studio initializing...');
  
  try {
    // Load required libraries from CDN
    await Promise.all([
      loadMermaid(),
      loadXmlFormatter(),
      loadSVGO(),
      // The first answer can take a second, so do not make the page wait for it separately
      checkBrowserAIAvailability()
    ]);
    console.log('[Init] Libraries loaded successfully');

    // Load AI preferences from localStorage
    loadAIPreferences();
    if (STATE.aiModelState !== 'available') {
      // Chrome removes models that go unused. Downloading one again is the user's choice.
      STATE.aiEnabled = false;
    }

    // Seed empty highlight layer
    renderSvgHighlight('');
    
    // Set up event listeners
    attachEventListeners();
    setupSplitter();
    initializeThemeToggle();
    console.log('[Init] Event listeners and theme initialized');
    
      // Load any previously saved diagram from localStorage (only user-edited diagrams are restored)
      const restored = restoreLastDiagram();

      // If editor is empty or we skipped restore, load a random example automatically
      const sourceInput = document.getElementById('mermaid-source');
      if (sourceInput && !sourceInput.value.trim()) {
        console.log('[Init] Editor empty, loading random example...');
        try {
          const example = await loadRandomExampleIntoEditor();
          console.log('[Init] Random example loaded into editor, length:', example.length);
          console.log('[Init] Rendering loaded example...');
          const renderOk = await validateAndRender();
          console.log('[Init] Random example validateAndRender returned:', renderOk);
          console.log('[Init] Final STATE - currentSvg:', STATE.currentSvg?.length || 0, 'beautifiedSvg:', STATE.beautifiedSvg?.length || 0);
        } catch (e) {
          console.error('[Init] Failed to load random example:', e);
          showError(`Failed to load example: ${e.message}`);
        }
      } else if (restored) {
        // Render whatever we restored so the previews are in sync
        console.log('[Init] Content restored, rendering...');
        const renderOk = await validateAndRender();
        console.log('[Init] Restored content validateAndRender returned:', renderOk);
        console.log('[Init] Final STATE - currentSvg:', STATE.currentSvg?.length || 0, 'beautifiedSvg:', STATE.beautifiedSvg?.length || 0);
      } else {
        console.log('[Init] Editor has content but not from restore, not auto-rendering');
      }
    
    console.log('Application ready');
    exposeAIConsoleHelpers();
  } catch (error) {
    console.error('[Init] Fatal initialization error:', error);
    showError(`Initialization failed: ${error.message}`);
  }
}

/**
 * Dynamically load Mermaid from CDN
 */
async function loadMermaid() {
  return new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = CONFIG.mermaidCDN;
    script.async = true;
    script.onload = () => {
      // Initialize Mermaid with accessibility-preserving defaults
      window.mermaid.initialize({
        startOnLoad: false,
        theme: 'default',
        securityLevel: 'loose',
        pie: {
          showData: true,
          useMaxWidth: true
        }
      });
      resolve();
    };
    script.onerror = () => reject(new Error('Failed to load Mermaid'));
    document.head.appendChild(script);
  });
}

/**
 * Dynamically load xml-formatter from CDN
 */
async function loadXmlFormatter() {
  try {
    const module = await import(CONFIG.xmlFormatterCDN);
    xmlFormatter = module.default;
    console.log('xml-formatter loaded');
  } catch (e) {
    console.warn('Failed to load xml-formatter, using fallback:', e);
  }
}

/**
 * Dynamically load SVGO from CDN
 */
async function loadSVGO() {
  try {
    const module = await import(CONFIG.svgoCDN);
    SVGO = module;
    console.log('SVGO loaded');
  } catch (e) {
    console.warn('Failed to load SVGO, using fallback:', e);
  }
}

/**
 * Render Mermaid source to SVG
 */
async function renderMermaidDiagram(mermaidSource) {
  try {
    console.log('[renderMermaid] Starting render, source length:', mermaidSource.length);
    console.log('[renderMermaid] First 100 chars:', mermaidSource.substring(0, 100));
    
    if (!window.mermaid) {
      throw new Error('Mermaid library not loaded');
    }
    
    const { svg } = await window.mermaid.render('mermaid-diagram', mermaidSource);
    console.log('[renderMermaid] Success! SVG length:', svg.length);
    console.log('[renderMermaid] SVG preview:', svg.substring(0, 150) + '...');
    return svg;
  } catch (error) {
    console.error('[renderMermaid] Error:', error);
    const diagramType = detectDiagramType(mermaidSource) || 'unknown';
    const baseMessage = error?.message || String(error) || 'Unknown render error';
    const hint = diagramType === 'xychart'
      ? 'XY chart requires the Mermaid xychart plugin; loading failed.'
      : '';
    throw new Error(`Invalid Mermaid syntax: ${baseMessage}${hint ? ` (${hint})` : ''}`);
  }
}

/**
 * Build a copy of the Mermaid source with the dark theme injected.
 * Strips any existing %%{init: ...}%% directive so ours takes effect.
 * Used only for rendering the dark-mode preview pane; the canonical
 * light-themed SVG is stored in STATE.currentSvg for export.
 *
 * Note: Only the first %%{init}%% directive (at the start of the source)
 * is stripped. Multiple directives are extremely rare in practice.
 */
function buildDarkThemeSource(mermaidSource) {
  // Remove an existing %%{init: ...}%% front-matter directive (multiline-safe)
  const withoutInit = mermaidSource.replace(/^\s*%%\{init:[\s\S]*?\}%%\s*\n?/, '');
  return `%%{init: {'theme': 'dark'}}%%\n${withoutInit}`;
}

/**
 * Render a dark-themed SVG for the dark preview pane.
 * Returns null (never an empty string) on failure so the caller can fall back
 * safely via the `|| sizedSvg` guard in validateAndRender.
 *
 * Sequential safety: validateAndRender awaits this call before returning, so
 * concurrent renders with the same element ID cannot occur in normal usage.
 */
async function renderDarkModeVersion(mermaidSource, metadata) {
  try {
    const darkSource = buildDarkThemeSource(mermaidSource);
    // Use a separate element ID so Mermaid's cleanup does not interfere with
    // the light-theme render that used 'mermaid-diagram'.
    const { svg } = await window.mermaid.render('mermaid-diagram-dark', darkSource);
    const accessibleDarkSvg = applyAccessibilityTransformations(svg, metadata);
    return ensureViewBox(accessibleDarkSvg) || null;
  } catch (e) {
    console.warn('[renderDarkModeVersion] Failed to render dark SVG, falling back to light:', e);
    return null;
  }
}

/**
 * Parse and validate Mermaid metadata
 */
function parseMermaidMetadata(mermaidSource) {
  const titleMatch = mermaidSource.match(/%%\s*accTitle\s*(.+)/);
  const descMatch = mermaidSource.match(/%%\s*accDescr\s*(.+)/);
  
  return {
    title: titleMatch ? titleMatch[1].trim() : null,
    description: descMatch ? descMatch[1].trim() : null,
  };
}

/**
 * Generate unique IDs for accessibility elements
 */
function generateUniqueId(prefix = 'a11y') {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`;
}

/**
 * Apply accessibility transformations to SVG
 * Implements Carie Fisher Pattern 11: <svg> + role="img" + <title> + <desc> + aria-labelledby
 */
function applyAccessibilityTransformations(svgString, metadata) {
  const parser = new DOMParser();
  const doc = parser.parseFromString(svgString, 'image/svg+xml');
  const svg = doc.documentElement;
  
  // Ensure required root attributes
  svg.setAttribute('role', 'img');
  
  // Generate IDs if not present
  const titleId = generateUniqueId('title');
  const descId = generateUniqueId('desc');
  
  // Remove existing title/desc if present
  const existingTitle = svg.querySelector('title');
  const existingDesc = svg.querySelector('desc');
  if (existingTitle) existingTitle.remove();
  if (existingDesc) existingDesc.remove();
  
  // Create and prepend title element (required by Pattern 11)
  if (metadata.title) {
    const title = document.createElementNS('http://www.w3.org/2000/svg', 'title');
    title.id = titleId;
    title.textContent = metadata.title;
    svg.insertBefore(title, svg.firstChild);
  }
  
  // Create and prepend desc element (required by Pattern 11)
  if (metadata.description) {
    const desc = document.createElementNS('http://www.w3.org/2000/svg', 'desc');
    desc.id = descId;
    desc.textContent = metadata.description;
    svg.insertBefore(desc, svg.querySelector('title')?.nextSibling || svg.firstChild);
  }
  
  // Set aria-labelledby to both title and description (Pattern 11 recommendation)
  if (metadata.title && metadata.description) {
    svg.setAttribute('aria-labelledby', `${titleId} ${descId}`);
  } else if (metadata.title) {
    svg.setAttribute('aria-labelledby', titleId);
  }
  
  // Apply flowchart-specific transformations (Léonie Watson / Ashley Sheridan pattern)
  applyFlowchartSemantics(svg);

  // Apply mindmap-specific transformations (list semantics instead of tree/treeitem)
  applyMindmapSemantics(svg);
  
  // Preserve xmlns namespace for standalone SVG usage
  svg.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
  
  return new XMLSerializer().serializeToString(doc);
}

/**
 * Ensure the SVG has a viewBox so it renders with visible dimensions
 */
function ensureViewBox(svgString) {
  if (!svgString) return svgString;

  const temp = document.createElement('div');
  temp.style.position = 'absolute';
  temp.style.left = '-9999px';
  temp.style.top = '-9999px';
  temp.innerHTML = svgString;

  const svg = temp.querySelector('svg');
  if (!svg) return svgString;
  if (svg.hasAttribute('viewBox')) return svgString;

  let appended = false;
  try {
    document.body.appendChild(temp);
    appended = true;
    const bbox = svg.getBBox();
    const width = parseFloat(svg.getAttribute('width')) || bbox.width || 300;
    const height = parseFloat(svg.getAttribute('height')) || bbox.height || 150;
    if (width > 0 && height > 0) {
      svg.setAttribute('viewBox', `0 0 ${width} ${height}`);
      svg.removeAttribute('height');
      svg.style.width = '100%';
    }
    return svg.outerHTML;
  } catch (e) {
    console.warn('[ensureViewBox] Failed, returning original SVG', e);
    return svgString;
  } finally {
    if (appended && temp.parentNode) temp.parentNode.removeChild(temp);
  }
}

/**
 * Validate that SVG has actual content (not just empty groups)
 * Returns {valid: boolean, reason?: string}
 */
function validateSvgHasContent(svgString) {
  if (!svgString) {
    return { valid: false, reason: 'SVG is empty' };
  }

  try {
    const parser = new DOMParser();
    const doc = parser.parseFromString(svgString, 'image/svg+xml');
    const svg = doc.documentElement;
  
    // Check for parser errors
    const parserError = doc.querySelector('parsererror');
    if (parserError) {
      return { valid: false, reason: 'SVG parsing error' };
    }
  
    // Look for actual content elements (not just empty g, title, desc, style, defs)
    const contentElements = svg.querySelectorAll('rect, circle, ellipse, line, polyline, polygon, path, text, image, use');
  
    if (contentElements.length === 0) {
      console.warn('[validateSvgHasContent] No content elements found. SVG structure:', svgString.substring(0, 500));
      return { valid: false, reason: 'Mermaid rendered an empty diagram. This usually means the diagram syntax is incomplete or has errors that Mermaid silently ignored.' };
    }
  
    console.log('[validateSvgHasContent] Found', contentElements.length, 'content elements');
    return { valid: true };
  } catch (e) {
    console.error('[validateSvgHasContent] Validation error:', e);
    return { valid: false, reason: `SVG validation failed: ${e.message}` };
  }
}

/**
 * Validate SVG accessibility semantics against normative best practices.
 *
 * Checks:
 *  – Carie Fisher Pattern 11 (https://cariefisher.com/a11y-svg-updated/)
 *    • role="img" on SVG root
 *    • <title> element with a non-empty id
 *    • <desc> element with a non-empty id
 *    • aria-labelledby referencing both title and desc IDs
 *    • xmlns attribute for standalone SVG usage
 *    • No duplicate IDs within the SVG
 *  – Léonie Watson flowchart pattern (https://tink.uk/accessible-svg-flowcharts/)
 *    • role="list" container wrapping all flowchart nodes
 *    • role="listitem" on each node group
 *    • Per-node <title> element for individual accessible names
 *    • Decorative shapes hidden with aria-hidden="true"
 *    • Edge/arrow groups hidden with aria-hidden="true"
 *
 * Returns { valid: boolean, issues: string[], warnings: string[] }
 * `issues`   – failures that break accessibility (should block or prominently warn)
 * `warnings` – degraded accessibility (should advise)
 */
function validateSvgSemantics(svgString) {
  const issues = [];
  const warnings = [];

  if (!svgString) {
    return { valid: false, issues: ['SVG string is empty'], warnings };
  }

  let doc, svg;
  try {
    const parser = new DOMParser();
    doc = parser.parseFromString(svgString, 'image/svg+xml');
    svg = doc.documentElement;
  } catch (e) {
    return { valid: false, issues: [`SVG could not be parsed: ${e.message}`], warnings };
  }

  // Abort early on XML parse errors
  const parserError = doc.querySelector('parsererror');
  if (parserError) {
    return { valid: false, issues: ['SVG has XML parsing errors'], warnings };
  }

  // ── Pattern 11: role="img" ──────────────────────────────────────────────────
  if (svg.getAttribute('role') !== 'img') {
    issues.push('SVG root is missing role="img" (Carie Fisher Pattern 11)');
  }

  // ── Pattern 11: <title> ─────────────────────────────────────────────────────
  const titleEl = svg.querySelector(':scope > title');
  if (!titleEl) {
    issues.push('SVG is missing a <title> element as a direct child of <svg> (Pattern 11)');
  } else {
    if (!titleEl.id) {
      issues.push('<title> element has no id attribute (required for aria-labelledby)');
    }
    if (!titleEl.textContent.trim()) {
      issues.push('<title> element is empty (must have descriptive text)');
    }
  }

  // ── Pattern 11: <desc> ──────────────────────────────────────────────────────
  const descEl = svg.querySelector(':scope > desc');
  if (!descEl) {
    warnings.push('SVG is missing a <desc> element as a direct child of <svg> (Pattern 11 recommends one)');
  } else {
    if (!descEl.id) {
      issues.push('<desc> element has no id attribute (required for aria-labelledby)');
    }
    if (!descEl.textContent.trim()) {
      warnings.push('<desc> element is empty (should contain a longer description)');
    }
  }

  // ── Pattern 11: aria-labelledby ────────────────────────────────────────────
  const labelledBy = svg.getAttribute('aria-labelledby');
  if (!labelledBy) {
    issues.push('SVG root is missing aria-labelledby (Carie Fisher Pattern 11)');
  } else {
    const labelIds = labelledBy.trim().split(/\s+/);
    if (titleEl && titleEl.id && !labelIds.includes(titleEl.id)) {
      issues.push('aria-labelledby does not reference the <title> id');
    }
    if (descEl && descEl.id && !labelIds.includes(descEl.id)) {
      warnings.push('aria-labelledby does not reference the <desc> id (recommended by Pattern 11)');
    }
  }

  // ── xmlns for standalone SVG ────────────────────────────────────────────────
  if (!svg.getAttribute('xmlns')) {
    warnings.push('SVG is missing xmlns="http://www.w3.org/2000/svg" (required for standalone and <img> usage)');
  }

  // ── Duplicate IDs ───────────────────────────────────────────────────────────
  const allIdEls = svg.querySelectorAll('[id]');
  const idCounts = {};
  allIdEls.forEach(el => {
    const id = el.id;
    if (id) idCounts[id] = (idCounts[id] || 0) + 1;
  });
  const duplicates = Object.entries(idCounts).filter(([, count]) => count > 1).map(([id]) => id);
  if (duplicates.length > 0) {
    issues.push(`SVG contains duplicate IDs: ${duplicates.join(', ')} (IDs must be unique)`);
  }

  // ── Flowchart-specific: Léonie Watson pattern ───────────────────────────────
  const isFlowchart = !!svg.querySelector('[id^="flowchart-"]');
  if (isFlowchart) {
    // role="list" container
    const listContainer = svg.querySelector('[role="list"]');
    if (!listContainer) {
      issues.push('Flowchart is missing a role="list" container (Léonie Watson accessible flowchart pattern)');
    }

    // role="listitem" on nodes
    const nodeGroups = svg.querySelectorAll('g.node');
    if (nodeGroups.length > 0) {
      const nodesWithListitem = [...nodeGroups].filter(n => n.getAttribute('role') === 'listitem');
      if (nodesWithListitem.length === 0) {
        issues.push('Flowchart nodes are missing role="listitem" (Léonie Watson accessible flowchart pattern)');
      } else if (nodesWithListitem.length < nodeGroups.length) {
        warnings.push(`Only ${nodesWithListitem.length} of ${nodeGroups.length} flowchart nodes have role="listitem"`);
      }

      // Per-node <title>
      const nodesWithTitle = [...nodeGroups].filter(n => n.querySelector('title'));
      if (nodesWithTitle.length === 0) {
        issues.push('Flowchart nodes are missing per-node <title> elements (required for individual accessible names)');
      } else if (nodesWithTitle.length < nodeGroups.length) {
        warnings.push(`Only ${nodesWithTitle.length} of ${nodeGroups.length} flowchart nodes have a <title> element`);
      }

      // Decorative shapes inside nodes should be aria-hidden
      let unhiddenShapes = 0;
      nodeGroups.forEach(node => {
        node.querySelectorAll('rect, circle, ellipse, polygon, path').forEach(shape => {
          if (shape.getAttribute('aria-hidden') !== 'true') unhiddenShapes++;
        });
      });
      if (unhiddenShapes > 0) {
        warnings.push(`${unhiddenShapes} decorative shape(s) inside flowchart nodes are not hidden from the accessibility tree (add aria-hidden="true")`);
      }
    }

    // Edges should be aria-hidden
    const visibleEdges = [...svg.querySelectorAll('g.edgePath, g.edgeLabel')].filter(
      edge => edge.getAttribute('aria-hidden') !== 'true'
    );
    if (visibleEdges.length > 0) {
      warnings.push(`${visibleEdges.length} flowchart edge group(s) are not hidden from the accessibility tree (add aria-hidden="true")`);
    }
  }

  return { valid: issues.length === 0, issues, warnings };
}

/**
 * Update the render help panel with lint/parse hints
 */
function setRenderHelp(items) {
  const panel = document.getElementById('render-help');
  const list = document.getElementById('render-help-list');
  if (!panel || !list) return;

  list.innerHTML = '';
  if (!items || !items.length) {
    panel.setAttribute('hidden', '');
    return;
  }

  items.forEach((item) => {
    const li = document.createElement('li');
    li.textContent = item.line ? `Line ${item.line}: ${item.message}` : item.message;
    list.appendChild(li);
  });

  panel.removeAttribute('hidden');
}

/**
 * Lint Mermaid source for common authoring issues (best-effort)
 */
function lintMermaidSource(source, diagramType) {
  const warnings = [];
  const lines = source.split(/\n/);
  const findLineContaining = (pattern) => {
    const re = typeof pattern === 'string' ? new RegExp(pattern) : pattern;
    const idx = lines.findIndex((l) => re.test(l));
    return idx >= 0 ? idx + 1 : undefined;
  };
  const hasTitle = /%%\s*accTitle\s+.+/i.test(source);
  const hasDesc = /%%\s*accDescr\s+.+/i.test(source);
  if (!hasTitle || !hasDesc) {
    warnings.push({ message: 'Add %%accTitle and %%accDescr (accessibility required)' });
  }

  // Basic sanity checks per diagram type (lightweight heuristics)
  const trimmedType = (diagramType || '').toLowerCase();
  if (trimmedType === 'sequence') {
    if (!/participant\s+/i.test(source)) warnings.push({ message: 'Sequence: define participants' });
    if (!/->>|-->/i.test(source)) warnings.push({ message: 'Sequence: add at least one message arrow', line: findLineContaining(/->>|-->/) });
  }
  if (trimmedType === 'flowchart' || trimmedType === 'graph') {
    if (!/-->/i.test(source)) warnings.push({ message: 'Flowchart: add arrows between nodes' });
    // Detect unquoted node labels containing parentheses — these cause Mermaid parse errors.
    // e.g. A[Label (abbr)] fails; fix with A["Label (abbr)"]
    // Use a negative lookahead so already-quoted labels ["..."] and ['...'] are ignored.
    const unquotedParenLabel = /\[(?!["']).*?\(.*?\).*?\]/;
    if (unquotedParenLabel.test(source)) {
      warnings.push({
        message: 'Flowchart: node label contains parentheses without quotes. Wrap the label text in double quotes to avoid parse errors, e.g. ["Label (abbreviation)"]',
        line: findLineContaining(unquotedParenLabel), // closure uses `lines` from lintMermaidSource
      });
    }
  }
  if (trimmedType === 'gantt') {
    if (!/dateFormat/i.test(source)) warnings.push({ message: 'Gantt: set dateFormat', line: findLineContaining(/dateFormat/i) });
    if (!/section/i.test(source)) warnings.push({ message: 'Gantt: add at least one section/task' });
  }
  if (trimmedType === 'state') {
    if (!/\[\*\]/.test(source)) warnings.push({ message: 'State: include start/end markers [*]' });
  }

  // Generic structure guard
  if (!source.includes('\n')) warnings.push({ message: 'Add line breaks for readability and parsing' });

  return warnings;
}

/**
 * Try to extract a line number from a Mermaid parse error
 */
function extractMermaidErrorLine(err) {
  const hashLine = err?.hash?.loc?.first_line;
  if (typeof hashLine === 'number') return hashLine;
  const str = err?.str || err?.message || '';
  const match = /line\s+(\d+)/i.exec(str);
  if (match) return Number(match[1]);
  return undefined;
}
 

/**
 * Apply flowchart-specific accessibility semantics
 * Implements Léonie Watson's accessible flowchart pattern:
 * https://tink.uk/accessible-svg-flowcharts/
 * 
 * Key transformations:
 * - Wrap flowchart nodes in role="list" group
 * - Mark each node as role="listitem"
 * - Add <title> to each node with its text content
 * - Hide decorative shapes with aria-hidden="true"
 * - Hide arrows/connectors with aria-hidden="true"
 */
function extractNodeLabel(node) {
  // Collect potential text sources in order of reliability
  const candidates = [];

  // Text and tspans rendered by Mermaid
  node.querySelectorAll('text, tspan').forEach(el => {
    const value = el.textContent?.trim();
    if (value) candidates.push(value);
  });

  // Any embedded HTML (Mermaid sometimes uses foreignObject for labels)
  node.querySelectorAll('foreignObject').forEach(el => {
    const value = el.textContent?.replace(/\s+/g, ' ').trim();
    if (value) candidates.push(value);
  });

  // Attribute-based fallbacks
  const ariaLabel = node.getAttribute('aria-label');
  if (ariaLabel?.trim()) candidates.push(ariaLabel.trim());

  const dataLabel = node.getAttribute('data-label');
  if (dataLabel?.trim()) candidates.push(dataLabel.trim());

  // Existing title, if present
  const titleEl = node.querySelector('title');
  if (titleEl?.textContent?.trim()) candidates.push(titleEl.textContent.trim());

  // Return first non-empty, deduped string
  return [...new Set(candidates)].join(' ').trim();
}

function applyFlowchartSemantics(svg) {
  // Detect if this is a flowchart by checking for Mermaid's flowchart structure
  const flowchartRoot = svg.querySelector('[id^="flowchart-"]');
  if (!flowchartRoot) {
    console.log('[Flowchart] Not a flowchart diagram, skipping flowchart semantics');
    return; // Not a flowchart
  }
  
  console.log('[Flowchart] Detected flowchart, applying semantic transformations');
  
  // Find all node groups (Mermaid uses class "node" for flowchart nodes)
  const nodeGroups = svg.querySelectorAll('g.node');
  
  if (nodeGroups.length === 0) {
    console.log('[Flowchart] No nodes found');
    return;
  }
  
  console.log(`[Flowchart] Found ${nodeGroups.length} nodes`);

  // Find the shared parent container of all nodes (Mermaid places them all inside a
  // single <g class="nodes"> element).  Walk up from the first node to the nearest
  // ancestor that is a direct child of the flowchart root group, then mark it as
  // role="list" so every role="listitem" descendant has the required parent role.
  // This mirrors the approach used in applyMindmapSemantics and satisfies the
  // aria-required-parent rule without altering Mermaid's visual layout.
  let listContainer = nodeGroups[0].parentElement;
  while (listContainer && listContainer.parentElement !== svg) {
    listContainer = listContainer.parentElement;
  }
  if (listContainer) {
    listContainer.setAttribute('role', 'list');
    listContainer.setAttribute('aria-label', 'Flowchart nodes');
  }

  // Process each node
  nodeGroups.forEach((node, index) => {
    // Add role="listitem" to the node group
    node.setAttribute('role', 'listitem');
    
    // Extract text content from the node
    const textElements = node.querySelectorAll('text');
    const nodeText = extractNodeLabel(node);
    
    console.log(`[Flowchart] Node ${index + 1}: "${nodeText}"`);
    
    // Add a <title> element to the node for accessibility
    const existingTitle = node.querySelector('title');
    if (existingTitle) {
      existingTitle.remove();
    }
    
    if (nodeText) {
      const title = document.createElementNS('http://www.w3.org/2000/svg', 'title');
      title.textContent = nodeText;
      node.insertBefore(title, node.firstChild);
    }
    
    // Hide decorative shapes (rect, circle, polygon, path within node)
    const shapes = node.querySelectorAll('rect, circle, ellipse, polygon, path');
    shapes.forEach(shape => {
      shape.setAttribute('aria-hidden', 'true');
    });
    
    // Text elements are kept visible to AT unless they're fragmented
    // If text is fragmented across multiple <text> elements, keep only one visible
    if (textElements.length > 1) {
      textElements.forEach((textEl, i) => {
        if (i > 0) {
          textEl.setAttribute('aria-hidden', 'true');
        }
      });
    }
  });
  
  // Hide edge/arrow groups (Mermaid uses class "edgePath" or "edgeLabel")
  const edges = svg.querySelectorAll('g.edgePath, g.edgeLabel, g.edgePaths');
  console.log(`[Flowchart] Found ${edges.length} edges to hide`);
  edges.forEach(edge => {
    edge.setAttribute('aria-hidden', 'true');
  });
  
  // Hide arrow markers
  const markers = svg.querySelectorAll('defs marker');
  markers.forEach(marker => {
    marker.setAttribute('aria-hidden', 'true');
  });
}

/**
 * Apply mindmap-specific accessibility semantics.
 *
 * We deliberately use role="list" / role="listitem" rather than role="tree" /
 * role="treeitem".  While "tree" is semantically closer to a mind map's hierarchy,
 * it mandates complex keyboard navigation (arrow keys, expand/collapse) that the
 * static Mermaid SVG does not implement.  Using "list" provides accessible labels
 * without creating an unusable interactive pattern.
 *
 * Reference: https://www.w3.org/WAI/ARIA/apg/patterns/treeview/
 *
 * This function also adds a per-node <title> to every g.mindmap-node so that
 * browsers display a node-specific tooltip on hover rather than repeating the
 * diagram's root <title> for every shape.
 */
function applyMindmapSemantics(svg) {
  // Detect mindmap by checking for Mermaid's mindmap node class
  const mindmapNodes = svg.querySelectorAll('g.mindmap-node');
  if (mindmapNodes.length === 0) {
    console.log('[Mindmap] Not a mindmap diagram, skipping mindmap semantics');
    return;
  }

  console.log('[Mindmap] Detected mindmap, applying semantic transformations');
  console.log(`[Mindmap] Found ${mindmapNodes.length} nodes`);

  // Identify the mindmap container: walk up from the first node until we reach
  // a direct child of the SVG root.  This is more reliable than blindly picking
  // the first <g> in the document, which could be an unrelated defs wrapper.
  let listContainer = mindmapNodes[0].parentElement;
  while (listContainer && listContainer.parentElement !== svg) {
    listContainer = listContainer.parentElement;
  }
  if (listContainer) {
    listContainer.setAttribute('role', 'list');
    listContainer.setAttribute('aria-label', 'Mind map nodes');
  }

  // Process each mindmap node
  mindmapNodes.forEach((node, index) => {
    node.setAttribute('role', 'listitem');

    const nodeText = extractNodeLabel(node);
    console.log(`[Mindmap] Node ${index + 1}: "${nodeText}"`);

    // Replace any existing <title> on the node with one containing the extracted
    // label.  This fixes the "single root title shown for every shape" tooltip
    // issue: once a node has its own <title>, browsers display that instead of
    // the SVG root title when hovering over the node.
    const existingTitle = node.querySelector('title');
    if (existingTitle) existingTitle.remove();

    if (nodeText) {
      const title = document.createElementNS('http://www.w3.org/2000/svg', 'title');
      title.textContent = nodeText;
      node.insertBefore(title, node.firstChild);
    }

    // Hide decorative background shapes from the accessibility tree
    const shapes = node.querySelectorAll('rect, circle, ellipse, polygon, path');
    shapes.forEach(shape => shape.setAttribute('aria-hidden', 'true'));
  });

  // Hide connector paths that sit outside any g.mindmap-node — these are the
  // decorative lines drawn between nodes.  Mermaid mindmaps do not use the
  // flowchart edgePath / edgeLabel classes, so we target paths/lines that are
  // not descendants of a mindmap node.
  svg.querySelectorAll('path, line').forEach(el => {
    if (!el.closest('g.mindmap-node')) {
      el.setAttribute('aria-hidden', 'true');
    }
  });
}

/**
 * Check if the browser has a built-in language model that this device can run.
 * This never starts a download.
 */
async function checkBrowserAIAvailability() {
  STATE.aiModelState = await getModelState();
  STATE.aiAvailable = !['unsupported', 'unavailable'].includes(STATE.aiModelState);
  console.log('[AI] Model state:', STATE.aiModelState);
}

/**
 * Show a message about local AI next to its controls. It is a live region.
 */
function setAIStatus(message) {
  const status = document.getElementById('ai-status');
  if (status && status.textContent !== message) status.textContent = message;
}

let aiDownload = null; // AbortController while the model is being downloaded

/**
 * Download the model after the user turned AI on.
 * @returns {Promise<boolean>} whether the model is ready to use
 */
async function downloadAIModel() {
  const download = new AbortController();
  aiDownload = download;
  setAIStatus('Downloading the AI model. You can keep working.');
  try {
    const session = await createModelSession({
      signal: download.signal,
      // Steps of 25%, so that screen readers are not interrupted constantly
      onProgress: percent => {
        const step = Math.floor(percent / 25) * 25;
        if (step > 0 && step < 100 && !download.signal.aborted) {
          setAIStatus(`Downloading the AI model: ${step}%.`);
        }
      },
    });
    session.destroy();
    if (download.signal.aborted) return false;
    STATE.aiModelState = 'available';
    setAIStatus('The AI model is ready.');
    return true;
  } catch (error) {
    if (!download.signal.aborted) {
      console.error('[AI] Error downloading the model:', error);
      setAIStatus('The browser could not download the AI model. Diagrams work as usual without it.');
    }
    return false;
  } finally {
    if (aiDownload === download) aiDownload = null;
  }
}

/**
 * Load AI preferences from localStorage
 */
function loadAIPreferences() {
  try {
    const enabled = localStorage.getItem('a11y-mermaid-ai-enabled');
    const audience = localStorage.getItem('a11y-mermaid-ai-audience');
    
    if (enabled !== null) {
      STATE.aiEnabled = enabled === 'true';
      console.log('[AI] Loaded preference: enabled =', STATE.aiEnabled);
    }
    
    if (audience) {
      STATE.aiAudience = audience;
      console.log('[AI] Loaded preference: audience =', STATE.aiAudience);
    }
  } catch (error) {
    console.error('[AI] Error loading preferences:', error);
  }
}

/**
 * Save AI preferences to localStorage
 */
function saveAIPreferences() {
  try {
    localStorage.setItem('a11y-mermaid-ai-enabled', String(STATE.aiEnabled));
    localStorage.setItem('a11y-mermaid-ai-audience', STATE.aiAudience);
    console.log('[AI] Saved preferences');
  } catch (error) {
    console.error('[AI] Error saving preferences:', error);
  }
}

/**
 * Show AI opt-in prompt (only once)
 */
function showAIOptInPrompt() {
  // Discovery model: don't force opt-in
  // AI settings are available via the Settings button when AI is available
  // User chooses to enable in settings, not via modal prompt
  // This respects the principle of not being "in your face"
  
  // Only initialize preferences if not already set
  if (STATE.aiAvailable && STATE.aiEnabled === null) {
    // Default to disabled, user can opt-in via settings button
    STATE.aiEnabled = false;
    saveAIPreferences();
  }
}

/**
 * Get audience description for AI prompt
 */
function getAudienceDescription() {
  const descriptions = {
    general: 'a general audience with mixed technical backgrounds',
    technical: 'software developers and technical professionals',
    nontechnical: 'non-technical stakeholders and business users',
    students: 'students learning about the subject matter',
    executives: 'executives and decision-makers focused on high-level insights'
  };
  return descriptions[STATE.aiAudience] || descriptions.general;
}

/**
 * Extract visual context from SVG for AI analysis
 * Provides a text-based summary of visual structure
 */
function extractSVGContext() {
  try {
    const svgElement = document.querySelector('svg[data-mermaid-id]');
    if (!svgElement) return '';
    
    // Extract text labels from SVG
    const textElements = svgElement.querySelectorAll('text');
    const labels = Array.from(textElements)
      .map(el => el.textContent?.trim())
      .filter(text => text && text.length > 0 && text.length < 100)
      .slice(0, 20); // Limit to prevent excessive data
    
    // Extract group roles (accessibility structure)
    const groups = svgElement.querySelectorAll('[role="list"], [role="listitem"]');
    const hasAccessibleStructure = groups.length > 0;
    
    // Build context string
    let context = '';
    if (hasAccessibleStructure) {
      context += 'The diagram has accessible semantic structure (role="list" containers with role="listitem" elements).\n';
    }
    if (labels.length > 0) {
      context += `Visual elements detected: ${labels.join(', ')}.\n`;
    }
    
    return context;
  } catch (error) {
    console.log('[AI] Could not extract SVG context:', error);
    return '';
  }
}

/**
 * Enhance diagram narrative using browser AI
 * Includes visual context from the generated SVG for better analysis
 */
async function enhanceNarrativeWithAI(mermaidSource, currentNarrative, metadata) {
  if (STATE.aiModelState !== 'available' || !STATE.aiEnabled) {
    return null;
  }
  
  let session;
  try {
    // A session remembers its prompts, so use a new one for each diagram
    session = await createModelSession();
    
    const diagramType = detectDiagramType(mermaidSource) || 'unknown';
    const audienceDesc = getAudienceDescription();
    const svgContext = extractSVGContext();
    
    // Create prompt for AI
    const prompt = `You are an accessibility expert reviewing a diagram narrative description.

DIAGRAM TYPE: ${diagramType}
TITLE: ${metadata.title || 'Untitled'}
DESCRIPTION: ${metadata.description || 'No description'}

VISUAL CONTEXT FROM SVG:
${svgContext}

CURRENT NARRATIVE:
${stripHtmlTags(currentNarrative)}

ORIGINAL MERMAID SOURCE:
${mermaidSource}

TASK:
Review the narrative description for accuracy, clarity, and alignment with the visual structure. The audience is ${audienceDesc}.

Consider the visual elements shown in the SVG context when evaluating accuracy.

If the narrative accurately describes the diagram structure and content, respond with exactly: "Narrative is accurate."

If there are improvements to suggest, provide a revised narrative that:
1. Corrects any inaccuracies or misalignments with visuals
2. Improves clarity for the target audience
3. Maintains similar structure (headings, lists, etc.)
4. Keeps the same level of technical detail
5. Uses plain HTML formatting (p, strong, em, ul, ol, li tags only)

Respond with ONLY the revised narrative or "Narrative is accurate." Do not include explanations.`;

    console.log('[AI] Sending prompt to language model (with SVG context)...');
    const response = await session.prompt(prompt);
    console.log('[AI] Received response, length:', response.length);
    const trimmedResponse = response.trim();

    STATE.aiUsageCount += 1;
    STATE.aiLastUsedAt = new Date().toISOString();
    STATE.aiLastOutcome = trimmedResponse === 'Narrative is accurate.' ? 'approved' : 'enhanced';
    STATE.aiLastResponseLength = trimmedResponse.length;
    STATE.aiLastResponsePreview = trimmedResponse.slice(0, 160).replace(/\s+/g, ' ');
    
    return trimmedResponse;
  } catch (error) {
    console.error('[AI] Error enhancing narrative:', error);
    STATE.aiLastOutcome = 'error';
    STATE.aiLastResponsePreview = '';
    STATE.aiLastResponseLength = 0;
    setAIStatus('AI could not review this narrative. The standard narrative is shown.');
    return null;
  } finally {
    session?.destroy();
  }
}

/**
 * Strip HTML tags for plain text (used in AI prompts)
 */
function stripHtmlTags(html) {
  const div = document.createElement('div');
  div.innerHTML = html;
  return div.textContent || div.innerText || '';
}

/**
 * Get browser AI diagnostics for debugging
 * Shows what features the browser supports
 * Call getBrowserAIDiagnostics() in console to explore available features
 */
function getBrowserAIDiagnostics() {
  const diagnostics = {
    timestamp: new Date().toISOString(),
    browser: {
      userAgent: navigator.userAgent,
      hasLanguageModel: 'LanguageModel' in window,
    },
    os: {
      platform: navigator.platform,
      maxTouchPoints: navigator.maxTouchPoints,
    },
    ai: {
      available: STATE.aiAvailable,
      modelState: STATE.aiModelState,
      enabled: STATE.aiEnabled,
      audience: STATE.aiAudience,
    },
    requirements: 'https://developer.chrome.com/docs/ai/get-started#requirements',
  };
  
  console.log('=== Browser AI Diagnostics ===');
  console.table(diagnostics);
  console.log('To check if your browser has AI enabled, run: getBrowserAIDiagnostics() in console');
  return diagnostics;
}

function logConsoleTable(label, data) {
  console.log(`=== ${label} ===`);
  if (console.table) {
    console.table([data]);
  } else {
    console.log(data);
  }
  return data;
}

function exposeAIConsoleHelpers() {
  if (typeof window === 'undefined') return;

  const getAvailability = () => {
    const status = {
      available: STATE.aiAvailable,
      enabled: STATE.aiEnabled,
      modelState: STATE.aiModelState,
      audience: STATE.aiAudience,
    };
    return logConsoleTable('AI Availability', status);
  };

  const getUsage = () => {
    const usage = {
      usageCount: STATE.aiUsageCount,
      lastUsedAt: STATE.aiLastUsedAt || 'never',
      lastOutcome: STATE.aiLastOutcome || 'n/a',
      lastResponseChars: STATE.aiLastResponseLength,
      lastResponsePreview: STATE.aiLastResponsePreview || '',
    };
    return logConsoleTable('AI Usage', usage);
  };

  const helpers = {
    getAvailability,
    getUsage,
    diagnostics: () => getBrowserAIDiagnostics(),
    enable() {
      STATE.aiEnabled = true;
      saveAIPreferences();
      return getAvailability();
    },
    disable() {
      STATE.aiEnabled = false;
      saveAIPreferences();
      return getAvailability();
    },
  };

  Object.defineProperty(helpers, 'state', {
    get() {
      return { ...STATE };
    },
  });

  window.A11yMermaidAI = helpers;

  if (!('getBrowserAIDiagnostics' in window)) {
    window.getBrowserAIDiagnostics = getBrowserAIDiagnostics;
  }

  console.log('ℹ️ AI console helpers ready. Try A11yMermaidAI.getAvailability() or A11yMermaidAI.getUsage().');
}

/**
 * Generate a narrative description of the diagram structure
 * Analyzes Mermaid source and converts it to prose
 * Optionally enhances with AI if enabled
 */
let latestNarrativeRequest = 0;

async function generateDiagramNarrative(mermaidSource, metadata) {
  const request = ++latestNarrativeRequest;
  const narrativeDiv = document.getElementById('diagram-narrative');
  if (!narrativeDiv) return;
  
  console.log('[Narrative] Generating narrative for diagram');
  
  // Show AI opt-in prompt if applicable (only once)
  showAIOptInPrompt();
  
  // Detect diagram type
  const diagramType = detectDiagramType(mermaidSource);
  console.log('[Narrative] Detected diagram type:', diagramType);
  
  let narrative = '';
  
  // Add title and description if present
  if (metadata.title) {
    narrative += `<h3 style="margin-top: 0;">${escapeHtml(metadata.title)}</h3>\n`;
  }
  if (metadata.description) {
    narrative += `<p><em>${escapeHtml(metadata.description)}</em></p>\n`;
  }
  
  // Generate type-specific narrative
  let structuralNarrative = '';
  switch (diagramType) {
    case 'flowchart':
      structuralNarrative = generateFlowchartNarrative(mermaidSource);
      break;
    case 'pie':
      structuralNarrative = generatePieNarrative(mermaidSource);
      break;
    case 'classDiagram':
      structuralNarrative = generateClassDiagramNarrative(mermaidSource);
      break;
    case 'gantt':
      structuralNarrative = generateGanttNarrative(mermaidSource);
      break;
    case 'journey':
      structuralNarrative = generateUserJourneyNarrative(mermaidSource);
      break;
    case 'mindmap':
      structuralNarrative = generateMindmapNarrative(mermaidSource);
      break;
    case 'timeline':
      structuralNarrative = generateTimelineNarrative(mermaidSource);
      break;
    case 'xychart':
      structuralNarrative = generateXyChartNarrative(mermaidSource);
      break;
    // All other detected types get generic fallback
    case 'sequenceDiagram':
    case 'stateDiagram':
    case 'erDiagram':
    case 'gitGraph':
    case 'c4':
    case 'quadrantChart':
    case 'requirement':
    case 'zenuml':
    case 'sankey':
    case 'block':
    case 'packet':
    case 'kanban':
    case 'architecture':
    case 'radar':
    case 'treemap':
      structuralNarrative = generateGenericNarrative(mermaidSource, diagramType);
      break;
    default:
      structuralNarrative = generateGenericNarrative(mermaidSource, diagramType || 'unknown');
  }
  
  narrative += structuralNarrative;
  
  // Display the baseline narrative first
  narrativeDiv.innerHTML = narrative;
  
  // Try AI enhancement if enabled
  if (STATE.aiEnabled) {
    try {
      console.log('[Narrative] Attempting AI enhancement...');
      const aiEnhancement = await enhanceNarrativeWithAI(mermaidSource, structuralNarrative, metadata);
      
      // Skip the response if the diagram or settings changed while the model was working
      if (aiEnhancement && request === latestNarrativeRequest && STATE.aiEnabled) {
        if (aiEnhancement === 'Narrative is accurate.') {
          // AI approved the narrative
          const approvalHtml = `
            <div class="ai-approval-notice">
              <strong>✓ AI Review:</strong> Narrative is accurate.
            </div>
          `;
          narrativeDiv.innerHTML = narrative + approvalHtml;
        } else {
          // AI suggested improvements
          const enhancedHtml = `
            <div class="ai-enhancement-section">
              <h4 class="ai-enhancement-heading">
                🤖 AI-Enhanced Narrative
              </h4>
              ${sanitizeNarrativeHtml(aiEnhancement)}
            </div>
            <details class="ai-original-details">
              <summary class="ai-original-summary">
                Show original structural narrative
              </summary>
              <div class="ai-original-content">
                ${structuralNarrative}
              </div>
            </details>
          `;
          narrativeDiv.innerHTML = narrative + enhancedHtml;
        }
      }
    } catch (error) {
      console.error('[Narrative] AI enhancement failed:', error);
      // Keep the original narrative on error
    }
  }
}

/**
 * Detect Mermaid diagram type from source
 */
/**
 * Skip YAML frontmatter in Mermaid source
 * Frontmatter is delimited by --- at start and end
 * Example:
 * ---
 * config:
 *   look: handDrawn
 * ---
 * graph BT
 */
function skipFrontmatter(source) {
  const lines = source.trim().split('\n');
  if (lines[0].trim() === '---') {
    // Find the closing ---
    for (let i = 1; i < lines.length; i++) {
      if (lines[i].trim() === '---') {
        // Return everything after the closing ---
        return lines.slice(i + 1).join('\n');
      }
    }
  }
  return source;
}

/**
 * Generate a basic fallback narrative for any diagram type
 * Provides structural information when no specific generator exists
 */
function generateGenericNarrative(source, diagramType) {
  let narrative = `<p><strong>Diagram Type:</strong> ${escapeHtml(diagramType)}</p>\n`;
  
  // Skip frontmatter and comments
  const sourceWithoutFrontmatter = skipFrontmatter(source);
  const lines = sourceWithoutFrontmatter.split('\n')
    .filter(line => !line.trim().startsWith('%%'))
    .filter(line => line.trim().length > 0);
  
  // Count structural elements
  const stats = {
    totalLines: lines.length - 1, // Exclude declaration line
    nodes: 0,
    connections: 0,
    sections: 0,
    labels: 0
  };
  
  lines.slice(1).forEach(line => {
    const trimmed = line.trim();
    
    // Count node-like patterns (ID followed by bracket/paren)
    if (/^[A-Za-z0-9_]+[\[\(\{]/.test(trimmed)) {
      stats.nodes++;
    }
    
    // Count connections (arrows, dashes)
    if (/-->|---|-\.-|==>|->|\.>|\|/.test(trimmed)) {
      stats.connections++;
    }
    
    // Count sections
    if (/^section\s+/i.test(trimmed) || /^subgraph\s+/i.test(trimmed)) {
      stats.sections++;
    }
    
    // Count quoted labels
    const quotes = trimmed.match(/["'][^"']+["']/g);
    if (quotes) {
      stats.labels += quotes.length;
    }
  });
  
  narrative += '<p><strong>Structure:</strong></p>\n<ul>\n';
  
  if (stats.nodes > 0) {
    narrative += `<li>${stats.nodes} element${stats.nodes !== 1 ? 's' : ''}</li>\n`;
  }
  
  if (stats.connections > 0) {
    narrative += `<li>${stats.connections} connection${stats.connections !== 1 ? 's' : ''}</li>\n`;
  }
  
  if (stats.sections > 0) {
    narrative += `<li>${stats.sections} section${stats.sections !== 1 ? 's' : ''}</li>\n`;
  }
  
  if (stats.labels > 0) {
    narrative += `<li>${stats.labels} labeled item${stats.labels !== 1 ? 's' : ''}</li>\n`;
  }
  
  if (stats.totalLines > 0) {
    narrative += `<li>${stats.totalLines} line${stats.totalLines !== 1 ? 's' : ''} of content</li>\n`;
  }
  
  narrative += '</ul>\n';
  
  // Add helpful note about narrative generation
  narrative += `<p class="narrative-muted">`;
  narrative += `<em>Note: This diagram type does not yet have a detailed narrative generator. `;
  narrative += `The SVG will still be rendered with accessibility attributes (title, description, role).</em>`;
  narrative += `</p>`;
  
  return narrative;
}

function detectDiagramType(source) {
  // Skip YAML frontmatter if present
  const sourceWithoutFrontmatter = skipFrontmatter(source);
  const lines = sourceWithoutFrontmatter.trim().split('\n');
  const firstLine = lines[0].trim();
  
  // Check for all known diagram types
  if (firstLine.startsWith('flowchart') || firstLine.startsWith('graph')) {
    return 'flowchart';
  } else if (firstLine.startsWith('pie')) {
    return 'pie';
  } else if (firstLine.startsWith('classDiagram')) {
    return 'classDiagram';
  } else if (firstLine.startsWith('sequenceDiagram')) {
    return 'sequenceDiagram';
  } else if (firstLine.startsWith('gantt')) {
    return 'gantt';
  } else if (firstLine.startsWith('journey')) {
    return 'journey';
  } else if (firstLine.startsWith('mindmap')) {
    return 'mindmap';
  } else if (firstLine.startsWith('timeline')) {
    return 'timeline';
  } else if (firstLine.startsWith('xychart')) {
    return 'xychart';
  } else if (firstLine.startsWith('erDiagram')) {
    return 'erDiagram';
  } else if (firstLine.startsWith('stateDiagram')) {
    return 'stateDiagram';
  } else if (firstLine.startsWith('gitGraph')) {
    return 'gitGraph';
  } else if (firstLine.startsWith('C4Context') || firstLine.startsWith('C4Container') || firstLine.startsWith('C4Component')) {
    return 'c4';
  } else if (firstLine.startsWith('quadrantChart')) {
    return 'quadrantChart';
  } else if (firstLine.startsWith('requirement')) {
    return 'requirement';
  } else if (firstLine.startsWith('zenuml')) {
    return 'zenuml';
  } else if (firstLine.startsWith('sankey')) {
    return 'sankey';
  } else if (firstLine.startsWith('block')) {
    return 'block';
  } else if (firstLine.startsWith('packet')) {
    return 'packet';
  } else if (firstLine.startsWith('kanban')) {
    return 'kanban';
  } else if (firstLine.startsWith('architecture')) {
    return 'architecture';
  } else if (firstLine.startsWith('radar')) {
    return 'radar';
  } else if (firstLine.startsWith('treemap')) {
    return 'treemap';
  }
  
  return 'unknown';
}

/**
 * Generate narrative for flowchart diagrams
 */
function generateFlowchartNarrative(source) {
  let narrative = '<p><strong>Flow:</strong></p>\n<ol>\n';
  
  // Skip YAML frontmatter if present
  const sourceWithoutFrontmatter = skipFrontmatter(source);
  
  const lines = sourceWithoutFrontmatter.split('\n')
    .filter(line => !line.trim().startsWith('%%'))
    .filter(line => !line.trim().startsWith('subgraph'))
    .filter(line => !line.trim().startsWith('end'))
    .filter(line => !line.trim().startsWith('direction'))
    .filter(line => !line.trim().startsWith('class '))
    .filter(line => !line.trim().startsWith('classDef'))
    .filter(line => line.trim().length > 0)
    .slice(1); // Skip first line (flowchart TD or graph BT)
  
  const nodes = new Map();
  const edges = [];
  
  // Parse nodes and edges - handle all Mermaid node shapes
  lines.forEach(line => {
    line = line.trim();
    
    // Node definitions - supports multiple shapes:
    // A[Rectangle], A(Round), A((Circle)), A{Diamond}, A{{Hexagon}}, A[(Database)], A([Stadium]), etc.
    const nodePatterns = [
      /^([A-Za-z0-9_]+)\[\[([^\]]+)\]\]/,      // Double square: [[text]]
      /^([A-Za-z0-9_]+)\[([^\]]+)\]/,          // Square: [text]
      /^([A-Za-z0-9_]+)\(\(([^)]+)\)\)/,       // Circle: ((text))
      /^([A-Za-z0-9_]+)\(\[([^\]]+)\]\)/,      // Stadium: ([text])
      /^([A-Za-z0-9_]+)\({2}([^}]+)\}{2}/,     // Hexagon: {{text}}
      /^([A-Za-z0-9_]+)\{([^}]+)\}/,           // Diamond: {text}
      /^([A-Za-z0-9_]+)\(([^)]+)\)/,           // Round: (text)
      /^([A-Za-z0-9_]+)\[\(([^\]]+)\)\]/,      // Asymmetric: [(text)]
      /^([A-Za-z0-9_]+)\[\|([^\]]+)\|\]/,      // Subroutine: [|text|]
      /^([A-Za-z0-9_]+)\[\(([^\)]+)\)\]/,      // Left round: [(text)
      /^([A-Za-z0-9_]+)>"([^"]+)"\]/,          // Flag: >"text"]
      /^([A-Za-z0-9_]+)\[\/([^\/]+)\/\]/,      // Parallelogram: [/text/]
    ];
    
    for (const pattern of nodePatterns) {
      const nodeMatch = line.match(pattern);
      if (nodeMatch) {
        const id = nodeMatch[1];
        const text = nodeMatch[2];
        // Diamond shapes are typically questions/decisions
        const isQuestion = line.includes('{') && line.includes('}');
        nodes.set(id, { text, isQuestion });
        return; // Found a match, move to next line
      }
    }
    
    // Edge with label: A -->|Yes| B or A ---|Label| B or A ---->|Label| B
    const edgeLabelMatch = line.match(/([A-Za-z0-9_]+)\s*-+>?\s*\|([^|]+)\|\s*([A-Za-z0-9_]+)/);
    if (edgeLabelMatch) {
      edges.push({ from: edgeLabelMatch[1], to: edgeLabelMatch[3], label: edgeLabelMatch[2] });
    } else {
      // Edge without label: A --> B or A ---> B or A ----> B
      const edgeMatch = line.match(/([A-Za-z0-9_]+)\s*-+>?\s+([A-Za-z0-9_]+)/);
      if (edgeMatch) {
        edges.push({ from: edgeMatch[1], to: edgeMatch[2], label: null });
      }
    }
  });
  
  console.log('[Narrative] Found', nodes.size, 'nodes and', edges.length, 'edges');
  
  // Build narrative
  if (nodes.size > 0) {
    const firstNode = Array.from(nodes.entries())[0];
    narrative += `<li>Start at: <strong>${escapeHtml(firstNode[1].text)}</strong></li>\n`;
    
    edges.forEach(edge => {
      const fromNode = nodes.get(edge.from);
      const toNode = nodes.get(edge.to);
      
      if (fromNode && toNode) {
        if (fromNode.isQuestion) {
          if (edge.label) {
            narrative += `<li>If <em>${escapeHtml(fromNode.text)}</em> is <strong>${escapeHtml(edge.label)}</strong>, then → <strong>${escapeHtml(toNode.text)}</strong></li>\n`;
          } else {
            narrative += `<li>From <em>${escapeHtml(fromNode.text)}</em> → <strong>${escapeHtml(toNode.text)}</strong></li>\n`;
          }
        } else {
          if (edge.label) {
            narrative += `<li>After <strong>${escapeHtml(fromNode.text)}</strong>, <em>${escapeHtml(edge.label)}</em> → <strong>${escapeHtml(toNode.text)}</strong></li>\n`;
          } else {
            narrative += `<li><strong>${escapeHtml(fromNode.text)}</strong> → <strong>${escapeHtml(toNode.text)}</strong></li>\n`;
          }
        }
      }
    });
  } else {
    narrative += '<li>No flowchart steps detected.</li>\n';
  }
  
  narrative += '</ol>\n';
  
  // Add summary stats
  narrative += `<p class="narrative-muted">`;
  narrative += `<strong>Structure:</strong> ${nodes.size} node${nodes.size !== 1 ? 's' : ''}, `;
  narrative += `${edges.length} connection${edges.length !== 1 ? 's' : ''}`;
  const questions = Array.from(nodes.values()).filter(n => n.isQuestion).length;
  if (questions > 0) {
    narrative += `, ${questions} decision point${questions !== 1 ? 's' : ''}`;
  }
  narrative += `</p>`;
  
  return narrative;
}

/**
 * Generate narrative for pie chart diagrams
 */
function generatePieNarrative(source) {
  let narrative = '<p><strong>Data breakdown:</strong></p>\n<ul>\n';
  
  // Skip YAML frontmatter if present
  const sourceWithoutFrontmatter = skipFrontmatter(source);
  
  const lines = sourceWithoutFrontmatter.split('\n')
    .filter(line => !line.trim().startsWith('%%'))
    .filter(line => line.trim().length > 0)
    .slice(1); // Skip title line
  
  const data = [];
  let total = 0;
  
  lines.forEach(line => {
    const match = line.trim().match(/["']?([^"':]+)["']?\s*:\s*(\d+(?:\.\d+)?)/);
    if (match) {
      const label = match[1].trim();
      const value = parseFloat(match[2]);
      data.push({ label, value });
      total += value;
    }
  });
  
  console.log('[Narrative] Found', data.length, 'pie segments, total:', total);
  
  // Sort by value descending
  data.sort((a, b) => b.value - a.value);
  
  data.forEach(item => {
    const percentage = total > 0 ? ((item.value / total) * 100).toFixed(1) : 0;
    narrative += `<li><strong>${escapeHtml(item.label)}</strong>: ${item.value} (${percentage}%)</li>\n`;
  });
  
  narrative += '</ul>\n';
  narrative += `<p class="narrative-muted"><strong>Total:</strong> ${total}</p>`;
  
  return narrative;
}

/**
 * Generate narrative for class diagram
 */
function generateClassDiagramNarrative(source) {
  let narrative = '<p><strong>Class structure:</strong></p>\n<ul>\n';
  
  // Skip YAML frontmatter if present
  const sourceWithoutFrontmatter = skipFrontmatter(source);
  
  const lines = sourceWithoutFrontmatter.split('\n')
    .filter(line => !line.trim().startsWith('%%'))
    .filter(line => line.trim().length > 0)
    .slice(1);
  
  const classes = new Map();
  const relationships = [];
  
  lines.forEach(line => {
    line = line.trim();
    
    // Class definition
    const classMatch = line.match(/class\s+(\w+)/);
    if (classMatch) {
      const className = classMatch[1];
      if (!classes.has(className)) {
        classes.set(className, { methods: [], properties: [] });
      }
    }
    
    // Methods/properties
    const memberMatch = line.match(/(\w+)\s*:\s*([+\-#~])?(.+)/);
    if (memberMatch) {
      const className = memberMatch[1];
      const member = memberMatch[3];
      if (classes.has(className)) {
        if (member.includes('()')) {
          classes.get(className).methods.push(member);
        } else {
          classes.get(className).properties.push(member);
        }
      }
    }
    
    // Relationships
    const relMatch = line.match(/(\w+)\s*(<\||--\||--|\.\.|<\.\.|o--)\s*(\w+)/);
    if (relMatch) {
      relationships.push({ from: relMatch[1], type: relMatch[2], to: relMatch[3] });
    }
  });
  
  console.log('[Narrative] Found', classes.size, 'classes and', relationships.length, 'relationships');
  
  classes.forEach((classData, className) => {
    narrative += `<li><strong>${escapeHtml(className)}</strong>`;
    if (classData.methods.length > 0) {
      narrative += ` with methods: ${classData.methods.map(m => escapeHtml(m)).join(', ')}`;
    }
    narrative += `</li>\n`;
  });
  
  narrative += '</ul>\n';
  
  if (relationships.length > 0) {
    narrative += '<p><strong>Relationships:</strong></p>\n<ul>\n';
    relationships.forEach(rel => {
      const relType = rel.type === '<|--' ? 'inherits from' : 
                      rel.type === '-->' ? 'uses' : 'relates to';
      narrative += `<li><strong>${escapeHtml(rel.from)}</strong> ${relType} <strong>${escapeHtml(rel.to)}</strong></li>\n`;
    });
    narrative += '</ul>\n';
  }
  
  return narrative;
}

/**
 * Generate narrative for gantt diagrams
 * Based on https://mermaid.js.org/syntax/gantt.html
 */
function generateGanttNarrative(source) {
  let narrative = '<p><strong>Project Timeline:</strong></p>\n';
  
  // Skip YAML frontmatter if present
  const sourceWithoutFrontmatter = skipFrontmatter(source);
  
  const lines = sourceWithoutFrontmatter.split('\n')
    .filter(line => !line.trim().startsWith('%%'))
    .filter(line => line.trim().length > 0);
  
  // Extract title
  const titleLine = lines.find(l => l.trim().startsWith('title'));
  if (titleLine) {
    const title = titleLine.replace(/title\s+/, '').trim();
    narrative += `<p><em>${escapeHtml(title)}</em></p>\n`;
  }
  
  // Parse sections and tasks
  const sections = [];
  let currentSection = null;
  
  lines.forEach(line => {
    const trimmed = line.trim();
    
    // Section header
    const sectionMatch = trimmed.match(/^section\s+(.+)$/);
    if (sectionMatch) {
      currentSection = {
        name: sectionMatch[1].trim(),
        tasks: []
      };
      sections.push(currentSection);
      return;
    }
    
    // Task: "Task name : [tags,] [start,] [end/duration]"
    // Skip keywords
    if (trimmed.match(/^(gantt|title|dateFormat|axisFormat|excludes|tickInterval|weekend)/)) {
      return;
    }
    
    const taskMatch = trimmed.match(/^([^:]+)\s*:\s*(.+)$/);
    if (taskMatch && currentSection) {
      const taskName = taskMatch[1].trim();
      const params = taskMatch[2].trim();
      
      // Check for tags
      const tags = [];
      if (params.includes('milestone')) tags.push('milestone');
      if (params.includes('done')) tags.push('completed');
      if (params.includes('active')) tags.push('in progress');
      if (params.includes('crit')) tags.push('critical');
      
      currentSection.tasks.push({
        name: taskName,
        tags: tags
      });
    }
  });
  
  // Generate section narrative
  if (sections.length > 0) {
    narrative += '<ul>\n';
    sections.forEach(section => {
      narrative += `<li><strong>${escapeHtml(section.name)}</strong>`;
      if (section.tasks.length > 0) {
        narrative += '\n<ul>\n';
        section.tasks.forEach(task => {
          const tagText = task.tags.length > 0 ? ` <em>(${task.tags.join(', ')})</em>` : '';
          narrative += `<li>${escapeHtml(task.name)}${tagText}</li>\n`;
        });
        narrative += '</ul>\n';
      }
      narrative += '</li>\n';
    });
    narrative += '</ul>\n';
  }
  
  return narrative;
}

/**
 * Generate narrative for user journey diagrams
 * Based on https://mermaid.js.org/syntax/userJourney.html
 */
function generateUserJourneyNarrative(source) {
  let narrative = '<p><strong>User Journey:</strong></p>\n';
  
  // Skip YAML frontmatter if present
  const sourceWithoutFrontmatter = skipFrontmatter(source);
  
  const lines = sourceWithoutFrontmatter.split('\n')
    .filter(line => !line.trim().startsWith('%%'))
    .filter(line => line.trim().length > 0);
  
  // Extract title
  const titleLine = lines.find(l => l.trim().startsWith('title'));
  if (titleLine) {
    const title = titleLine.replace(/title\s+/, '').trim();
    narrative += `<p><em>${escapeHtml(title)}</em></p>\n`;
  }
  
  // Parse sections and tasks
  // Format: "Task name: <score>: <actors>"
  const sections = [];
  let currentSection = null;
  
  lines.forEach(line => {
    const trimmed = line.trim();
    
    // Section header
    const sectionMatch = trimmed.match(/^section\s+(.+)$/);
    if (sectionMatch) {
      currentSection = {
        name: sectionMatch[1].trim(),
        steps: []
      };
      sections.push(currentSection);
      return;
    }
    
    // Task: "Task name: score: actors"
    if (trimmed.match(/^(journey|title)/)) return;
    
    const taskMatch = trimmed.match(/^([^:]+)\s*:\s*(\d+)\s*:\s*(.+)$/);
    if (taskMatch && currentSection) {
      const taskName = taskMatch[1].trim();
      const score = parseInt(taskMatch[2], 10);
      const actors = taskMatch[3].split(',').map(a => a.trim());
      
      currentSection.steps.push({
        name: taskName,
        score: score,
        actors: actors
      });
    }
  });
  
  // Generate section narrative
  if (sections.length > 0) {
    sections.forEach(section => {
      narrative += `<p><strong>${escapeHtml(section.name)}:</strong></p>\n`;
      if (section.steps.length > 0) {
        narrative += '<ol>\n';
        section.steps.forEach(step => {
          // Satisfaction emoji based on score (1-5)
          const satisfaction = step.score >= 4 ? '😊 positive' : 
                             step.score >= 3 ? '😐 neutral' : 
                             '😞 negative';
          const actorText = step.actors.length > 0 ? ` (by ${step.actors.join(', ')})` : '';
          narrative += `<li><strong>${escapeHtml(step.name)}</strong>${escapeHtml(actorText)} — <em>${satisfaction} experience (${step.score}/5)</em></li>\n`;
        });
        narrative += '</ol>\n';
      }
    });
  }
  
  return narrative;
}

/**
 * Generate narrative for mind map diagrams
 * Parses hierarchical structure with indentation levels
 */
function generateMindmapNarrative(source) {
  let narrative = '<p><strong>Mind Map Structure:</strong></p>\n';
  
  // Skip YAML frontmatter if present
  const sourceWithoutFrontmatter = skipFrontmatter(source);
  
  const lines = sourceWithoutFrontmatter.split('\n')
    .filter(line => !line.trim().startsWith('%%'))
    .filter(line => line.trim().length > 0)
    .slice(1); // Skip "mindmap" declaration
  
  // Build tree structure
  const tree = [];
  const stack = []; // Stack to track parent nodes at each level
  
  lines.forEach(line => {
    // Count leading spaces/indentation
    const indentMatch = line.match(/^(\s*)/);
    const indentLevel = indentMatch ? Math.floor(indentMatch[1].length / 2) : 0;
    
    const text = line.trim();
    if (!text) return;
    
    // Remove shape markers for display text
    let displayText = text
      .replace(/^\w+\[/, '').replace(/\]$/, '') // Square brackets
      .replace(/^\w+\(/, '').replace(/\)$/, '') // Parentheses
      .replace(/^\w+\{\{/, '').replace(/\}\}$/, '') // Hexagon
      .replace(/^\w+\(\(/, '').replace(/\)\)$/, '') // Circle
      .replace(/^\w+\)\)/, '').replace(/\(\($/, '') // Bang
      .replace(/^\w+\)/, '').replace(/\($/, '') // Cloud
      .replace(/::icon.*$/i, ''); // Remove icon syntax
    
    const node = {
      text: displayText.trim(),
      level: indentLevel,
      children: []
    };
    
    // Find parent at previous level
    while (stack.length > indentLevel) {
      stack.pop();
    }
    
    if (stack.length > 0) {
      stack[stack.length - 1].children.push(node);
    } else {
      tree.push(node);
    }
    
    stack.push(node);
  });
  
  // Render tree as nested list
  function renderNode(node, depth = 0) {
    let html = '';
    if (depth === 0) {
      html += `<p><strong>${escapeHtml(node.text)}</strong></p>\n`;
      if (node.children.length > 0) {
        html += '<ul>\n';
        node.children.forEach(child => {
          html += renderNode(child, depth + 1);
        });
        html += '</ul>\n';
      }
    } else {
      html += `<li>${escapeHtml(node.text)}\n`;
      if (node.children.length > 0) {
        html += '<ul>\n';
        node.children.forEach(child => {
          html += renderNode(child, depth + 1);
        });
        html += '</ul>\n';
      }
      html += '</li>\n';
    }
    return html;
  }
  
  if (tree.length > 0) {
    tree.forEach(rootNode => {
      narrative += renderNode(rootNode);
    });
  } else {
    narrative += '<p><em>Empty mind map structure</em></p>\n';
  }
  
  return narrative;
}

/**
 * Generate narrative for Timeline diagrams
 * Timeline format: {time period} : {event}
 */
function generateTimelineNarrative(source) {
  let narrative = '<p><strong>Timeline Events:</strong></p>\n';
  
  // Skip YAML frontmatter if present
  const sourceWithoutFrontmatter = skipFrontmatter(source);
  
  const lines = sourceWithoutFrontmatter.split('\n')
    .filter(line => !line.trim().startsWith('%%') && !line.trim().startsWith('--'))
    .filter(line => line.trim().length > 0)
    .slice(1); // Skip "timeline" declaration
  
  let currentSection = '';
  let events = [];
  
  lines.forEach(line => {
    const trimmed = line.trim();
    
    // Check for section headers (format: "section : section name")
    if (trimmed.includes('section') && trimmed.includes(':')) {
      if (events.length > 0) {
        // Render previous section
        if (currentSection) {
          narrative += `<h4>${escapeHtml(currentSection)}</h4>\n`;
        }
        narrative += '<ul>\n';
        events.forEach(event => {
          narrative += `<li>${escapeHtml(event)}</li>\n`;
        });
        narrative += '</ul>\n';
        events = [];
      }
      currentSection = trimmed.split(':').slice(1).join(':').trim();
    } else if (trimmed.includes(':')) {
      // Parse event: "2026-01 : Event Name"
      const parts = trimmed.split(':');
      const period = parts[0].trim();
      const eventName = parts.slice(1).join(':').trim();
      const displayEvent = eventName ? `${period}: ${eventName}` : period;
      events.push(displayEvent);
    }
  });
  
  // Render final section
  if (events.length > 0) {
    if (currentSection) {
      narrative += `<h4>${escapeHtml(currentSection)}</h4>\n`;
    }
    narrative += '<ul>\n';
    events.forEach(event => {
      narrative += `<li>${escapeHtml(event)}</li>\n`;
    });
    narrative += '</ul>\n';
  }
  
  if (lines.length === 0) {
    narrative += '<p><em>Empty timeline</em></p>\n';
  }
  
  return narrative;
}

/**
 * Generate narrative for XY Chart diagrams
 * XY charts display data with x and y axes
 */
function generateXyChartNarrative(source) {
  let narrative = '<p><strong>Chart Data:</strong></p>\n';
  
  // Skip YAML frontmatter if present
  const sourceWithoutFrontmatter = skipFrontmatter(source);
  
  const lines = sourceWithoutFrontmatter.split('\n')
    .filter(line => !line.trim().startsWith('%%'))
    .filter(line => line.trim().length > 0);
  
  let xLabel = 'X-Axis';
  let yLabel = 'Y-Axis';
  let datasets = [];
  
  lines.forEach(line => {
    const trimmed = line.trim();
    
    // Parse x-axis config: "x-axis [val1, val2, ...]" or "x-axis 0 --> 100"
    if (trimmed.startsWith('x-axis')) {
      const rest = trimmed.replace('x-axis', '').trim();
      xLabel = rest || 'X-Axis';
    }
    // Parse y-axis config: "y-axis [val1, val2, ...]" or "y-axis 0 --> 5000"
    else if (trimmed.startsWith('y-axis')) {
      const rest = trimmed.replace('y-axis', '').trim();
      yLabel = rest || 'Y-Axis';
    }
    // Parse data: "line [val1, val2, ...]" or "bar [val1, val2, ...]"
    else if (trimmed.startsWith('line') || trimmed.startsWith('bar')) {
      const match = trimmed.match(/^(line|bar)\s+(.+)$/i);
      if (match) {
        const type = match[1].toLowerCase();
        const dataStr = match[2];
        datasets.push({ type, dataStr });
      }
    }
  });
  
  // Render summary
  narrative += `<p>Axes: ${escapeHtml(xLabel)} vs ${escapeHtml(yLabel)}</p>\n`;
  
  if (datasets.length > 0) {
    narrative += '<p><strong>Datasets:</strong></p>\n<ul>\n';
    datasets.forEach(dataset => {
      const label = dataset.type.charAt(0).toUpperCase() + dataset.type.slice(1);
      narrative += `<li>${label}: ${escapeHtml(dataset.dataStr)}</li>\n`;
    });
    narrative += '</ul>\n';
  }
  
  return narrative;
}

/**
 * Escape HTML to prevent XSS
 */
function escapeHtml(text) {
  const div = document.createElement('div');
  div.textContent = text;
  return div.innerHTML;
}


/**
 * Calculate WCAG contrast ratio between two colors
 */
function getContrastRatio(foreground, background) {
  const fgLum = getRelativeLuminance(foreground);
  const bgLum = getRelativeLuminance(background);
  
  const lighter = Math.max(fgLum, bgLum);
  const darker = Math.min(fgLum, bgLum);
  
  return (lighter + 0.05) / (darker + 0.05);
}

/**
 * Calculate relative luminance per WCAG formula
 */
function getRelativeLuminance(color) {
  const rgb = parseColor(color);
  const [r, g, b] = [rgb.r, rgb.g, rgb.b].map(val => {
    val = val / 255;
    return val <= 0.03928 ? val / 12.92 : Math.pow((val + 0.055) / 1.055, 2.4);
  });
  
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/**
 * Parse color from hex, rgb, or named color
 */
function parseColor(color) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 1;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = color;
  ctx.fillRect(0, 0, 1, 1);
  
  const imageData = ctx.getImageData(0, 0, 1, 1).data;
  return {
    r: imageData[0],
    g: imageData[1],
    b: imageData[2],
  };
}

/**
 * Attach event listeners to UI elements
 */
function attachEventListeners() {
  const sourceInput = document.getElementById('mermaid-source');
  const exportButton = document.getElementById('export-btn');
  const themeToggleBtn = document.getElementById('theme-toggle-btn');
  const randomBtn = document.getElementById('random-btn');
  const svgCode = document.getElementById('svg-code');
  const copySvgBtn = document.getElementById('copy-svg-btn');
  
  if (sourceInput) {
    // Track user edits separately from validation to decide whether to restore on reload
    sourceInput.addEventListener('input', () => {
      STATE.userEdited = true;
    });
    // Live validation and rendering on every keystroke (kept for test expectations)
    sourceInput.addEventListener('input', validateAndRender);
    // Save to storage on change
    sourceInput.addEventListener('change', () => {
      saveDiagramToStorage(sourceInput.value, true);
    });
  }
  
  if (exportButton) {
    exportButton.addEventListener('click', handleExport);
  }
  
  if (themeToggleBtn) {
    themeToggleBtn.addEventListener('click', () => toggleTheme());
  }

  if (randomBtn) {
    randomBtn.addEventListener('click', async () => {
      if (randomBtn.disabled) return;
      randomBtn.disabled = true;
      randomBtn.setAttribute('aria-busy', 'true');
      try {
        console.log('[Random] Starting random example load...');
        await loadRandomExampleIntoEditor();
        console.log('[Random] Example loaded into editor, validating and rendering...');
        const ok = await validateAndRender();
        console.log('[Random] validateAndRender returned:', ok);
        console.log('[Random] STATE.currentSvg length:', STATE.currentSvg?.length || 0);
        console.log('[Random] STATE.beautifiedSvg length:', STATE.beautifiedSvg?.length || 0);
        if (ok) {
          showToast('Loaded a random example.', 'success');
        } else {
          showToast('Example loaded but failed to render. Please retry.', 'error');
        }
      } catch (e) {
        console.error('Random load failed', e);
        showToast('Could not load example.', 'error');
      } finally {
        randomBtn.disabled = false;
        randomBtn.removeAttribute('aria-busy');
      }
    });
  }

  if (copySvgBtn && svgCode) {
    copySvgBtn.addEventListener('click', () => {
      // Ensure the textarea reflects the currently selected mode before copying
      updateSvgDisplay();
      copyToClipboard(svgCode.value);
    });
  }

  if (svgCode) {
    // Keep highlight scroll in sync with textarea scroll
    const highlight = document.getElementById('svg-code-highlight');
    const syncScroll = () => {
      if (!highlight) return;
      highlight.scrollTop = svgCode.scrollTop;
      highlight.scrollLeft = svgCode.scrollLeft;
    };
    svgCode.addEventListener('scroll', syncScroll);
    window.addEventListener('resize', syncScroll);
    syncScroll();

    // Always allow editing; live update preview and optimized output
    svgCode.addEventListener('input', () => {
      const code = svgCode.value;
      const parsed = parseSvgSafely(code);
      if (parsed.ok) {
        displayPreview(code);
        renderSvgHighlight(code);
      } else {
        showError('Invalid SVG code. Please fix errors.');
      }
    });
  }

  // SVG mode toggle (Beautiful vs Optimized)
  const modeRadios = document.querySelectorAll('input[name="svg-mode"]');
  modeRadios.forEach(radio => {
    radio.addEventListener('change', (e) => {
      if (e.target.checked) {
        STATE.svgMode = e.target.value;
        updateSvgDisplay();
      }
    });
  });

  // AI Settings: Inline Controls
  const aiSettingsInline = document.getElementById('ai-settings-inline');
  const aiEnabledToggle = document.getElementById('ai-enabled-inline');
  const aiAudienceSelect = document.getElementById('ai-audience-inline');

  if (aiSettingsInline) {
    // Show settings always so users can see where they are
    aiSettingsInline.style.display = 'block';

    if (STATE.aiAvailable) {
      // AI Available: Enable controls
      aiEnabledToggle.disabled = false;
      aiEnabledToggle.parentElement.title = "Enable local AI narrative enhancement";
      if (STATE.aiModelState !== 'available') {
        setAIStatus('Turning this on downloads an AI model to your device. The browser may need 22 GB of free space.');
      }
      
      if (STATE.aiEnabled) {
        aiAudienceSelect.style.display = 'block';
        
        // Restore saved toggle state
        if (aiEnabledToggle && STATE.aiEnabled !== null) {
          aiEnabledToggle.checked = STATE.aiEnabled;
        }
      }
    } else {
      // AI Not Available: Disable controls and show explanation
      aiEnabledToggle.disabled = true;
      aiEnabledToggle.checked = false;
      aiAudienceSelect.style.display = 'none';
      
      const label = document.querySelector('label[for="ai-enabled-inline"]');
      if (label) {
        label.style.opacity = '0.6';
        label.style.cursor = 'not-allowed';
        // Add detailed tooltip
        label.title = "Local AI not detected. Requires a desktop browser with a built-in language model, such as Chrome 148 or later.";
        
        const span = label.querySelector('span');
        if (span && !span.textContent.includes('Unavailable')) {
          span.textContent = "🤖 Enhance with AI (Unavailable)";
        }
      }
    }

    // AI Enable/Disable Toggle
    aiEnabledToggle?.addEventListener('change', async () => {
      aiDownload?.abort();
      if (aiEnabledToggle.checked && STATE.aiModelState !== 'available') {
        const ready = await downloadAIModel();
        if (!ready) {
          // Leave the checkbox alone if a newer download has started
          if (!aiDownload) aiEnabledToggle.checked = false;
          return;
        }
      } else {
        setAIStatus('');
      }
      STATE.aiEnabled = aiEnabledToggle.checked;
      saveAIPreferences();
      
      // Show/hide audience selector based on toggle
      aiAudienceSelect.style.display = STATE.aiEnabled ? 'block' : 'none';
      
      // Re-generate narrative if diagram is loaded
      const mermaidSource = document.getElementById('mermaid-source')?.value || '';
      if (mermaidSource.trim()) {
        const metadata = parseMermaidMetadata(mermaidSource);
        await generateDiagramNarrative(mermaidSource, metadata);
      }
    });

    // Audience Selector
    aiAudienceSelect?.addEventListener('change', async () => {
      STATE.aiAudience = aiAudienceSelect.value;
      saveAIPreferences();
      
      // Re-generate narrative with new audience if AI is enabled
      if (STATE.aiEnabled) {
        const mermaidSource = document.getElementById('mermaid-source')?.value || '';
        if (mermaidSource.trim()) {
          const metadata = parseMermaidMetadata(mermaidSource);
          await generateDiagramNarrative(mermaidSource, metadata);
        }
      }
    });

    // Initialize with current state
    aiEnabledToggle.checked = STATE.aiEnabled === true;
    if (STATE.aiEnabled) {
      aiAudienceSelect.style.display = 'block';
      aiAudienceSelect.value = STATE.aiAudience;
    }
  }
}

/** Load examples manifest */
async function loadExamplesManifest() {
  try {
    console.log('[loadExamplesManifest] Fetching manifest from:', CONFIG.examplesManifest);
    const res = await fetch(CONFIG.examplesManifest, { cache: 'no-store' });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status} fetching manifest`);
    }
    const manifest = await res.json();
    console.log('[loadExamplesManifest] Manifest loaded, examples count:', manifest.examples?.length || 0);

    const supportedExamples = (manifest.examples || []).filter(ex => isDiagramTypeSupported(ex.type));
    if ((manifest.examples || []).length !== supportedExamples.length) {
      console.warn('[loadExamplesManifest] Unsupported examples removed from manifest');
    }
    if (!supportedExamples.length) {
      throw new Error('No supported examples available');
    }

    return { ...manifest, examples: supportedExamples };
  } catch (error) {
    console.error('[loadExamplesManifest] Failed to load manifest:', error);
    console.warn('[loadExamplesManifest] Falling back to inline examples (likely file:// or fetch blocked)');
    const inlineExamples = Object.keys(INLINE_EXAMPLES).map((file) => ({
      file,
      type: file.includes('gantt') ? 'gantt' : 'flowchart',
    }));
    return { examples: inlineExamples };
  }
}

/** Pick a random example entry */
function pickRandomExample(manifest) {
  const list = manifest.examples || [];
  if (!list.length) throw new Error('No examples available');
  const idx = Math.floor(Math.random() * list.length);
  return list[idx];
}

/** Fetch example content by file */
async function fetchExample(file) {
  try {
    console.log('[fetchExample] Fetching:', `./examples/${file}`);
    const res = await fetch(`./examples/${file}`, { cache: 'no-store' });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status} fetching ${file}`);
    }
    const content = await res.text();
    console.log('[fetchExample] Loaded example, length:', content.length);
    return content;
  } catch (error) {
    console.error('[fetchExample] Failed to load example:', file, error);
    if (INLINE_EXAMPLES[file]) {
      console.warn('[fetchExample] Using inline fallback for', file);
      return INLINE_EXAMPLES[file];
    }
    throw error;
  }
}

/** Load a random example into the editor */
async function loadRandomExampleIntoEditor() {
  const manifest = await loadExamplesManifest();
  const example = pickRandomExample(manifest);
  const content = await fetchExample(example.file);
  const sourceInput = document.getElementById('mermaid-source');
  if (sourceInput) {
    sourceInput.value = content.trim();
    STATE.userEdited = false;
    // Do not persist auto-loaded examples; keep storage reserved for user edits
  }
  return content;
}

/**
 * Live validation and rendering on every keystroke
 * Shows errors subtly in editor; silently updates preview on success
 */
async function validateAndRender() {
  const sourceInput = document.getElementById('mermaid-source');
  const editorError = document.getElementById('editor-error');
  const helpItems = [];
  
  if (!sourceInput) {
    console.error('[validateAndRender] sourceInput element not found');
    return false;
  }
  
  let mermaidSource = sourceInput.value.trim();
  console.log('[validateAndRender] Source length:', mermaidSource.length);
  
  if (!mermaidSource) {
    // Empty editor: clear previews and error
    console.log('[validateAndRender] Empty source, clearing preview');
    editorError.textContent = '';
    editorError.classList.remove('show');
    displayPreview('');
    return false;
  }
  
  try {
    console.log('[validateAndRender] Ensuring metadata...');
    // Ensure required metadata; auto-insert if missing
    const ensured = ensureMetadata(mermaidSource);
    mermaidSource = ensured.source;
    const metadata = ensured.metadata;
    if (ensured.added) {
      // Reflect auto-added annotations back into the textarea
      if (sourceInput) sourceInput.value = mermaidSource;
      showToast('Title and description added for accessibility.', 'info');
    }

    const diagramType = detectDiagramType(mermaidSource);
    if (!isDiagramTypeSupported(diagramType)) {
      const msg = `${diagramType || 'This'} diagram type requires a Mermaid plugin that is not bundled yet. Rendering is not supported.`;
      editorError.textContent = msg;
      editorError.classList.add('show');
      showToast(msg, 'error');
      setRenderHelp([{ message: msg }]);
      // Clear any stale previews so UI does not show a previous diagram
      displayPreview('');
      return false;
    }

    // Preflight: Mermaid syntax validation
    if (window.mermaid && typeof window.mermaid.parse === 'function') {
      try {
        await window.mermaid.parse(mermaidSource);
        console.log('[validateAndRender] Mermaid parse preflight passed');
      } catch (err) {
        const line = extractMermaidErrorLine(err);
        const msg = `Mermaid parse error: ${err?.str || err?.message || err}`;
        console.error('[validateAndRender]', msg);
        editorError.textContent = msg;
        editorError.classList.add('show');
        showToast(msg, 'error');
        setRenderHelp([{ message: msg, line }]);
        // Clear any stale previews so UI does not show a previous diagram
        displayPreview('');
        return false;
      }
    }

    // Lint pass for common authoring issues
    const lintWarnings = lintMermaidSource(mermaidSource, diagramType);
    if (lintWarnings.length) {
      console.warn('[lint] warnings:', lintWarnings);
      const lintText = lintWarnings.map((w) => w.line ? `Line ${w.line}: ${w.message}` : w.message).join(' • ');
      showToast(`Lint: ${lintText}`, 'info', 5000);
      helpItems.push(...lintWarnings);
    }
    
    // Render Mermaid (with a single retry if we get an empty SVG)
    let svg = '';
    let contentCheck = { valid: false, reason: 'Not rendered yet' };
    for (let attempt = 1; attempt <= 2; attempt += 1) {
      console.log(`[validateAndRender] Render attempt ${attempt}...`);
      svg = await renderMermaidDiagram(mermaidSource);
      console.log('[validateAndRender] Got SVG from Mermaid, length:', svg.length);

      contentCheck = typeof validateSvgHasContent === 'function'
        ? validateSvgHasContent(svg)
        : { valid: !!svg, reason: 'validateSvgHasContent missing' };

      if (contentCheck.valid) {
        console.log('[validateAndRender] SVG content validation passed');
        break;
      }

      console.warn('[validateAndRender] Empty/invalid SVG, reason:', contentCheck.reason);
      if (attempt === 2) {
        const msg = contentCheck.reason || 'Empty SVG generated';
        editorError.textContent = msg;
        editorError.classList.add('show');
        showToast(msg, 'error');
        setRenderHelp(helpItems.length ? helpItems : [{ message: msg }]);
        // Clear any stale previews so UI does not show a previous diagram
        displayPreview('');
        return false;
      }

      // Briefly yield before retrying to let Mermaid/layout settle
      await new Promise((resolve) => requestAnimationFrame(resolve));
    }
    
    // Apply accessibility transformations
    console.log('[validateAndRender] Applying accessibility transformations...');
    const accessibleSvg = applyAccessibilityTransformations(svg, metadata);
    console.log('[validateAndRender] Accessibility transformations complete, SVG length:', accessibleSvg.length);
    
    // Ensure viewBox so the preview has measurable dimensions
    const sizedSvg = ensureViewBox(accessibleSvg);
    console.log('[validateAndRender] After ensureViewBox, SVG length:', sizedSvg.length);

    // Render a dark-themed version for the dark preview pane (non-blocking; falls back to light on failure)
    STATE.darkSvg = await renderDarkModeVersion(mermaidSource, metadata) || sizedSvg;
    console.log('[validateAndRender] Dark SVG length:', STATE.darkSvg.length);
    
    // Display preview
    console.log('[validateAndRender] Calling displayPreview with SVG length:', sizedSvg.length);
    displayPreview(sizedSvg);
    console.log('[validateAndRender] displayPreview returned, checking STATE...');
    console.log('[validateAndRender] STATE.currentSvg length:', STATE.currentSvg?.length || 0);
    console.log('[validateAndRender] STATE.beautifiedSvg length:', STATE.beautifiedSvg?.length || 0);
    console.log('[validateAndRender] STATE.optimizedSvg length:', STATE.optimizedSvg?.length || 0);
    
    // Generate and display narrative
    console.log('[validateAndRender] Generating narrative...');
    await generateDiagramNarrative(mermaidSource, metadata);

    // Notify when the accessible preview is refreshed (throttled)
    const now = Date.now();
    if (now - STATE.lastPreviewToastMs > 1200) {
      showToast('Accessible preview updated.', 'success');
      STATE.lastPreviewToastMs = now;
    }
    
    // Store current state only when user has edited the source
    saveDiagramToStorage(mermaidSource, STATE.userEdited);
    
    // Clear any previous error
    editorError.textContent = '';
    editorError.classList.remove('show');
    setRenderHelp(helpItems);
    
    // Verify the UI is updated
    const lightPreview = document.getElementById('preview-light');
    const darkPreview = document.getElementById('preview-dark');
    const svgCodeEl = document.getElementById('svg-code');
    console.log('[validateAndRender] Verification - lightPreview has content:', !!lightPreview?.querySelector('svg'));
    console.log('[validateAndRender] Verification - darkPreview has content:', !!darkPreview?.querySelector('svg'));
    console.log('[validateAndRender] Verification - svgCode has value:', !!svgCodeEl?.value);
    
    console.log('[validateAndRender] Complete, returning true');
    return true;
  } catch (error) {
    // Show subtle error in editor area
    console.error('[validateAndRender] Error during rendering:', error);
    editorError.textContent = error.message;
    editorError.classList.add('show');
    setRenderHelp([{ message: error.message }]);
    // Clear any stale previews so UI does not show a previous diagram
    displayPreview('');
    return false;
  }
}

/**
 * Handle render button click (deprecated; use validateAndRender instead)
 */
async function handleRender() {
  return validateAndRender();
}

/**
 * Ensure Mermaid source has required accessibility annotations.
 * If missing, auto-insert defaults and return updated source and metadata.
 */
function ensureMetadata(source) {
  const current = parseMermaidMetadata(source);
  let added = false;
  let updated = source;
  const lines = [];

  if (!current.title) {
    lines.push('%%accTitle Untitled Diagram');
    added = true;
  }
  if (!current.description) {
    lines.push('%%accDescr Auto-generated description for accessibility. Please customize.');
    added = true;
  }

  if (added) {
    // Append annotations at the end to avoid impacting Mermaid parsing
    updated = source + (source.endsWith('\n') ? '' : '\n') + lines.join('\n') + '\n';
  }

  const finalMeta = parseMermaidMetadata(updated);
  return { source: updated, metadata: finalMeta, added };
}

/**
 * Show an accessible modal dialog
 */
function showModal(message, tone = 'info') {
  const overlay = document.getElementById('modal-overlay');
  const dialog = document.getElementById('modal');
  const msgEl = document.getElementById('modal-message');
  const closeBtn = document.getElementById('modal-close');

  if (!overlay || !dialog || !msgEl || !closeBtn) {
    // Fallback to status area if modal not present
    showSuccess(message);
    return;
  }

  msgEl.textContent = message;
  msgEl.classList.remove('info', 'error', 'success');
  if (tone === 'error') msgEl.classList.add('error');
  else if (tone === 'success') msgEl.classList.add('success');
  else msgEl.classList.add('info');

  overlay.removeAttribute('hidden');
  dialog.setAttribute('aria-hidden', 'false');
  closeBtn.focus();

  function closeModal() {
    dialog.setAttribute('aria-hidden', 'true');
    overlay.setAttribute('hidden', '');
    // Return focus to the editor for good UX
    document.getElementById('mermaid-source')?.focus();
    // Cleanup listeners
    overlay.removeEventListener('click', overlayHandler);
    document.removeEventListener('keydown', escHandler);
    closeBtn.removeEventListener('click', closeModal);
  }

  function overlayHandler(e) {
    if (e.target === overlay) closeModal();
  }
  function escHandler(e) {
    if (e.key === 'Escape') closeModal();
  }

  overlay.addEventListener('click', overlayHandler);
  document.addEventListener('keydown', escHandler);
  closeBtn.addEventListener('click', closeModal);
}

/**
 * Show a non-blocking, auto-dismissing accessible toast message
 */
function showToast(message, tone = 'info', timeout = 4000) {
  let container = document.getElementById('toast-container');
  if (!container) {
    container = document.createElement('div');
    container.id = 'toast-container';
    container.className = 'toast-container';
    container.setAttribute('aria-live', 'polite');
    container.setAttribute('aria-atomic', 'true');
    document.body.appendChild(container);
  }

  const toast = document.createElement('div');
  toast.className = 'toast';

  const msg = document.createElement('div');
  msg.className = 'toast-message ' + tone;
  msg.textContent = message;

  const close = document.createElement('button');
  close.type = 'button';
  close.className = 'toast-close';
  close.setAttribute('aria-label', 'Dismiss notification');
  close.textContent = '×';
  close.addEventListener('click', () => {
    if (toast.parentNode) toast.parentNode.removeChild(toast);
  });

  toast.appendChild(msg);
  toast.appendChild(close);
  container.appendChild(toast);

  setTimeout(() => {
    if (toast.parentNode === container) container.removeChild(toast);
  }, timeout);
}

/**
 * Initialize theme toggle button with prefers-color-scheme fallback
 */
function initializeThemeToggle() {
  const prefersDark = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
  const existing = document.documentElement.getAttribute('data-theme');
  const startTheme = existing || (prefersDark ? 'dark' : 'light');
  setTheme(startTheme);
}

function toggleTheme() {
  const current = document.documentElement.getAttribute('data-theme') || 'light';
  setTheme(current === 'dark' ? 'light' : 'dark');
}

function setTheme(mode) {
  const safeMode = mode === 'dark' ? 'dark' : 'light';
  const btn = document.getElementById('theme-toggle-btn');
  document.documentElement.setAttribute('data-theme', safeMode);
  if (btn) {
    btn.setAttribute('aria-pressed', safeMode === 'dark');
    btn.textContent = safeMode === 'dark' ? '☾' : '☀︎';
  }
}

/**
 * Draggable splitter between Mermaid and SVG panes
 */
function setupSplitter() {
  const container = document.querySelector('.code-split');
  const splitter = document.getElementById('splitter');
  if (!container || !splitter) return;

  const min = 20;
  const max = 80;

  const setPosition = (pct) => {
    const clamped = Math.min(max, Math.max(min, pct));
    container.style.setProperty('--split-left', `${clamped}%`);
    container.style.setProperty('--split-right', `${100 - clamped}%`);
    splitter.setAttribute('aria-valuenow', clamped.toFixed(0));
  };

  const handlePointerMove = (clientX) => {
    const rect = container.getBoundingClientRect();
    const pct = ((clientX - rect.left) / rect.width) * 100;
    setPosition(pct);
  };

  const startDrag = (startEvent) => {
    startEvent.preventDefault();
    const move = (ev) => handlePointerMove(ev.clientX);
    const stop = () => {
      window.removeEventListener('mousemove', move);
      window.removeEventListener('mouseup', stop);
    };
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', stop);
  };

  splitter.addEventListener('mousedown', startDrag);

  splitter.addEventListener('keydown', (e) => {
    const step = 4;
    const current = Number(splitter.getAttribute('aria-valuenow')) || 50;
    if (e.key === 'ArrowLeft') {
      setPosition(current - step);
      e.preventDefault();
    }
    if (e.key === 'ArrowRight') {
      setPosition(current + step);
      e.preventDefault();
    }
  });
}

/**
 * Format SVG for readability (Beautiful mode)
 */
function formatSvg(svgString) {
  if (!svgString) return '';
  
  try {
    // Use xml-formatter if available for professional formatting
    if (xmlFormatter) {
      const formatted = xmlFormatter(svgString, { 
        indentation: '  ', 
        lineSeparator: '\n' 
      });
      return formatted.endsWith('\n') ? formatted : `${formatted}\n`;
    }
    
    // Fallback to basic formatting
    const parser = new DOMParser();
    const doc = parser.parseFromString(svgString, 'image/svg+xml');
    if (doc.querySelector('parsererror')) return svgString;
    
    const serializer = new XMLSerializer();
    let formatted = serializer.serializeToString(doc);
    
    // Add line breaks and basic indentation
    formatted = formatted
      .replace(/></g, '>\n<')
      .split('\n')
      .map(line => line.trim())
      .join('\n');
    
    return formatted.endsWith('\n') ? formatted : `${formatted}\n`;
  } catch (e) {
    console.warn('formatSvg error:', e);
    return svgString;
  }
}

/**
 * Optimize SVG for production (Optimized mode)
 */
function optimizeSvg(svgString) {
  if (!svgString) return '';
  
  try {
    // Use SVGO if available for professional optimization
    if (SVGO && typeof SVGO.optimize === 'function') {
      const result = SVGO.optimize(svgString, {
        multipass: true,
        plugins: [
          {
            name: 'preset-default',
            params: {
              overrides: {
                removeViewBox: false,
                removeTitle: false,
                removeDesc: false,
                cleanupIds: false
              }
            }
          }
        ]
      });
      return result.data || svgString;
    }
    
    // Fallback to basic minification
    let optimized = svgString
      .replace(/\s+/g, ' ')
      .replace(/> </g, '><')
      .replace(/\s*=\s*/g, '=')
      .trim();
    
    return optimized;
  } catch (e) {
    console.warn('optimizeSvg error:', e);
    return svgString;
  }
}

/**
 * Update SVG code display based on current mode
 */
function updateSvgDisplay() {
  const svgCode = document.getElementById('svg-code');
  
  if (!svgCode) {
    console.warn('[updateSvgDisplay] svgCode element not found!');
    return;
  }
  
  // Allow empty SVG to clear the display
  if (!STATE.currentSvg) {
    console.log('[updateSvgDisplay] STATE.currentSvg is empty, clearing SVG code display');
    svgCode.value = '';
    renderSvgHighlight('');
    return;
  }
  
  console.log('[updateSvgDisplay] Updating SVG code display, STATE.currentSvg length:', STATE.currentSvg.length);
  
  // Generate formatted/optimized versions if not cached
  if (!STATE.beautifiedSvg) {
    STATE.beautifiedSvg = formatSvg(STATE.currentSvg);
    console.log('[updateSvgDisplay] Generated beautifiedSvg, length:', STATE.beautifiedSvg.length);
  }
  if (!STATE.optimizedSvg) {
    STATE.optimizedSvg = optimizeSvg(STATE.currentSvg);
    console.log('[updateSvgDisplay] Generated optimizedSvg, length:', STATE.optimizedSvg.length);
  }
  
  // Display based on current mode
  if (STATE.svgMode === 'beautiful') {
    svgCode.value = STATE.beautifiedSvg;
    console.log('[updateSvgDisplay] Set textarea to beautifiedSvg, value length:', svgCode.value.length);
  } else {
    svgCode.value = STATE.optimizedSvg;
    console.log('[updateSvgDisplay] Set textarea to optimizedSvg, value length:', svgCode.value.length);
  }
  
  // Refresh highlighting
  renderSvgHighlight(svgCode.value);
  
  // Update size metrics
  updateSizeMetrics();
}

/**
 * Update size metrics display
 */
function updateSizeMetrics() {
  const beautifulLabel = document.querySelector('label[for="mode-beautiful"]');
  const optimizedLabel = document.querySelector('label[for="mode-optimized"]');
  
  if (!beautifulLabel || !optimizedLabel) return;
  
  const beautifiedSize = STATE.beautifiedSvg.length;
  const optimizedSize = STATE.optimizedSvg.length;
  
  const formatSize = (bytes) => `${(bytes / 1024).toFixed(1)} KB`;
  const formatPercentVsBeautified = (base, current) => {
    if (!base) return '';
    const diff = ((current - base) / base) * 100;
    if (!Number.isFinite(diff)) return '';
    const sign = diff > 0 ? '+' : '';
    return `${sign}${diff.toFixed(0)}% vs Beautiful`;
  };
  
  // Beautiful: size only
  beautifulLabel.innerHTML = `Beautiful <span class="size-hint">• ${formatSize(beautifiedSize)}</span>`;
  
  // Optimized: size plus delta vs Beautiful
  const pct = formatPercentVsBeautified(beautifiedSize, optimizedSize);
  optimizedLabel.innerHTML = pct
    ? `Optimized <span class="size-hint">• ${formatSize(optimizedSize)} (${pct})</span>`
    : `Optimized <span class="size-hint">• ${formatSize(optimizedSize)}</span>`;
}

/**
 * Display SVG preview in light and dark modes
 */
function displayPreview(svgString) {
  console.log('[displayPreview] Called with SVG length:', svgString.length);
  const lightPreview = document.getElementById('preview-light');
  const darkPreview = document.getElementById('preview-dark');
  
  // Show placeholder message when empty
  const placeholderMessage = '<p class="preview-placeholder">Render a diagram to see a preview</p>';
  const contentToDisplay = svgString || placeholderMessage;
  
  // Always render fresh—previews are never cached; always written directly to DOM
  if (lightPreview) {
    lightPreview.innerHTML = contentToDisplay;
    console.log('[displayPreview] Updated light preview, innerHTML length:', lightPreview.innerHTML.length);
  } else {
    console.warn('[displayPreview] lightPreview element not found!');
  }
  
  if (darkPreview) {
    // Use the dark-themed SVG if available (rendered with Mermaid dark theme);
    // fall back to the light SVG so the pane is never empty.
    const darkContent = svgString ? (STATE.darkSvg || contentToDisplay) : placeholderMessage;
    darkPreview.innerHTML = darkContent;
    // Keep the class for any residual CSS overrides (e.g. forced-colors mode)
    const svg = darkPreview.querySelector('svg');
    if (svg) svg.classList.add('dark-mode');
    console.log('[displayPreview] Updated dark preview, innerHTML length:', darkPreview.innerHTML.length);
  } else {
    console.warn('[displayPreview] darkPreview element not found!');
  }

  // Store raw SVG and clear cached versions
  STATE.currentSvg = svgString;
  if (!svgString) STATE.darkSvg = '';
  STATE.beautifiedSvg = '';
  STATE.optimizedSvg = '';
  
  console.log('[displayPreview] STATE.currentSvg set, length:', STATE.currentSvg.length, 'calling updateSvgDisplay');
  // Update the SVG code display based on current mode
  updateSvgDisplay();
  
  // Log final state
  console.log('[displayPreview] Complete. Preview divs updated:', !!lightPreview?.innerHTML, !!darkPreview?.innerHTML);
}

/**
 * Render syntax highlighting for SVG code
 */
function renderSvgHighlight(svgString) {
  const highlight = document.getElementById('svg-code-highlight');
  const textarea = document.getElementById('svg-code');
  if (!highlight) return;

  const escapeHtml = (str) => str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');

  let html = escapeHtml(svgString || '');

  // Highlight comments
  html = html.replace(/(&lt;!--[\s\S]*?--&gt;)/g, '<span class="hl-comment">$1</span>');

  // Highlight tags and attributes
  html = html.replace(/(&lt;\/?)([a-zA-Z0-9:-]+)([^&]*?)(\/?&gt;)/g, (match, open, tag, attrs, close) => {
    const attrHtml = attrs.replace(/([a-zA-Z_:.-]+)(\s*=\s*"[^"]*")/g, (m, name, value) => {
      const lower = name.toLowerCase();
      const cls = lower.startsWith('aria-') || lower === 'role' || lower.startsWith('acc')
        ? 'hl-aria'
        : (lower.includes('style') || lower === 'class' || lower === 'fill' || lower === 'stroke' || lower.startsWith('data-'))
          ? 'hl-style'
          : 'hl-attr';
      return `<span class="${cls}">${name}${value}</span>`;
    });
    return `${open}<span class="hl-tag">${tag}</span>${attrHtml}${close}`;
  });

  // Highlight text nodes between tags
  html = html.replace(/&gt;([^<]+?)&lt;/g, (m, text) => {
    if (!text.trim()) return m;
    return `&gt;<span class="hl-text">${text}</span>&lt;`;
  });

  highlight.innerHTML = html;

  // Keep scroll positions aligned after re-render
  if (textarea) {
    highlight.scrollTop = textarea.scrollTop;
    highlight.scrollLeft = textarea.scrollLeft;
  }
}

/**
 * Handle export button click
 */
function handleExport() {
  // Ensure the textarea reflects the current mode before exporting
  updateSvgDisplay();

  // Prefer the SVG code textarea if present (may include edits)
  const svgCode = document.getElementById('svg-code');
  let svgString = svgCode?.value;
  if (!svgString) {
    const lightPreview = document.getElementById('preview-light');
    const svg = lightPreview?.querySelector('svg');
    if (!svg) {
      showError('No diagram to export. Render a diagram first.');
      return;
    }
    svgString = new XMLSerializer().serializeToString(svg);
  }

  // Validate SVG semantics before exporting and surface any issues to the user
  const semantics = validateSvgSemantics(svgString);
  if (!semantics.valid) {
    const issueList = semantics.issues.map(i => `• ${i}`).join('\n');
    showError(`Export blocked: the SVG has accessibility issues that must be fixed:\n${issueList}`);
    console.warn('[Export] SVG semantic validation failed:', semantics.issues);
    return;
  }
  if (semantics.warnings.length > 0) {
    const warnList = semantics.warnings.map(w => `• ${w}`).join('\n');
    console.warn('[Export] SVG semantic warnings:', semantics.warnings);
    showToast(`SVG exported with ${semantics.warnings.length} accessibility warning(s). See console for details.`, 'info', 6000);
  }

  const blob = new Blob([svgString], { type: 'image/svg+xml' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'diagram-accessible.svg';
  a.click();
  URL.revokeObjectURL(url);

  if (semantics.warnings.length === 0) {
    showSuccess('SVG exported successfully');
  }
}

/** Copy helper */
async function copyToClipboard(text) {
  try {
    await navigator.clipboard.writeText(text || '');
    showSuccess('SVG code copied to clipboard');
  } catch (e) {
    showError('Failed to copy to clipboard');
  }
}

/** Parse SVG safely to validate edits */
function parseSvgSafely(svgString) {
  try {
    const parser = new DOMParser();
    const doc = parser.parseFromString(svgString, 'image/svg+xml');
    const err = doc.querySelector('parsererror');
    if (err) return { ok: false, error: err.textContent };
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e.message };
  }
}

/**
 * Clear all cached data from localStorage
 */
function clearStorageCache() {
  try {
    localStorage.removeItem('lastDiagram');
  } catch (e) {
    console.warn('Could not clear localStorage:', e);
  }
}

/**
 * Save diagram source to localStorage
 */
function saveDiagramToStorage(source, userEdited = true) {
  try {
    const payload = JSON.stringify({ source, userEdited: !!userEdited });
    localStorage.setItem('lastDiagram', payload);
  } catch (e) {
    console.warn('Could not save to localStorage:', e);
  }
}

/**
 * Restore last diagram from localStorage
 */
function restoreLastDiagram() {
  try {
    const raw = localStorage.getItem('lastDiagram');
    const sourceInput = document.getElementById('mermaid-source');
    if (!raw || !sourceInput) {
      console.log('[restoreLastDiagram] No saved diagram found or storage empty');
      return false;
    }

    let parsed = null;
    try {
      parsed = JSON.parse(raw);
    } catch (e) {
      // Legacy string-only storage
      parsed = { source: raw, userEdited: true };
    }

    if (parsed?.source && parsed.userEdited) {
      console.log('[restoreLastDiagram] Restoring user-edited diagram, length:', parsed.source.length);
      sourceInput.value = parsed.source;
      STATE.userEdited = true;
      return true;
    }

    console.log('[restoreLastDiagram] Skipping restore because last diagram was auto-loaded or empty');
    return false;
  } catch (e) {
    console.warn('[restoreLastDiagram] Could not restore from localStorage:', e);
    return false;
  }
}

/**
 * Show error message
 */
function showError(message) {
  const status = document.getElementById('status');
  if (status) {
    status.textContent = `❌ ${message}`;
    status.setAttribute('role', 'alert');
    status.setAttribute('aria-live', 'assertive');
    status.classList.add('error');
  }
}

/**
 * Show success message
 */
function showSuccess(message) {
  const status = document.getElementById('status');
  if (status) {
    status.textContent = `✓ ${message}`;
    status.setAttribute('role', 'status');
    status.setAttribute('aria-live', 'polite');
    status.classList.remove('error');
  }
}

// Initialize app when DOM is ready
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', initializeApp);
} else {
  initializeApp();
}
