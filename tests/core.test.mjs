import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const G = require('../src/geometry.js');
const S = require('../src/scale.js');
const Q = require('../src/quantities.js');

const near = (a, b, tol = 1e-6) => assert.ok(Math.abs(a - b) <= tol, `${a} is not within ${tol} of ${b}`);

// ── geometry ────────────────────────────────────────────────────────────────────────────────────────────────────────
test('polyline length and polygon area', () => {
  near(G.polylineLength([[0, 0], [3, 4], [3, 10]]), 11);
  near(G.polylineLength([[0, 0], [4, 0], [4, 3]], true), 12);
  near(G.polygonArea([[0, 0], [10, 0], [10, 5], [0, 5]]), 50);
  near(G.polygonArea([[0, 0], [10, 0], [0, 10]]), 50);
  near(G.polygonArea([[0, 5], [10, 5], [10, 0], [0, 0]]), 50, 1e-9); // winding does not matter
  // L-shape: 10x10 with a 5x5 notch
  near(G.polygonArea([[0, 0], [10, 0], [10, 5], [5, 5], [5, 10], [0, 10]]), 75);
});

test('centroid, midpoint, hit-testing helpers', () => {
  const c = G.centroid([[0, 0], [10, 0], [10, 10], [0, 10]]);
  near(c[0], 5); near(c[1], 5);
  const m = G.midpointAlong([[0, 0], [10, 0], [10, 10]]);
  near(m[0], 10); near(m[1], 0);
  near(G.pointToSegment([5, 3], [0, 0], [10, 0]), 3);
  near(G.pointToSegment([-4, 3], [0, 0], [10, 0]), 5);
  assert.ok(G.pointInPolygon([5, 5], [[0, 0], [10, 0], [10, 10], [0, 10]]));
  assert.ok(!G.pointInPolygon([15, 5], [[0, 0], [10, 0], [10, 10], [0, 10]]));
  near(G.distanceToPath([5, 4], [[0, 0], [10, 0], [10, 10]]), 4);
});

test('snapping and ortho constraint', () => {
  const s = G.snapPoint([10.5, 10.5], [[0, 0], [10, 10]], 2);
  assert.ok(s.snapped); assert.deepEqual(s.pt, [10, 10]);
  assert.ok(!G.snapPoint([50, 50], [[0, 0], [10, 10]], 2).snapped);
  const o = G.constrain([10, 1.2], [0, 0], 45);
  near(o[1], 0, 1e-9); near(o[0], Math.hypot(10, 1.2), 1e-9);
  const d = G.constrain([10, 9], [0, 0], 45);
  near(d[0], d[1], 1e-9);
  assert.deepEqual(G.rectFromCorners([1, 2], [4, 6]), [[1, 2], [4, 2], [4, 6], [1, 6]]);
});

// ── scale ───────────────────────────────────────────────────────────────────────────────────────────────────────────
test('architectural and engineering scales to metres per point', () => {
  // 1/8" = 1'-0": one paper inch is 8 ft, one point is 8/72 ft
  near(S.fromFeetPerInch(8) / S.M_PER_FT, 8 / 72, 1e-12);
  near(S.fromRatio(100), (100 * 0.0254) / 72, 1e-12);
  const arch = S.PRESETS[0].items.find((i) => i.label === '1/8" = 1\'-0"');
  near(arch.mPerPt / S.M_PER_FT, 8 / 72, 1e-12);
});

test('parseLength reads the ways people type a dimension', () => {
  const ft = (s, u) => S.parseLength(s, u) / S.M_PER_FT;
  near(ft(`12'-6"`), 12.5);
  near(ft(`12' 6"`), 12.5);
  near(ft(`12'`), 12);
  near(ft('12.5'), 12.5);
  near(ft('12ft 6in'), 12.5);
  near(ft(`150"`), 12.5);
  near(ft(`1-1/2"`), 0.125);
  near(ft(`6 1/2"`), 6.5 / 12);
  near(S.parseLength('3.2m'), 3.2);
  near(S.parseLength('450mm'), 0.45);
  near(S.parseLength('25 cm'), 0.25);
  near(S.parseLength('1,200'), 1200 * S.M_PER_FT);
  near(S.parseLength('5', 'm'), 5);
  assert.ok(Number.isNaN(S.parseLength('')));
  assert.ok(Number.isNaN(S.parseLength('twelve')));
  assert.ok(Number.isNaN(S.parseLength(`12'-x"`)));
});

