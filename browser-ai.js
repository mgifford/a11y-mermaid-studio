/*
 * AGPL-3.0-or-later License - See LICENSE file for full text
 * Copyright (c) 2026 Mike Gifford
 */

/**
 * The browser's built-in, on-device language model (the Prompt API).
 *
 * Chrome replaced `window.ai.languageModel` with the `LanguageModel` global, so
 * only that is used here. Edge exposes the same global with its own model.
 * https://developer.chrome.com/docs/ai/prompt-api
 */

// availability() and create() must be given the same options.
const MODEL_OPTIONS = {
  expectedInputs: [{ type: 'text', languages: ['en'] }],
  expectedOutputs: [{ type: 'text', languages: ['en'] }],
};

/**
 * @returns {Promise<'unsupported'|'unavailable'|'downloadable'|'downloading'|'available'>}
 *   'unsupported' means that this browser has no Prompt API.
 */
export async function getModelState() {
  if (!('LanguageModel' in globalThis)) return 'unsupported';
  try {
    return await globalThis.LanguageModel.availability(MODEL_OPTIONS);
  } catch (error) {
    console.log('[AI] Error checking AI availability:', error);
    return 'unavailable';
  }
}

/**
 * Creates a session. If the model is not on the device yet, this downloads it,
 * so only call it then from something the user did to ask for the download.
 *
 * @param {{ onProgress?: (percent: number) => void, signal?: AbortSignal }} [options]
 */
export function createModelSession({ onProgress, signal } = {}) {
  return globalThis.LanguageModel.create({
    ...MODEL_OPTIONS,
    ...(signal && { signal }),
    monitor(monitor) {
      monitor.addEventListener('downloadprogress', event => {
        onProgress?.(Math.round(event.loaded * 100));
      });
    },
  });
}

const ALLOWED_TAGS = new Set(['P', 'STRONG', 'EM', 'UL', 'OL', 'LI']);
const DROPPED_TAGS = new Set(['SCRIPT', 'STYLE', 'TEMPLATE', 'IFRAME', 'OBJECT', 'NOSCRIPT']);

/**
 * Reduces model output to the few tags the prompt asks for, without attributes.
 * The prompt contains the diagram source, which can come from someone else, so
 * the response must never be inserted into the page as it is.
 */
export function sanitizeNarrativeHtml(html) {
  const unfenced = html.trim().replace(/^```(?:html)?\s*|\s*```$/g, '');
  const parsed = new DOMParser().parseFromString(unfenced, 'text/html');
  const clean = document.createElement('div');

  const copy = (from, to) => {
    from.childNodes.forEach(node => {
      if (node.nodeType === 3) {
        to.append(node.data);
      } else if (node.nodeType === 1 && !DROPPED_TAGS.has(node.nodeName.toUpperCase())) {
        const target = ALLOWED_TAGS.has(node.nodeName)
          ? to.appendChild(document.createElement(node.nodeName))
          : to;
        copy(node, target);
      }
    });
  };
  copy(parsed.body, clean);
  return clean.innerHTML;
}
