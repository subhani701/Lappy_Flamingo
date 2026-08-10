import type { DomRect0, OptionContract } from '../../types.js';
import { rectOfEl } from '../../dom/element-rect.js';
import { findVisibleOption } from './option-containers.js';

// The viewport rect of a visible dropdown option matching `value` — used by the
// trusted (CDP) transport, which clicks at coordinates rather than on an
// element handle.
export function optionRect(value: string, contract?: OptionContract): DomRect0 | null {
  const el = findVisibleOption(value, contract);
  return el ? rectOfEl(el) : null;
}
