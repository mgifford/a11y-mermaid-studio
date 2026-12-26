/*
 * AGPL-3.0-or-later License - See LICENSE file for full text
 * Copyright (c) 2026 Mike Gifford
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { JSDOM } from 'jsdom';
import { createModelSession, getModelState, sanitizeNarrativeHtml } from '../browser-ai.js';

beforeEach(() => {
  const { window } = new JSDOM('');
  vi.stubGlobal('document', window.document);
  vi.stubGlobal('DOMParser', window.DOMParser);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('getModelState', () => {
  it('reports browsers without the Prompt API as unsupported', async () => {
    expect(await getModelState()).toBe('unsupported');
  });

  it('ignores the removed window.ai.languageModel API', async () => {
    const capabilities = vi.fn();
    vi.stubGlobal('ai', { languageModel: { capabilities } });
    expect(await getModelState()).toBe('unsupported');
    expect(capabilities).not.toHaveBeenCalled();
  });

  it.each(['unavailable', 'downloadable', 'downloading', 'available'])('passes on "%s"', async state => {
    vi.stubGlobal('LanguageModel', { availability: async () => state });
    expect(await getModelState()).toBe(state);
  });

  it('treats an error as unavailable', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.stubGlobal('LanguageModel', { availability: async () => { throw new Error('blocked'); } });
    expect(await getModelState()).toBe('unavailable');
  });
});

describe('createModelSession', () => {
  it('uses the options that availability was checked with, and reports progress', async () => {
    const availability = vi.fn(async () => 'downloadable');
    const create = vi.fn(async options => {
      const monitor = new EventTarget();
      options.monitor(monitor);
      monitor.dispatchEvent(Object.assign(new Event('downloadprogress'), { loaded: 0.5 }));
      return 'session';
    });
    vi.stubGlobal('LanguageModel', { availability, create });
    const onProgress = vi.fn();

    await getModelState();
    expect(await createModelSession({ onProgress })).toBe('session');
    expect(create.mock.calls[0][0]).toMatchObject(availability.mock.calls[0][0]);
    expect(onProgress).toHaveBeenCalledWith(50);
  });
});

describe('sanitizeNarrativeHtml', () => {
  it('keeps the tags that the prompt allows', () => {
    const html = '<p>A <strong>b</strong> <em>c</em></p><ul><li>d</li></ul>';
    expect(sanitizeNarrativeHtml(html)).toBe(html);
  });

  it('removes attributes, scripts and elements that are not allowed', () => {
    expect(sanitizeNarrativeHtml(
      '<p onclick="x()">Safe</p><img src="x" onerror="x()"><script>x()</script><a href="javascript:x()">link</a><svg onload="x()"></svg>'
    )).toBe('<p>Safe</p>link');
  });

  it('keeps escaped markup as text', () => {
    expect(sanitizeNarrativeHtml('<p>&lt;img src=x onerror=x()&gt;</p>')).toBe('<p>&lt;img src=x onerror=x()&gt;</p>');
  });

  it('removes a Markdown code fence', () => {
    expect(sanitizeNarrativeHtml('```html\n<p>Text</p>\n```')).toBe('<p>Text</p>');
  });
});
