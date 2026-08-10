// Bundles the extension's TypeScript into plain JavaScript Chrome can load.
// Each entry becomes one self-contained file in dist/. Run: npm run build

import * as esbuild from 'esbuild';
import { rmSync } from 'node:fs';

rmSync('dist', { recursive: true, force: true });

const common = {
  bundle: true,
  format: 'iife',
  target: 'chrome110',
  logLevel: 'info',
  legalComments: 'none',
};

await Promise.all([
  // Entry points live under src/; dist/ output names are unchanged, so the manifest
  // and popup.html need no edits when the source tree is reorganized.
  // content.js bundles the monitor for the extension's own use.
  esbuild.build({ ...common, entryPoints: ['src/content.ts'], outfile: 'dist/content.js' }),
  esbuild.build({ ...common, entryPoints: ['src/background.ts'], outfile: 'dist/background.js' }),
  esbuild.build({ ...common, entryPoints: ['src/ui/popup.ts'], outfile: 'dist/popup.js' }),
  esbuild.build({ ...common, entryPoints: ['src/ui/review.ts'], outfile: 'dist/review.js' }),
  esbuild.build({ ...common, entryPoints: ['src/ui/learn.ts'], outfile: 'dist/learn.js' }),
  // monitor.js is the standalone build the CDP runner injects for dry-run.
  esbuild.build({ ...common, entryPoints: ['src/runtime/monitor.global.ts'], outfile: 'dist/monitor.js' }),
]);

console.log('built extension → dist/');
