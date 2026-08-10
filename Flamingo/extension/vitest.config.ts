import { defineConfig } from 'vitest/config';

// The monitor is pure DOM code with no chrome.* calls, so a lightweight DOM
// emulation (no browser, no native deps) is enough to unit-test it directly —
// no need to launch a real browser for locator/widget/safety logic.
export default defineConfig({
  test: {
    environment: 'happy-dom',
  },
});
