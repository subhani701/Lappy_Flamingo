// Proves the schema and our hand-written recipe agree. Run: npm run verify

import { readFileSync } from 'node:fs';
import { recipeSchema } from '../recipe/recipe.js';

const path = new URL('../portals/calogi/recipes/booking.json', import.meta.url);
const raw: unknown = JSON.parse(readFileSync(path, 'utf8'));

const result = recipeSchema.safeParse(raw);

if (result.success) {
  console.log(`✓ portals/calogi/recipes/booking.json is a valid recipe (v${result.data.version}, ${result.data.steps.length} steps)`);
} else {
  console.error('✗ portals/calogi/recipes/booking.json failed validation:');
  for (const issue of result.error.issues) {
    console.error(`  - ${issue.path.join('.') || '<root>'}: ${issue.message}`);
  }
  process.exit(1);
}
