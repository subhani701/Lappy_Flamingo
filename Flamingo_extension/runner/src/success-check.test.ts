// Phase B / Layer 1 (§7.1) — the §5.2 detection runs OFFLINE against recorded
// pages, in CI, with zero portal contact. Proves the four-condition check
// classifies a real confirmation page as confirmed and both failure shapes
// (error banner, silent no-op) as failed — the detection logic §7.1 says must be
// tested here, not by provoking a real portal.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { evaluateSuccess } from '../../shared/success-check.js';
import type { SuccessCheck } from '../../shared/recipe.js';

const fixture = (name: string): string => {
  const p = fileURLToPath(new URL(`../../portals/automation-voltusfreight-net/fixtures/success/${name}`, import.meta.url));
  // The evaluator works on the region's text; strip tags/comments from the page.
  return readFileSync(p, 'utf8').replace(/<!--[\s\S]*?-->/g, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
};

// A REAL successCheck (not the placeholder) — this is what Phase E will learn.
const check: SuccessCheck = {
  confirmationRegex: '^SUS-\\d{4,}$',
  readFrom: 'css:.result-panel',
  mustContainText: ['created successfully'],
  errorMarkers: ['error', 'already exists', 'required', 'failed', 'not saved'],
};

describe('Phase B — §5.2 detection offline (Layer 1)', () => {
  it('a real confirmation page → confirmed, with the number extracted', () => {
    const out = evaluateSuccess(fixture('confirmed.html'), check);
    expect(out.phase).toBe('confirmed');
    expect(out.confirmation).toBe('SUS-000123');
  });

  it('an error banner → FAILED even though it contains a number (invariant #1)', () => {
    const out = evaluateSuccess(fixture('error-banner.html'), check);
    expect(out.phase).toBe('failed');
    expect(out.reason).toMatch(/error markers/i);
  });

  it('a silent no-op (form still shown) → FAILED, not success', () => {
    const out = evaluateSuccess(fixture('no-confirmation.html'), check);
    expect(out.phase).toBe('failed');
    expect(out.reason).toMatch(/no confirmation/i);
  });

  it('confirmation present but success wording missing → FAILED (condition 3)', () => {
    const out = evaluateSuccess('Reference: SUS-000123', check);
    expect(out.phase).toBe('failed');
    expect(out.reason).toMatch(/wording missing/i);
  });

  it('the placeholder successCheck (regex ".+") is NOT a real check — flagged by design', () => {
    // Documents why the placeholder is unsafe: it "confirms" an error page.
    const placeholder: SuccessCheck = { confirmationRegex: '.+', readFrom: 'css:body', mustContainText: [], errorMarkers: [] };
    expect(evaluateSuccess(fixture('error-banner.html'), placeholder).phase).toBe('confirmed'); // ← the bug Phase E fixes
    expect(evaluateSuccess(fixture('error-banner.html'), check).phase).toBe('failed'); // ← the real check
  });
});