test('parseScaleText finds the scales a sheet states', () => {
  const r = S.parseScaleText(`FLOOR PLAN  SCALE: 1/8" = 1'-0"   DETAIL 3  1/2" = 1'-0"   SITE PLAN 1" = 20'-0"   FLOOR PLAN 1/8" = 1'-0"`);
  assert.equal(r.scales[0].label, '1/8" = 1\'-0"');
  assert.equal(r.scales[0].count, 2);
  const labels = r.scales.map((s) => s.label);
  assert.ok(labels.includes('1/2" = 1\'-0"'));
  assert.ok(labels.includes('1" = 20\'-0"') || labels.includes('1" = 20\''));
  near(r.scales[0].mPerPt / S.M_PER_FT, 8 / 72, 1e-12);
  assert.equal(r.notToScale, false);

  assert.equal(S.parseScaleText('1-1/2" = 1\'-0"').scales[0].label, '1-1/2" = 1\'-0"');
  near(S.parseScaleText('1-1/2" = 1\'-0"').scales[0].mPerPt / S.M_PER_FT, (1 / 1.5) / 72);
  near(S.parseScaleText(`1/4"=1'`).scales[0].mPerPt / S.M_PER_FT, 4 / 72, 1e-12);
  near(S.parseScaleText('Scale 1:100').scales[0].mPerPt, (100 * 0.0254) / 72, 1e-12);
  // a time of day is not a scale; neither is a ratio that is not a drawing scale
  assert.equal(S.parseScaleText('Meeting at 1:30 PM').scales.length, 0);
  assert.equal(S.parseScaleText('scale 1:37').scales.length, 0);
  assert.equal(S.parseScaleText('ALL DETAILS NOT TO SCALE').notToScale, true);
  assert.equal(S.parseScaleText('').scales.length, 0);
});

test('calibration from a picked distance', () => {
  near(S.fromCalibration(720, 80 * S.M_PER_FT), (80 * S.M_PER_FT) / 720);
  assert.ok(Number.isNaN(S.fromCalibration(0, 5)));
});

// ── quantities ──────────────────────────────────────────────────────────────────────────────────────────────────────
const eighth = S.fromFeetPerInch(8); // 1 ft = 9 pt on the sheet
const project = () => ({
  units: 'imperial',
  conditions: [
    { id: 'wall', name: 'Partitions', type: 'length', color: '#f00', height: 9, depth: null, waste: 5, cost: 3 },
    { id: 'floor', name: 'Flooring', type: 'area', color: '#0f0', height: null, depth: null, waste: 10, cost: 4 },
    { id: 'slab', name: 'Slab', type: 'area', color: '#00f', height: null, depth: 4, waste: 0, cost: 150 },
    { id: 'door', name: 'Doors', type: 'count', color: '#ff0', waste: 0, cost: 500 },
  ],
  scales: { 1: { mPerPt: eighth, label: '1/8" = 1\'-0"' } },
  items: [
    { id: 'a', cond: 'wall', page: 1, pts: [[0, 0], [900, 0]] }, // 100 ft
    { id: 'b', cond: 'wall', page: 1, pts: [[0, 0], [0, 450]] }, // 50 ft
    { id: 'c', cond: 'floor', page: 1, pts: [[0, 0], [900, 0], [900, 450], [0, 450]] }, // 100 x 50 = 5,000 SF
    { id: 'd', cond: 'floor', page: 1, pts: [[0, 0], [90, 0], [90, 90], [0, 90]], deduct: true }, // 10 x 10 = 100 SF out
    { id: 'e', cond: 'slab', page: 1, pts: [[0, 0], [270, 0], [270, 270], [0, 270]] }, // 30 x 30 = 900 SF
    { id: 'f', cond: 'door', page: 1, pts: [[5, 5]] },
    { id: 'g', cond: 'door', page: 1, pts: [[50, 5]] },
  ],
});

