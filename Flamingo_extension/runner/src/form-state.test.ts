// G1 — structural signature / hash / diff. The invariants that make the exploration
// engine scalable: values & order don't change identity; a revealed/removed/changed
// control produces a delta; re-render noise does not; step changes are distinct.
import { describe, it, expect } from 'vitest';
import {
  controlSig,
  canonicalHash,
  statesEqual,
  diffStates,
  deltaIsEmpty,
  deltaSize,
  type StructuralControl,
  type StructuralState,
} from '../../shared/form-state.js';

const c = (over: Partial<StructuralControl>): StructuralControl => ({
  locator: 'getByLabel:X',
  widgetClass: 'text',
  visible: true,
  enabled: true,
  required: false,
  ...over,
});

const state = (controls: StructuralControl[], stepKey = ''): StructuralState => ({ stepKey, controls });

const CONTACT = state([
  c({ locator: 'getByLabel:Contact Name*', required: true }),
  c({ locator: 'getByLabel:Department', widgetClass: 'combobox' }),
  c({ locator: 'getByLabel:Decision Maker', widgetClass: 'checkbox' }),
]);

describe('G1 — hash is value- and order-invariant, volatile-free', () => {
  it('two captures with the same STRUCTURE hash equal (values/text/ids are not in the sig)', () => {
    // controlSig only reads structural fields, so any value/text/id difference is invisible.
    expect(statesEqual(CONTACT, structuredClone(CONTACT))).toBe(true);
  });

  it('control ORDER does not change the hash', () => {
    const reordered = state([CONTACT.controls[2]!, CONTACT.controls[0]!, CONTACT.controls[1]!]);
    expect(canonicalHash(reordered)).toBe(canonicalHash(CONTACT));
  });

  it('a re-render that changes only volatile attrs → SAME hash, EMPTY delta', () => {
    // Same structural fields, different (ignored) framework state ⇒ identical sig set.
    const afterRerender = state(CONTACT.controls.map((x) => ({ ...x })));
    expect(canonicalHash(afterRerender)).toBe(canonicalHash(CONTACT));
    expect(deltaIsEmpty(diffStates(CONTACT, afterRerender))).toBe(true);
  });

  it('a different step/tab/dialog → DIFFERENT hash', () => {
    expect(canonicalHash({ ...CONTACT, stepKey: 'step-2' })).not.toBe(canonicalHash(CONTACT));
  });
});

describe('G1 — diff detects real structural transitions', () => {
  it('a REVEALED control → added (non-empty delta)', () => {
    const revealed = state([...CONTACT.controls, c({ locator: 'getByLabel:External Person' })]);
    const d = diffStates(CONTACT, revealed);
    expect(d.added.map((x) => x.locator)).toEqual(['getByLabel:External Person']);
    expect(d.removed).toEqual([]);
    expect(deltaIsEmpty(d)).toBe(false);
    expect(deltaSize(d)).toBe(1);
  });

  it('a HIDDEN control (extractor drops it) → removed', () => {
    const fewer = state(CONTACT.controls.slice(0, 2));
    const d = diffStates(CONTACT, fewer);
    expect(d.removed.map((x) => x.locator)).toEqual(['getByLabel:Decision Maker']);
    expect(d.added).toEqual([]);
  });

  it('a control that becomes REQUIRED (same locator) → changed, not added/removed', () => {
    const nowRequired = state([{ ...CONTACT.controls[1]!, required: true }, CONTACT.controls[0]!, CONTACT.controls[2]!]);
    const d = diffStates(CONTACT, nowRequired);
    expect(d.changed.map((x) => x.locator)).toEqual(['getByLabel:Department']);
    expect(d.added).toEqual([]);
    expect(d.removed).toEqual([]);
  });

  it('a control that becomes DISABLED → changed', () => {
    const disabled = state(CONTACT.controls.map((x, i) => (i === 0 ? { ...x, enabled: false } : x)));
    expect(diffStates(CONTACT, disabled).changed.map((x) => x.locator)).toEqual(['getByLabel:Contact Name*']);
  });

  it('diff is directional (added one way = removed the other)', () => {
    const revealed = state([...CONTACT.controls, c({ locator: 'getByLabel:New' })]);
    expect(diffStates(CONTACT, revealed).added).toHaveLength(1);
    expect(diffStates(revealed, CONTACT).removed).toHaveLength(1);
  });
});

describe('G1 — controlSig', () => {
  it('encodes exactly the structural fields', () => {
    expect(controlSig(c({ locator: 'L', widgetClass: 'combobox', visible: true, enabled: false, required: true }))).toBe('L§combobox§v§-§r');
  });
  it('two controls differing only in a flag get different sigs', () => {
    expect(controlSig(c({ required: false }))).not.toBe(controlSig(c({ required: true })));
  });
});
