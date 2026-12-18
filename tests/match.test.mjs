import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const M = require('../src/match.js');

// an L with a dot: no turn or mirror of it looks like another
const symbol = [...Array.from({ length: 20 }, (_, i) => [0, i]), ...Array.from({ length: 12 }, (_, i) => [i, 19]), [8, 4], [9, 4], [8, 5], [9, 5]];
const turned = ([x, y], k) => { let p = k >= 4 ? [19 - x, y] : [x, y]; for (let i = 0; i < k % 4; i++) p = [19 - p[1], p[0]]; return p; };
const sheet = (placed) => {
  const d = new Uint8ClampedArray(300 * 200 * 4).fill(255);
  for (const [ox, oy, k] of placed) for (const q of symbol) { const [x, y] = turned(q, k); d.set([0, 0, 0], 4 * ((oy + y) * 300 + ox + x)); }
  return d;
};

test('turned and mirrored copies of a symbol are found once each, and other shapes are not', () => {
  const d = sheet([[20, 20, 0], [100, 30, 1], [200, 40, 2], [60, 120, 5], [150, 130, 7]]);
  for (let x = 230; x < 250; x++) for (const y of [150, 169]) d.set([0, 0, 0], 4 * (y * 300 + x));
  const r = M.findSymbol(d, 300, 200, { x: 19, y: 19, w: 14, h: 22 });
  assert.equal(r.matches.length, 5);
});

test('a box with nothing in it, or the whole sheet, is refused', () => {
  const d = sheet([[20, 20, 0]]);
  assert.equal(M.findSymbol(d, 300, 200, { x: 100, y: 100, w: 30, h: 30 }).error, 'empty');
  assert.equal(M.findSymbol(d, 300, 200, { x: 0, y: 0, w: 2, h: 2 }).error, 'small');
});
