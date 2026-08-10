import { defineConfig } from 'vitest/config';

// The runtime touches a real DOM (document, Element, KeyboardEvent, …) almost
// everywhere, so jsdom is the package default rather than an opt-in per file.
export default defineConfig({
  test: {
    environment: 'jsdom',
    setupFiles: ['./vitest.setup.ts'],
  },
});
