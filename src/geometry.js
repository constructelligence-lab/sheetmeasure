/* Plain geometry on [x, y] points. No DOM, no units: callers apply the scale. Works in the browser (window.TakeoffGeometry) and in Node. */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.TakeoffGeometry = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const dist = (a, b) => Math.hypot(b[0] - a[0], b[1] - a[1]);

  /** Length of a polyline; pass closed = true to include the closing segment. */
  function polylineLength(pts, closed) {
    let s = 0;
    for (let i = 1; i < pts.length; i++) s += dist(pts[i - 1], pts[i]);
    if (closed && pts.length > 2) s += dist(pts[pts.length - 1], pts[0]);
    return s;
  }

  /** Polygon area by the shoelace formula, always positive. Self-intersecting shapes give the net signed area, as every takeoff tool does. */
  function polygonArea(pts) {
    let s = 0;
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i], b = pts[(i + 1) % pts.length];
      s += a[0] * b[1] - b[0] * a[1];
    }
    return Math.abs(s) / 2;
  }

  /** Centre for a label: area centroid when the polygon has area, else the mean of the points. */
  function centroid(pts) {
    if (!pts.length) return [0, 0];
    let a = 0, cx = 0, cy = 0;
    for (let i = 0; i < pts.length; i++) {
      const p = pts[i], q = pts[(i + 1) % pts.length];
      const f = p[0] * q[1] - q[0] * p[1];
      a += f; cx += (p[0] + q[0]) * f; cy += (p[1] + q[1]) * f;
    }
    if (Math.abs(a) < 1e-9) {
      const n = pts.length;
      return [pts.reduce((s, p) => s + p[0], 0) / n, pts.reduce((s, p) => s + p[1], 0) / n];
    }
    return [cx / (3 * a), cy / (3 * a)];
  }

  /** Point at half the length of a polyline, for a label. */
  function midpointAlong(pts) {
    if (pts.length < 2) return pts[0] || [0, 0];
    const half = polylineLength(pts) / 2;
    let run = 0;
    for (let i = 1; i < pts.length; i++) {
      const d = dist(pts[i - 1], pts[i]);
      if (run + d >= half && d > 0) {
        const t = (half - run) / d;
        return [pts[i - 1][0] + (pts[i][0] - pts[i - 1][0]) * t, pts[i - 1][1] + (pts[i][1] - pts[i - 1][1]) * t];
      }
      run += d;
    }
    return pts[pts.length - 1];
  }

  function pointToSegment(p, a, b) {
    const dx = b[0] - a[0], dy = b[1] - a[1];
    const l2 = dx * dx + dy * dy;
    if (l2 === 0) return dist(p, a);
    const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2));
    return dist(p, [a[0] + t * dx, a[1] + t * dy]);
  }

  function pointInPolygon(p, pts) {
    let inside = false;
    for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
      const xi = pts[i][0], yi = pts[i][1], xj = pts[j][0], yj = pts[j][1];
      if ((yi > p[1]) !== (yj > p[1]) && p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi) + xi) inside = !inside;
    }
    return inside;
  }

  /** Distance from p to the nearest edge of a polyline (closed adds the last edge). */
  function distanceToPath(p, pts, closed) {
    if (pts.length === 1) return dist(p, pts[0]);
    let best = Infinity;
    for (let i = 1; i < pts.length; i++) best = Math.min(best, pointToSegment(p, pts[i - 1], pts[i]));
    if (closed && pts.length > 2) best = Math.min(best, pointToSegment(p, pts[pts.length - 1], pts[0]));
    return best;
  }

  /** The edge of a path nearest to p: { index, dist }, where index is the position a new point would be inserted at. */
  function nearestEdge(p, pts, closed) {
    let best = { index: -1, dist: Infinity };
    const edges = closed ? pts.length : pts.length - 1;
    for (let i = 0; i < edges; i++) {
      const d = pointToSegment(p, pts[i], pts[(i + 1) % pts.length]);
      if (d < best.dist) best = { index: i + 1, dist: d };
    }
    return best;
  }

  /** Snap p to the nearest candidate within radius. Returns { pt, snapped }. */
  function snapPoint(p, candidates, radius) {
    let best = null, bd = radius;
    for (const c of candidates) {
      const d = dist(p, c);
      if (d <= bd) { bd = d; best = c; }
    }
    return best ? { pt: [best[0], best[1]], snapped: true } : { pt: p, snapped: false };
  }

  /** Constrain p to the nearest multiple of stepDeg from `from` (45 gives horizontal, vertical and diagonal). Length is kept. */
  function constrain(p, from, stepDeg) {
    const step = ((stepDeg || 45) * Math.PI) / 180;
    const dx = p[0] - from[0], dy = p[1] - from[1];
    const len = Math.hypot(dx, dy);
    if (len === 0) return p;
    const a = Math.round(Math.atan2(dy, dx) / step) * step;
    return [from[0] + Math.cos(a) * len, from[1] + Math.sin(a) * len];
  }

  /** Axis-aligned rectangle from two opposite corners, as a 4-point polygon. */
  function rectFromCorners(a, b) {
    return [[a[0], a[1]], [b[0], a[1]], [b[0], b[1]], [a[0], b[1]]];
  }

  /** A point inside a polygon (its centroid can fall outside an L shape): the middle of the widest span on a scan line. */
  function interiorPoint(pts) {
    const ys = pts.map((p) => p[1]), y = (Math.min(...ys) + Math.max(...ys)) / 2 + 1e-7;
    const xs = [];
    pts.forEach((a, i) => { const b = pts[(i + 1) % pts.length]; if ((a[1] > y) !== (b[1] > y)) xs.push(a[0] + ((y - a[1]) * (b[0] - a[0])) / (b[1] - a[1])); });
    xs.sort((p, q) => p - q);
    let best = [pts[0][0], pts[0][1]], wide = -1;
    for (let i = 0; i + 1 < xs.length; i += 2) if (xs[i + 1] - xs[i] > wide) { wide = xs[i + 1] - xs[i]; best = [(xs[i] + xs[i + 1]) / 2, y]; }
    return best;
  }

  return { interiorPoint, dist, polylineLength, polygonArea, centroid, midpointAlong, pointToSegment, pointInPolygon, distanceToPath, nearestEdge, snapPoint, constrain, rectFromCorners };
});