test('quantities from a scaled page', () => {
  const rows = Object.fromEntries(Q.summarize(project()).map((r) => [r.cond.id, r]));
  near(rows.wall.net, 150, 1e-6);
  assert.equal(rows.wall.unit, 'LF');
  near(rows.wall.derived.qty, 1350, 1e-6); // 150 LF x 9 ft
  near(rows.wall.billable.qty, 1350 * 1.05, 1e-6); // + 5% waste
  near(rows.wall.cost, 1350 * 1.05 * 3, 1e-6);
  near(rows.floor.gross, 5000, 1e-6);
  near(rows.floor.deduct, 100, 1e-6);
  near(rows.floor.net, 4900, 1e-6);
  near(rows.floor.billable.qty, 4900 * 1.1, 1e-6);
  near(rows.slab.derived.qty, (900 * (4 / 12)) / 27, 1e-9); // 11.11 CY
  assert.equal(rows.slab.derived.unit, 'CY');
  near(rows.slab.cost, (900 * (4 / 12)) / 27 * 150, 1e-6);
  assert.equal(rows.door.net, 2);
  assert.equal(rows.door.unit, 'EA');
  near(Q.totalCost(Object.values(rows)), rows.wall.cost + rows.floor.cost + rows.slab.cost + rows.door.cost, 1e-6);
});

test('a page filter limits the rows, and an unscaled page is flagged, not guessed', () => {
  const p = project();
  p.items.push({ id: 'z', cond: 'wall', page: 2, pts: [[0, 0], [900, 0]] });
  const all = Q.summarize(p).find((r) => r.cond.id === 'wall');
  near(all.net, 150, 1e-6);
  assert.equal(all.unscaled, 1);
  const pg2 = Q.summarize(p, 2).find((r) => r.cond.id === 'wall');
  assert.equal(pg2.net, 0);
  assert.equal(pg2.unscaled, 1);
});

test('deductions never take a condition below zero', () => {
  const p = project();
  p.items = [{ id: 'd', cond: 'floor', page: 1, pts: [[0, 0], [90, 0], [90, 90], [0, 90]], deduct: true }];
  assert.equal(Q.summarize(p).find((r) => r.cond.id === 'floor').net, 0);
});

test('metric projects', () => {
  const p = project();
  p.units = 'metric';
  p.scales = { 1: { mPerPt: S.fromRatio(100), label: '1:100' } };
  p.conditions[2].depth = 100; // 100 mm
  p.items = [
    { id: 'a', cond: 'wall', page: 1, pts: [[0, 0], [720, 0]] }, // 720 pt = 10 in paper = 25.4 m at 1:100
    { id: 'e', cond: 'slab', page: 1, pts: [[0, 0], [720, 0], [720, 720], [0, 720]] }, // 25.4 m square
  ];
  p.conditions[0].height = 3;
  const rows = Object.fromEntries(Q.summarize(p).map((r) => [r.cond.id, r]));
  near(rows.wall.net, 25.4, 1e-9);
  assert.equal(rows.wall.unit, 'm');
  near(rows.wall.derived.qty, 76.2, 1e-9);
  assert.equal(rows.wall.derived.unit, 'm²');
  near(rows.slab.net, 25.4 * 25.4, 1e-9);
  near(rows.slab.derived.qty, 25.4 * 25.4 * 0.1, 1e-9);
  assert.equal(rows.slab.derived.unit, 'm³');
});

