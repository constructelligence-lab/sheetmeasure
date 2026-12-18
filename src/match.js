/* Find the other copies of a symbol on a rendered page: the boxed one is compared everywhere, turned and mirrored. No DOM. */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.TakeoffMatch = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  function darkMask(rgba, width, height, dark = 170) {
    const m = new Uint8Array(width * height);
    for (let i = 0; i < m.length; i++) m[i] = rgba[4 * i + 3] >= 128 && 0.299 * rgba[4 * i] + 0.587 * rgba[4 * i + 1] + 0.114 * rgba[4 * i + 2] < dark ? 1 : 0;
    return m;
  }

  /** Each dark cell spread to its neighbours, so a line one pixel off still counts. */
  function thicken(m, width, height) {
    const out = new Uint8Array(m.length);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        if (!m[y * width + x]) continue;
        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            const px = x + dx, py = y + dy;
            if (px >= 0 && py >= 0 && px < width && py < height) out[py * width + px] = 1;
          }
        }
      }
    }
    return out;
  }

  /** The dark pixels of the box in its eight orientations: { w, h, pts: [[x, y]] }. */
  function variants(mask, width, box) {
    const pts = [];
    for (let y = 0; y < box.h; y++) for (let x = 0; x < box.w; x++) if (mask[(box.y + y) * width + box.x + x]) pts.push([x, y]);
    const out = [], seen = new Set();
    for (let k = 0; k < 8; k++) {
      let w = box.w, h = box.h;
      let v = k >= 4 ? pts.map(([x, y]) => [w - 1 - x, y]) : pts;
      for (let turn = 0; turn < k % 4; turn++) { const tall = h; v = v.map(([x, y]) => [tall - 1 - y, x]); [w, h] = [h, w]; }
      const key = w + 'x' + h + ':' + v.map(([x, y]) => y * w + x).sort((a, b) => a - b).join(',');
      if (!seen.has(key)) { seen.add(key); out.push({ w, h, pts: v }); }
    }
    return out;
  }

  /**
   * box: {x, y, w, h} in pixels around one symbol. Returns { matches: [{x, y, score}] (centres, best first, the boxed one
   * included) } or { error: 'empty' | 'small' | 'big' }.
   */
  function findSymbol(rgba, width, height, box, minScore = 0.82) {
    box = { x: Math.max(0, Math.round(box.x)), y: Math.max(0, Math.round(box.y)), w: Math.round(box.w), h: Math.round(box.h) };
    box.w = Math.min(box.w, width - box.x); box.h = Math.min(box.h, height - box.y);
    if (box.w < 6 || box.h < 6) return { error: 'small' };
    if (box.w * box.h > 90000) return { error: 'big' };
    const ink = darkMask(rgba, width, height), thick = thicken(ink, width, height);
    const shapes = variants(ink, width, box);
    if (!shapes.length || shapes[0].pts.length < 12) return { error: 'empty' };
    // running total of dark pixels, to count the ink inside any window at once
    const sum = new Int32Array((width + 1) * (height + 1));
    for (let y = 0; y < height; y++) for (let x = 0, row = 0; x < width; x++) { row += ink[y * width + x]; sum[(y + 1) * (width + 1) + x + 1] = sum[y * (width + 1) + x + 1] + row; }
    const inkIn = (x, y, w, h) => sum[(y + h) * (width + 1) + x + w] - sum[y * (width + 1) + x + w] - sum[(y + h) * (width + 1) + x] + sum[y * (width + 1) + x];
    const found = [];
    for (const s of shapes) {
      const n = s.pts.length, allowed = Math.floor(n * (1 - minScore));
      // check points spread over the symbol first, so a wrong place is dropped after a few
      const step = 37, order = [];
      for (let k = 0; k < step; k++) for (let i = k; i < n; i += step) order.push(s.pts[i]);
      const near = new Uint8Array(s.w * s.h);
      for (const [x, y] of s.pts) for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) if (x + dx >= 0 && y + dy >= 0 && x + dx < s.w && y + dy < s.h) near[(y + dy) * s.w + x + dx] = 1;
      for (let y = 0; y + s.h <= height; y++) {
        for (let x = 0; x + s.w <= width; x++) {
          const have = inkIn(x, y, s.w, s.h);
          if (have < n * minScore * 0.8 || have > n * 1.8) continue;
          let miss = 0;
          for (let i = 0; i < n && miss <= allowed; i++) if (!thick[(y + order[i][1]) * width + x + order[i][0]]) miss++;
          if (miss > allowed) continue;
          // and the other way round: most of the ink here has to belong to the symbol
          let own = 0;
          for (let j = 0; j < s.h; j++) for (let i = 0; i < s.w; i++) if (near[j * s.w + i] && ink[(y + j) * width + x + i]) own++;
          const score = Math.min(1 - miss / n, own / have);
          if (score >= minScore - 0.07) found.push({ x: x + s.w / 2, y: y + s.h / 2, score });
        }
      }
    }
    // the same symbol matches at several nearby offsets and orientations: keep the best of each
    found.sort((a, b) => b.score - a.score);
    const apart = 0.7 * Math.min(box.w, box.h), matches = [];
    for (const f of found) if (!matches.some((m) => Math.hypot(m.x - f.x, m.y - f.y) < apart)) matches.push(f);
    return { matches };
  }

  return { findSymbol, variants, darkMask };
});
