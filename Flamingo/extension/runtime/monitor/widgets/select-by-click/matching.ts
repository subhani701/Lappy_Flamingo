import { collapseWhitespace } from '../../dom/element-text.js';

export function normalizeToken(text: string): string {
  return collapseWhitespace(text || '').toLowerCase();
}

function tokenize(text: string): string[] {
  return normalizeToken(text).split(/[^a-z0-9]+/).filter(Boolean);
}

// An option matches the value when the option's tokens are a PREFIX of the
// value's tokens: "FCA" ↔ "FCA - Free Carrier"; "Sea" ↔ "Sea". This prevents
// "Sea" from matching the "SEALEAD" service (a substring match would).
export function optionMatches(optionText: string, value: string): boolean {
  const normalized = normalizeToken(optionText);
  if (!normalized) return false;
  if (normalized === normalizeToken(value)) return true;
  const optionTokens = tokenize(optionText);
  const valueTokens = tokenize(value);
  return optionTokens.length > 0 && optionTokens.every((token, i) => valueTokens[i] === token);
}
