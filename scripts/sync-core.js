/* Copies the four pure modules from src/ into packages/takeoff-core/lib/, so the npm package ships exactly what the app runs.
 *   node scripts/sync-core.js          write the copies
 *   node scripts/sync-core.js --check  exit 1 if they differ (the tests and CI use this)
 * src/ is the source of truth; never edit lib/ by hand. */
const fs = require('fs');
const path = require('path');
const FILES = ['geometry.js', 'scale.js', 'quantities.js', 'project.js'];
const from = path.join(__dirname, '..', 'src');
const to = path.join(__dirname, '..', 'packages', 'takeoff-core', 'lib');
const check = process.argv.includes('--check');
let bad = 0;
for (const f of FILES) {
  const src = fs.readFileSync(path.join(from, f), 'utf8');
  const dst = path.join(to, f);
  if (check) { if (!fs.existsSync(dst) || fs.readFileSync(dst, 'utf8') !== src) { console.error('out of date: lib/' + f); bad++; } }
  else { fs.mkdirSync(to, { recursive: true }); fs.writeFileSync(dst, src); }
}
if (check) { if (bad) process.exit(1); console.log('takeoff-core lib matches src'); } else console.log('synced', FILES.join(', '));
