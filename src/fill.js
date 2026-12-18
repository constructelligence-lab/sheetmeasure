/* One-click area: the outline of the light region around a point of a rendered page. No DOM, no dependencies. */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.TakeoffFill = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  /** Douglas-Peucker on an open path. */
  function simplify(pts, tol) {
    const keep = new Uint8Array(pts.length); keep[0] = keep[pts.length - 1] = 1;
    const stack = [[0, pts.length - 1]];
    while (stack.length) {
      const [a, b] = stack.pop();
      const [ax, ay] = pts[a], dx = pts[b][0] - ax, dy = pts[b][1] - ay, len = Math.hypot(dx, dy);
      let far = -1, max = tol;
      for (let i = a + 1; i < b; i++) {
        const d = len ? Math.abs(dy * (pts[i][0] - ax) - dx * (pts[i][1] - ay)) / len : Math.hypot(pts[i][0] - ax, pts[i][1] - ay);
        if (d > max) { max = d; far = i; }
      }
      if (far > 0) { keep[far] = 1; stack.push([a, far], [far, b]); }
    }
    return pts.filter((_, i) => keep[i]);
  }

  /** Every true cell of a mask spread r cells in each direction (a square), in two one-dimensional passes. */
  function spread(mask, width, height, r) {
    const pass = (src, n, lines, step, stride) => {
      const out = new Uint8Array(src.length);
      for (let l = 0; l < lines; l++) {
        for (const dir of [1, -1]) {
          let left = 0;
          for (let k = 0; k < n; k++) {
            const i = l * stride + (dir > 0 ? k : n - 1 - k) * step;
            if (src[i]) { left = r; out[i] = 1; } else if (left > 0) { left--; out[i] = 1; }
          }
        }
      }
      return out;
    };
    return pass(pass(mask, width, height, 1, width), height, width, width, 1);
  }

  /**
   * gap: dark lines are treated as joined across breaks of up to 2*gap pixels (dashed lines), and the outline is put back
   * on the line faces afterwards.
   * rgba: width*height*4 bytes. Returns { points } (pixel-edge coordinates of the outer outline; things inside it, such as
   * labels and columns, are included in the area) or { error: 'line' | 'open' | 'small' }.
   */
  function traceRegion(rgba, width, height, x, y, dark = 200, gap = 0) {
    x = Math.floor(x); y = Math.floor(y);
    if (!(x >= 0 && y >= 0 && x < width && y < height)) return { error: 'open' };
    const light = (i) => rgba[4 * i + 3] < 128 || 0.299 * rgba[4 * i] + 0.587 * rgba[4 * i + 1] + 0.114 * rgba[4 * i + 2] >= dark;
    if (!light(y * width + x)) return { error: 'line' };
    let open = light;
    if (gap > 0) {
      const walls = new Uint8Array(width * height);
      for (let i = 0; i < walls.length; i++) walls[i] = light(i) ? 0 : 1;
      const thick = spread(walls, width, height, gap);
      // a click right beside a line is inside the thickened line: measure that one without closing gaps
      if (thick[y * width + x]) return traceRegion(rgba, width, height, x, y, dark, 0);
      open = (i) => !thick[i];
    }
    let inside = new Uint8Array(width * height);
    const stack = [y * width + x];
    inside[stack[0]] = 1;
    let count = 0, top = stack[0];
    while (stack.length) {
      const i = stack.pop(), px = i % width, py = (i - px) / width;
      count++; if (i < top) top = i;
      if (px === 0 || py === 0 || px === width - 1 || py === height - 1) return { error: 'open' };
      for (const j of [i - 1, i + 1, i - width, i + width]) if (!inside[j] && open(j)) { inside[j] = 1; stack.push(j); }
    }
    if (count < 40) return { error: 'small' };
    if (gap > 0) {
      const grown = spread(inside, width, height, gap);
      for (let i = 0; i < grown.length; i++) if (grown[i] && !light(i)) grown[i] = 0;
      inside = grown;
      top = inside.indexOf(1);
    }
    // walk the pixel edges with the region on the right, starting along the top of its first pixel
    const at = (px, py) => inside[py * width + px] === 1;
    const DIR = [[1, 0], [0, 1], [-1, 0], [0, -1]];                     // east, south, west, north
    const RIGHT = [[0, 0], [-1, 0], [-1, -1], [0, -1]];                 // pixel ahead-right of a vertex, per heading
    const LEFT = [[0, -1], [0, 0], [-1, 0], [-1, -1]];                  // pixel ahead-left
    const sx = top % width, sy = (top - sx) / width;
    let vx = sx, vy = sy, d = 0;
    const out = [[vx, vy]];
    do {
      vx += DIR[d][0]; vy += DIR[d][1];
      const next = !at(vx + RIGHT[d][0], vy + RIGHT[d][1]) ? (d + 1) % 4 : at(vx + LEFT[d][0], vy + LEFT[d][1]) ? (d + 3) % 4 : d;
      if (next !== d) out.push([vx, vy]);
      d = next;
    } while (vx !== sx || vy !== sy || d !== 0);
    if (out.length > 1 && out[out.length - 1][0] === sx && out[out.length - 1][1] === sy) out.pop();
    // simplify the ring as two halves split at its furthest point
    let far = 1;
    for (let i = 1; i < out.length; i++) if (Math.hypot(out[i][0] - sx, out[i][1] - sy) > Math.hypot(out[far][0] - sx, out[far][1] - sy)) far = i;
    const points = [...simplify(out.slice(0, far + 1), 1.5).slice(0, -1), ...simplify([...out.slice(far), out[0]], 1.5).slice(0, -1)];
    return points.length >= 3 ? { points } : { error: 'small' };
  }

  return { traceRegion, simplify };
});
