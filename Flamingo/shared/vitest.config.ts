import { defineConfig } from 'vitest/config';

// The package default stays 'node' (unchanged from before this file existed) —
// most of shared/ is pure logic with no DOM. capture/extract-in-page.test.ts
// opts into DOM emulation per-file via a `// @vitest-environment happy-dom`
// comment instead of a global override: a global happy-dom environment was
// tried here and collided with Vite's static `new URL(..., import.meta.url)`
// asset rewriting that runtime/success-check.test.ts relies on for reading a
// fixture file — the rewritten reference only resolves through a real
// browser-like fetch, which broke plain Node readFileSync there.
export default defineConfig({
  // Some pure-logic tests (e.g. runtime/success-check.test.ts) read fixture
  // HTML from ../portals/ via `new URL(..., import.meta.url)`. Once this
  // config file pins `root` to shared/, Vite denies serving anything outside
  // it by default — widen the allow-list back to the repo root.
  server: {
    fs: {
      allow: ['..'],
    },
  },
});
