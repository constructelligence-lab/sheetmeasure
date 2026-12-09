/* The package as a consumer sees it: both module systems, the README's examples with the numbers it states, and the
 * promise that lib/ is exactly the code the app runs. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import core, { scale, geometry, quantities, project } from '../index.mjs';

const require = createRequire(import.meta.url);
const here = dirname(fileURLToPath(import.meta.url));
const near = (a, b, tol = 1e-9) => assert.ok(Math.abs(a - b) <= tol, `${a} vs ${b}`);

test('ESM and CommonJS give the same modules', () => {
  const cjs = require('../index.js');
  assert.equal(core.scale, cjs.scale);
  assert.equal(scale, cjs.scale);
  assert.deepEqual(Object.keys(core).sort(), ['geometry', 'project', 'quantities', 'scale']);
});

test('lib/ is exactly what the app runs (src/ is the source of truth)', () => {
  for (const f of ['geometry.js', 'scale.js', 'quantities.js', 'project.js']) {
    const lib = readFileSync(join(here, '..', 'lib', f), 'utf8');
    const src = readFileSync(join(here, '..', '..', '..', 'src', f), 'utf8');
    assert.equal(lib, src, `${f} has drifted: run node scripts/sync-core.js`);
  }
});

test('README: dimensions and scales', () => {
  near(scale.parseLength(`12'-6"`) / scale.M_PER_FT, 12.5, 1e-9);
  near(scale.parseLength('3.2m'), 3.2);
  near(scale.parseLength('450mm'), 0.45);
  near(scale.parseLength('150', 'in'), 3.81);
  const r = scale.parseScaleText(`FLOOR PLAN SCALE: 1/8" = 1'-0"   DETAIL 1" = 20'-0"`);
  assert.equal(r.scales.length, 2);
  assert.equal(r.scales[0].label, `1/8" = 1'-0"`);
  near(r.scales[0].mPerPt, 0.03386666666666667, 1e-12);
  near(scale.fromCalibration(720, 80 * scale.M_PER_FT), 80 * scale.M_PER_FT / 720);
  assert.equal(scale.parseScaleText('Meeting at 1:30 PM').scales.length, 0);
  assert.equal(scale.parseScaleText('NOT TO SCALE').notToScale, true);
});

test('README: measuring', () => {
  assert.equal(geometry.polylineLength([[0, 0], [3, 4], [3, 10]]), 11);
  assert.equal(geometry.polygonArea([[0, 0], [10, 0], [10, 5], [0, 5]]), 50);
  assert.equal(geometry.polygonArea([[0, 0], [10, 0], [10, 5], [5, 5], [5, 10], [0, 10]]), 75);
});

test('README: quantities with their working', () => {
  const p = project.emptyProject('imperial');
  p.conditions = [{ id: 'w', name: 'Partitions', type: 'length', color: '#ff9f0a', height: 9, depth: null, waste: 5, cost: 3 }];
  p.scales = { 1: { mPerPt: scale.fromFeetPerInch(8), label: `1/8" = 1'-0"` } };
  p.items = [{ id: 'a', cond: 'w', page: 1, pts: [[0, 0], [900, 0]] }];
  const [row] = quantities.summarize(p);
  near(row.net, 100);
  assert.equal(row.unit, 'LF');
  near(row.derived.qty, 900); assert.equal(row.derived.unit, 'SF'); assert.match(row.derived.note, /100 LF × 9 ft high/);
  near(row.billable.qty, 945);
  near(row.cost, 2835);
  assert.equal(quantities.formatQty(1234.5, 'SF'), '1,235 SF');
  assert.ok(quantities.summaryCsv(p).startsWith('Condition,Type'));
  assert.equal(quantities.audit(p).filter((f) => f.level === 'warn').length, 0);
  assert.match(quantities.aiSummary(p), /Partitions \(length\) \| 100 LF/);
});

test('README: a missing scale is flagged, not guessed; deductions never go negative; metric', () => {
  const p = project.emptyProject('imperial');
  p.conditions = [{ id: 'f', name: 'Floor', type: 'area', color: '#30d158', height: null, depth: null, waste: 0, cost: 0 }];
  p.items = [{ id: 'a', cond: 'f', page: 2, pts: [[0, 0], [90, 0], [90, 90], [0, 90]] }];
  assert.equal(quantities.summarize(p)[0].unscaled, 1);
  p.scales = { 2: { mPerPt: scale.fromFeetPerInch(8) } };
  p.items.push({ id: 'd', cond: 'f', page: 2, pts: [[0, 0], [900, 0], [900, 900], [0, 900]], deduct: true });
  assert.equal(quantities.summarize(p)[0].net, 0);
  const m = project.emptyProject('metric');
  assert.equal(m.units, 'metric');
});

test('README: cleanProject throws on junk and drops malformed items', () => {
  assert.throws(() => project.cleanProject({ nope: 1 }), /not an Open Takeoff project/);
  const ok = project.cleanProject({ units: 'imperial', conditions: [{ id: 'c', type: 'count', name: 'D' }], items: [{ cond: 'c', pts: [[1, 2]] }, { cond: 'zzz', pts: [[1, 2]] }, { cond: 'c', pts: [['x', 2]] }] });
  assert.equal(ok.items.length, 1);
});
