// CDP runner — a debugging tool that captures the page and shows both the raw
// accessibility tree and the normalized form. No AI, no backend. Use it to see
// what the learner will be given (design doc §4.1, §9.2).

import { chromium } from 'playwright-core';
import { normalizeSnapshot, renderForPrompt } from '../lib/normalize.js';

const CDP_URL = 'http://localhost:9222';
const FORM_PATH = '/booking/air';

async function main(): Promise<void> {
  console.log(`Connecting to Chrome over CDP at ${CDP_URL} ...`);
  const browser = await chromium.connectOverCDP(CDP_URL);

  const context = browser.contexts()[0];
  if (!context) {
    throw new Error('No browser context — is Chrome running with --remote-debugging-port=9222?');
  }

  const page = context.pages().find((p) => p.url().includes(FORM_PATH));
  if (!page) {
    throw new Error(`No tab open at ${FORM_PATH}. Open http://localhost:3000${FORM_PATH} first.`);
  }

  const raw = await page.locator('body').ariaSnapshot();

  console.log('\n=== RAW accessibility tree ===');
  console.log(raw);

  console.log('\n=== NORMALIZED (what the model will be given) ===');
  console.log(renderForPrompt(normalizeSnapshot(raw)));

  process.exit(0);
}

main().catch((error: unknown) => {
  console.error('\nCapture failed:', error instanceof Error ? error.message : error);
  process.exit(1);
});
