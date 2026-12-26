/*
 * AGPL-3.0-or-later License - See LICENSE file for full text
 * Copyright (c) 2026 Mike Gifford
 */

import { getModelState } from './browser-ai.js';

/**
 * AI Availability Diagnostics Helper
 * 
 * This file provides debugging help for browser AI availability issues.
 * If the AI controls don't appear in the app, open the browser console
 * and run: checkBrowserAIStatus()
 */

window.checkBrowserAIStatus = async function() {
  console.log('=== Browser AI Status Diagnostic ===');
  console.log('User Agent:', navigator.userAgent);
  console.log('Secure context (HTTPS or localhost)?', window.isSecureContext);

  const state = await getModelState();
  const explanations = {
    unsupported: '❌ This browser has no Prompt API (LanguageModel). Chrome has it from version 148 on desktop.',
    unavailable: '❌ This device cannot run the model, or a policy blocks it. Check disk space, memory and GPU.',
    downloadable: '⏳ The model is not downloaded yet. Turn on "Enhance with AI" to download it.',
    downloading: '⏳ The browser is downloading the model.',
    available: '✅ Model READY TO USE',
  };
  console.log('Model state:', state);
  console.log(explanations[state]);
  console.log('Requirements: https://developer.chrome.com/docs/ai/get-started#requirements');
  console.log('Chrome shows model details and errors at chrome://on-device-internals');
  return state;
};
