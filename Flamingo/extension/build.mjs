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
  // content.js bundles the monitor for the extension's own use. Outfiles stay dist/*.js
  // (unchanged) so the manifest + the runner's injection path are unaffected — only the
  // TypeScript entry locations moved (content/ · runtime/ · popup/).
  esbuild.build({ ...common, entryPoints: ['content/content.ts'], outfile: 'dist/content.js' }),
  esbuild.build({ ...common, entryPoints: ['background.ts'], outfile: 'dist/background.js' }),
  esbuild.build({ ...common, entryPoints: ['popup/popup.ts'], outfile: 'dist/popup.js' }),
  // monitor.js is the standalone build the CDP runner injects for dry-run.
  esbuild.build({ ...common, entryPoints: ['runtime/monitor.global.ts'], outfile: 'dist/monitor.js' }),
]);

console.log('built extension → dist/');