test('CSV escapes, and the detail export traces each item', () => {
  assert.equal(Q.csvField('a,b'), '"a,b"');
  assert.equal(Q.csvField('say "hi"'), '"say ""hi"""');
  assert.equal(Q.csvField('plain'), 'plain');
  const p = project();
  p.conditions[0].name = 'Partitions, interior';
  const sum = Q.summaryCsv(p).split('\r\n');
  assert.ok(sum[0].startsWith('Condition,Type'));
  assert.ok(sum[1].startsWith('"Partitions, interior",length,2,150,0,150,LF,9,,1350,SF,5,1417.5,SF,3,4252.5'));
  const det = Q.detailCsv(p).trim().split('\r\n');
  assert.equal(det.length, 1 + p.items.length);
  assert.ok(det[4].includes('yes')); // the deduction
  assert.equal(Q.formatQty(1234.5, 'SF'), '1,235 SF');
  assert.equal(Q.formatQty(42.456, 'LF'), '42.46 LF');
  assert.equal(Q.formatQty(null, 'LF'), 'no scale');
});

// ── slope, point editing, Excel ─────────────────────────────────────────────────────────────────────────────────────
test('a pitched area is multiplied up from plan to surface, and shows its working', () => {
  near(Q.degFromPitch(6), 26.5650511771, 1e-6);
  near(Q.pitchFromDeg(Q.degFromPitch(6)), 6, 1e-9);
  near(Q.slopeFactor(Q.degFromPitch(6)), Math.sqrt(1.25), 1e-9);
  assert.equal(Q.slopeFactor(0), 1); assert.equal(Q.slopeFactor(90), 1);
  const p = project();
  p.conditions[1].slope = Q.degFromPitch(6); p.conditions[1].waste = 0; p.conditions[1].cost = 0;
  const r = Q.summarize(p).find((x) => x.cond.id === 'floor');
  near(r.net, 4900 * Math.sqrt(1.25), 1e-6);
  near(r.slope.planNet, 4900, 1e-6);
  assert.match(r.slope.note, /4900 SF plan × 1\.118 \(6 in 12\)/);
  assert.equal(Q.summarize(p).find((x) => x.cond.id === 'wall').slope, null);
  assert.match(Q.aiSummary(p), /1\.118 \(6 in 12\)/);
  const P = require('../src/project.js');
  assert.equal(P.cleanCondition({ type: 'area', slope: 30 }).slope, 30);
  assert.equal(P.cleanCondition({ type: 'length', slope: 30 }).slope, 0);
  assert.equal(P.cleanCondition({ type: 'area', slope: 99 }).slope, 0);
});

test('nearestEdge says where a new point goes', () => {
  const sq = [[0, 0], [10, 0], [10, 10], [0, 10]];
  assert.equal(G.nearestEdge([5, -1], sq, true).index, 1);
  assert.equal(G.nearestEdge([-1, 5], sq, true).index, 4); // the closing edge
  assert.equal(G.nearestEdge([11, 5], sq, false).index, 2);
  near(G.nearestEdge([5, -2], sq, true).dist, 2);
});

test('the Excel workbook is a zip with both sheets, numbers as numbers and no formulas', () => {
  const X = require('../src/xlsx.js');
  assert.equal(X.crc32(new TextEncoder().encode('123456789')), 0xcbf43926);
  const p = project();
  p.conditions[0].name = '=HYPERLINK("x") <b> & co';
  const bytes = X.workbook([{ name: 'Summary', rows: Q.summaryRows(p) }, { name: 'Measurements', rows: Q.detailRows(p) }]);
  const text = Buffer.from(bytes).toString('utf8');
  assert.equal(text.slice(0, 2), 'PK');
  assert.ok(text.includes('xl/worksheets/sheet2.xml'));
  assert.ok(text.includes('<v>150</v>'));
  assert.ok(!text.includes('<f>'));
  assert.ok(text.includes('=HYPERLINK(&quot;x&quot;) &lt;b&gt; &amp; co'));
});
