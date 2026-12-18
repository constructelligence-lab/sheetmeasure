import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const D = require('../src/dxf.js');
const Q = require('../src/quantities.js');
const P = require('../src/project.js');

const dxf = (units, ...ents) => ['0', 'SECTION', '2', 'HEADER', '9', '$INSUNITS', '70', String(units), '0', 'ENDSEC', '0', 'SECTION', '2', 'ENTITIES', ...ents.flat(), '0', 'ENDSEC', '0', 'EOF'].join('\n');
const e = (type, ...pairs) => ['0', type, ...pairs.map(String)];
const room = e('LWPOLYLINE', 5, 'A1', 8, 'ROOMS', 90, 4, 70, 1, 10, 0, 20, 0, 10, 4000, 20, 0, 10, 4000, 20, 3000, 10, 0, 20, 3000);
const wall = e('LINE', 5, 'B2', 8, 'WALLS', 10, 0, 20, 0, 11, 6000, 21, 8000);
const door = e('INSERT', 5, 'C3', 8, 'A-DOOR', 2, 'DOOR900', 10, 100, 20, 0);

const project = (t) => P.cleanProject({ units: 'metric', conditions: t.conditions, items: t.items, scales: t.metresPerPoint ? { 1: { mPerPt: t.metresPerPoint } } : {} });
const net = (p, name) => Q.summarize(p).find((r) => r.cond.name === name).net;

test('a millimetre drawing gives true metres, areas and counts, each traced to its entity', () => {
  const p = project(D.toTakeoff(dxf(4, room, wall, door)));
  assert.ok(Math.abs(net(p, 'ROOMS areas') - 12) < 1e-9);
  assert.ok(Math.abs(net(p, 'WALLS runs') - 10) < 1e-9);
  assert.equal(net(p, 'DOOR900 (A-DOOR)'), 1);
  const rows = Q.detailRows(p);
  assert.ok(rows.some((r) => r.at(-1) === 'LWPOLYLINE #A1 on layer ROOMS'));
});

test('arcs and bulges are measured along the curve', () => {
  const arc = e('ARC', 8, 'ARCS', 10, 0, 20, 0, 40, 1000, 50, 0, 51, 180);
  const half = e('LWPOLYLINE', 8, 'BULGE', 90, 2, 70, 0, 10, 0, 20, 0, 42, 1, 10, 2000, 20, 0);
  const p = project(D.toTakeoff(dxf(4, arc, half)));
  for (const name of ['ARCS runs', 'BULGE runs']) assert.ok(Math.abs(net(p, name) - Math.PI) < 0.002, name);
});

test('unknown units set no scale and say so; paper space and unread types are not measured', () => {
  const t = D.toTakeoff(dxf(0, room, e('LINE', 8, 'P', 67, 1, 10, 0, 20, 0, 11, 9e9, 21, 0), e('HATCH', 8, 'S', 10, 0, 20, 0)));
  assert.equal(t.metresPerPoint, null);
  assert.equal(t.items.length, 1);
  assert.match(t.notes.join(' '), /calibrate/);
  assert.match(t.notes.join(' '), /1 HATCH/);
});

test('a binary or empty file is refused with a reason', () => {
  assert.throws(() => D.toTakeoff('AutoCAD Binary DXF\nxx'), /ASCII/);
  assert.throws(() => D.toTakeoff(dxf(4)), /No readable/);
});

test('mirrored arcs, outlines closed by hand, ellipses and block arrays come out right', () => {
  const mirrored = e('LWPOLYLINE', 8, 'M', 70, 0, 230, -1, 10, -5000, 20, 0, 10, -1000, 20, 0);
  const byHand = e('LWPOLYLINE', 8, 'H', 70, 0, 10, 0, 20, 0, 10, 2000, 20, 0, 10, 2000, 20, 2000, 10, 0, 20, 2000, 10, 0, 20, 0);
  const oval = e('ELLIPSE', 8, 'E', 10, 0, 20, 0, 11, 2000, 21, 0, 40, 0.5);
  const array = e('INSERT', 8, 'D', 2, 'DESK', 10, 0, 20, 0, 70, 3, 71, 2, 44, 1000, 45, 1000);
  const t = D.toTakeoff(dxf(4, mirrored, byHand, oval, array));
  const p = project(t);
  assert.ok(Math.abs(net(p, 'M runs') - 4) < 1e-9);
  assert.ok(Math.abs(net(p, 'H areas') - 4) < 1e-9);
  assert.ok(Math.abs(net(p, 'E areas') - 2 * Math.PI) < 0.002);
  assert.equal(net(p, 'DESK (D)'), 6);
  const xs = D.parse(dxf(4, mirrored)).entities[0].pts.map((q) => q[0]);
  assert.deepEqual(xs, [5000, 1000]);
});

test('hidden layers, Defpoints and exact duplicates are not counted, and the notes say so', () => {
  const tables = ['0', 'SECTION', '2', 'TABLES', '0', 'LAYER', '2', 'OFF', '70', '0', '62', '-7', '0', 'LAYER', '2', 'ICE', '70', '1', '62', '7', '0', 'ENDSEC'];
  const line = (layer) => e('LINE', 8, layer, 10, 0, 20, 0, 11, 1000, 21, 0);
  const t = D.toTakeoff(tables.join('\n') + '\n' + dxf(4, line('A'), line('A'), line('OFF'), line('ICE'), line('Defpoints')));
  assert.equal(t.items.length, 1);
  assert.match(t.notes.join(' '), /3 entities on hidden.*1 exact duplicates/);
});

test('grid and title layers are drawn but not measured, and splines are', () => {
  const line = (layer) => e('LINE', 8, layer, 10, 0, 20, 0, 11, 1000, 21, 0);
  // a degree-1 spline is its control polygon: 3 m then 4 m
  const spline = e('SPLINE', 8, 'CURB', 70, 8, 71, 1, 40, 0, 40, 0, 40, 1, 40, 2, 40, 2, 10, 0, 20, 0, 10, 3000, 20, 0, 10, 3000, 20, 4000);
  const t = D.toTakeoff(dxf(4, line('A-GRID'), line('A-ANTET'), line('A-TEXT'), spline, line('A-WALL')));
  const p = project(t);
  assert.deepEqual(p.conditions.map((c) => c.name).sort(), ['A-WALL runs', 'CURB runs']);
  assert.ok(Math.abs(net(p, 'CURB runs') - 7) < 1e-6);
  assert.match(t.notes.join(' '), /annotation layers: A-GRID, A-ANTET, A-TEXT/);
});
