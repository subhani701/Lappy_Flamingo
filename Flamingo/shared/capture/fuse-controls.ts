// Fuses each RawControl's multi-source name evidence into one confidence-ranked
// semantic name, then disambiguates duplicates. Pure — no DOM — so, like the
// rest of shared/, it runs identically wherever a caller extracted the raw
// controls from: the runner (Playwright) or the extension's content script.

import type { RawControl } from '../model/form-model.js';
import { resolveName, disambiguate, type NameEvidence } from '../model/name-resolver.js';
import { buildLocatorChain } from '../recipe/locator-ladder.js';

const ONPAGE = new Set(['aria-label', 'aria-labelledby', 'label[for]', 'wrapping-label', 'proximity', 'section', 'own-text', 'table-header']);

export function fuseControls(controls: RawControl[]): RawControl[] {
  const evList = controls.map((c) => (c.evidence ?? {}) as NameEvidence);
  const base = evList.map((ev) => resolveName(ev));
  const named = disambiguate(evList.map((ev, i) => ({ ev, resolved: base[i]! })));
  controls.forEach((c, i) => {
    if (named[i]!.name) c.accessibleName = named[i]!.name;
    // Composites (button-groups/tiles) keep their in-page group locator — they are
    // driven by select-by-click with group scoping, not a single-element chain.
    if (c.composite) {
      c.locatorFallbacks = [];
      delete c.evidence;
      return;
    }
    const b = base[i]!;
    // F1: build the ordered locator ladder from the control's own signals, rather
    // than the old primary-only rule (which fell through to `getByRole:input`).
    const chain = buildLocatorChain({
      tag: c.tag,
      type: c.type,
      role: c.role,
      name: b.name || undefined,
      nameOnPage: Boolean(b.name) && ONPAGE.has(b.source),
      placeholder: c.placeholder,
      domId: c.domId,
      nameAttr: c.nameAttr,
      dataField: c.dataField,
      containerClass: c.containerClass,
    });
    c.locator = chain.primary;
    c.locatorFallbacks = chain.fallbacks;
    delete c.evidence;
  });
  return controls;
}
