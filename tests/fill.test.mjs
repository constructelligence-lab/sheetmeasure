import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const F = require('../src/fill.js');
const G = require('../src/geometry.js');

/** A white image with black pixels wherever wall(x, y) is true. */
const image = (w, h, wall) => {
  const d = new Uint8ClampedArray(w * h * 4).fill(255);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (wall(x, y)) d.set([0, 0, 0], 4 * (y * w + x));
  return d;
};
const box = (x, y, x0, y0, x1, y1) => x >= x0 && x <= x1 && y >= y0 && y <= y1 && (x === x0 || x === x1 || y === y0 || y === y1);

test('a room is outlined to the inside face of its walls, and a column inside does not cut it up', () => {
  const d = image(200, 150, (x, y) => box(x, y, 10, 10, 111, 91) || box(x, y, 40, 40, 50, 50));
  const r = F.traceRegion(d, 200, 150, 20, 20);
  assert.equal(G.polygonArea(r.points), 100 * 80);
  assert.equal(r.points.length, 4);
});

test('an L-shaped room keeps its corner', () => {
  const inL = (x, y) => (x > 10 && x < 111 && y > 10 && y < 51) || (x > 10 && x < 51 && y > 10 && y < 111);
  const r = F.traceRegion(image(200, 150, (x, y) => !inL(x, y)), 200, 150, 20, 20);
  assert.equal(G.polygonArea(r.points), 100 * 40 + 40 * 60);
});

test('a click on a line, or in a space open to the sheet edge, is refused', () => {
  const d = image(100, 100, (x, y) => box(x, y, 10, 10, 60, 60) && !(y === 10 && x > 30 && x < 40));
  assert.equal(F.traceRegion(d, 100, 100, 10, 30).error, 'line');
  assert.equal(F.traceRegion(d, 100, 100, 30, 30).error, 'open');
});

test('a dashed wall holds when gaps are closed, and the outline stays on the wall faces', () => {
  const d = image(200, 150, (x, y) => (box(x, y, 10, 10, 111, 91) && !(x === 111 && y % 10 > 5)) || box(x, y, 111, 10, 180, 91) && x !== 111);
  assert.ok(G.polygonArea(F.traceRegion(d, 200, 150, 50, 50).points) > 12000, 'without closing it spills next door');
  const r = F.traceRegion(d, 200, 150, 50, 50, 200, 3);
  assert.ok(Math.abs(G.polygonArea(r.points) - 8000) < 100, String(G.polygonArea(r.points)));
});
