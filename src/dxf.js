/* ASCII DXF -> a drawing page and a draft takeoff in which every number names the entity it came from. No DOM, no dependencies.
 * Measured: model-space LINE, ARC, LWPOLYLINE and POLYLINE (length, or area when closed), CIRCLE (area), INSERT (count).
 * ELLIPSE is read like an arc or circle. Hidden, frozen and Defpoints layers are left out; exact duplicates are counted once.
 * Block contents (nested ones too) are drawn for reference and not measured. */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.TakeoffDxf = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // layers that hold the drawing's annotation, not things to buy (English and common European names)
  const ANNOTATION = /(^|[-_ .])(grid|grids|aks|axis|dim|dims|anno|text|txt|notes?|title|ttlb|border|frame|viewport|antet|metin|olcu|cota|cotas|kote)($|[-_ .\d])/i;

  // $INSUNITS -> metres per drawing unit
  const METRES = { 1: 0.0254, 2: 0.3048, 4: 0.001, 5: 0.01, 6: 1, 8: 2.54e-8, 9: 2.54e-5, 10: 0.9144, 14: 0.1 };
  const PAGE = 1600;      // the longer side of the drawing, in page points
  const MARGIN = 24;
  const MAX_ENTITIES = 60000;
  const COLORS = ['#ff9f0a', '#0a84ff', '#30d158', '#bf5af2', '#ff453a', '#64d2ff', '#ffd60a', '#ff375f', '#8e8e93'];

  function pairs(text) {
    const lines = String(text).split(/\r\n|\r|\n/);
    const out = [];
    for (let i = 0; i + 1 < lines.length; i += 2) {
      const code = parseInt(lines[i], 10);
      if (!Number.isFinite(code)) throw new Error('This is not an ASCII DXF file (binary DXF and DWG are not supported).');
      out.push([code, lines[i + 1]]);
    }
    return out;
  }

  /** Points along an arc, angles in radians, counter-clockwise from a0 to a1. */
  function arcPoints(cx, cy, r, a0, a1) {
    let sweep = a1 - a0;
    while (sweep <= 0) sweep += 2 * Math.PI;
    const n = Math.max(2, Math.ceil(sweep / (Math.PI / 180)));
    return Array.from({ length: n + 1 }, (_, i) => [cx + r * Math.cos(a0 + (sweep * i) / n), cy + r * Math.sin(a0 + (sweep * i) / n)]);
  }

  /** The points between a and b when the segment carries a bulge (tan of a quarter of the included angle). */
  function bulgePoints(a, b, bulge) {
    if (!bulge) return [b];
    const dx = b[0] - a[0], dy = b[1] - a[1], chord = Math.hypot(dx, dy);
    if (!chord) return [b];
    const theta = 4 * Math.atan(bulge);
    const d = chord / (2 * Math.tan(theta / 2));
    const cx = (a[0] + b[0]) / 2 - (dy / chord) * d, cy = (a[1] + b[1]) / 2 + (dx / chord) * d;
    const r = Math.hypot(a[0] - cx, a[1] - cy), start = Math.atan2(a[1] - cy, a[0] - cx);
    const n = Math.max(2, Math.ceil(Math.abs(theta) / (Math.PI / 180)));
    return Array.from({ length: n }, (_, i) => (i === n - 1 ? b : [cx + r * Math.cos(start + (theta * (i + 1)) / n), cy + r * Math.sin(start + (theta * (i + 1)) / n)]));
  }

  function ellipsePoints(cx, cy, mx, my, ratio, t0, t1) {
    let sweep = t1 - t0;
    while (sweep <= 0) sweep += 2 * Math.PI;
    const n = Math.max(2, Math.ceil(sweep / (Math.PI / 180)));
    return Array.from({ length: n + 1 }, (_, i) => {
      const t = t0 + (sweep * i) / n, c = Math.cos(t), sn = Math.sin(t) * ratio;
      return [cx + mx * c - my * sn, cy + my * c + mx * sn];
    });
  }

  const same = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]) < 1e-6;

  /** Points on a B-spline (de Boor), from its knots and control points. */
  function splinePoints(degree, knots, ctrl, weights) {
    const n = ctrl.length;
    if (!(degree >= 1) || n <= degree || knots.length !== n + degree + 1) return [];
    const t0 = knots[degree], t1 = knots[n], steps = Math.min(2000, (n - degree) * 24);
    let k = degree;
    return Array.from({ length: steps + 1 }, (_, s) => {
      const t = s === steps ? t1 : t0 + ((t1 - t0) * s) / steps;
      while (k < n - 1 && t >= knots[k + 1]) k++;
      const h = [];
      for (let j = 0; j <= degree; j++) { const i = k - degree + j, w = weights[i] || 1; h.push([ctrl[i][0] * w, ctrl[i][1] * w, w]); }
      for (let r = 1; r <= degree; r++) {
        for (let j = degree; j >= r; j--) {
          const i = k - degree + j, span = knots[i + degree - r + 1] - knots[i], a = span ? (t - knots[i]) / span : 0;
          h[j] = h[j].map((v, c) => (1 - a) * h[j - 1][c] + a * v);
        }
      }
      return [h[degree][0] / h[degree][2], h[degree][1] / h[degree][2]];
    });
  }

  function path(vertices, closed) {
    if (!vertices.length) return [];
    const out = [[vertices[0].x, vertices[0].y]];
    const last = closed ? vertices.length : vertices.length - 1;
    for (let i = 0; i < last; i++) {
      const a = vertices[i], b = vertices[(i + 1) % vertices.length];
      out.push(...bulgePoints([a.x, a.y], [b.x, b.y], a.bulge));
    }
    if (closed && out.length > 1) out.pop();   // the last point repeats the first
    return out;
  }

  /** One entity from its group codes, or null for a type that is not read. */
  function shape(type, tags, vertices) {
    const first = (c, d) => { const t = tags.find((x) => x[0] === c); return t ? t[1] : d; };
    const num = (c, d) => { const v = parseFloat(first(c, d)); return Number.isFinite(v) ? v : d; };
    const e = { type, layer: String(first(8, '0')).trim(), handle: String(first(5, '')).trim(), paper: num(67, 0) === 1 };
    if (type === 'LINE') e.pts = [[num(10, 0), num(20, 0)], [num(11, 0), num(21, 0)]];
    else if (type === 'ARC') e.pts = arcPoints(num(10, 0), num(20, 0), num(40, 0), (num(50, 0) * Math.PI) / 180, (num(51, 360) * Math.PI) / 180);
    else if (type === 'CIRCLE') { e.pts = arcPoints(num(10, 0), num(20, 0), num(40, 0), 0, 2 * Math.PI).slice(0, -1); e.closed = true; }
    else if (type === 'LWPOLYLINE') {
      const v = [];
      for (const [c, raw] of tags) {
        if (c === 10) v.push({ x: parseFloat(raw), y: 0, bulge: 0 });
        else if (c === 20 && v.length) v[v.length - 1].y = parseFloat(raw);
        else if (c === 42 && v.length) v[v.length - 1].bulge = parseFloat(raw);
      }
      e.closed = (num(70, 0) & 1) === 1; e.pts = path(v, e.closed);
    } else if (type === 'POLYLINE') { e.closed = (num(70, 0) & 1) === 1; e.pts = path(vertices, e.closed); }
    else if (type === 'ELLIPSE') {
      const full = Math.abs(num(42, 2 * Math.PI) - num(41, 0) - 2 * Math.PI) < 1e-6;
      e.pts = ellipsePoints(num(10, 0), num(20, 0), num(11, 0), num(21, 0), num(40, 1), num(41, 0), num(42, 2 * Math.PI));
      if (full) { e.pts.pop(); e.closed = true; }
    } else if (type === 'SPLINE') {
      const all = (c) => tags.filter((t) => t[0] === c).map((t) => parseFloat(t[1]));
      const ys = all(20), ctrl = all(10).map((x, i) => [x, ys[i]]);
      e.pts = splinePoints(num(71, 3), all(40), ctrl, all(41));
      if (num(70, 0) & 1 && e.pts.length > 3) { e.closed = true; if (same(e.pts[0], e.pts[e.pts.length - 1])) e.pts.pop(); }
    } else if (type === 'INSERT') Object.assign(e, { block: String(first(2, '?')).trim(), pts: [[num(10, 0), num(20, 0)]], sx: num(41, 1), sy: num(42, 1), rot: (num(50, 0) * Math.PI) / 180,
      cols: Math.max(1, num(70, 1)), rows: Math.max(1, num(71, 1)), dx: num(44, 0), dy: num(45, 0) });
    else if (type === 'TEXT' || type === 'MTEXT') Object.assign(e, { text: String(first(1, '')).slice(0, 80), pts: [[num(10, 0), num(20, 0)]], height: num(40, 0) });
    else return null;
    // a mirrored entity stores its coordinates with x reversed (extrusion direction 0,0,-1); LINE and ELLIPSE do not
    if (num(230, 1) < 0 && type !== 'LINE' && type !== 'ELLIPSE' && e.pts) {
      e.pts = e.pts.map(([x, y]) => [-x, y]);
      if (type === 'INSERT') { e.sx = -e.sx; e.rot = -e.rot; e.dx = -e.dx; }
    }
    // many outlines are drawn back to their first point without being flagged closed
    if (!e.closed && /(POLYLINE|SPLINE)$/.test(type) && e.pts.length >= 4 && same(e.pts[0], e.pts[e.pts.length - 1])) { e.pts = e.pts.slice(0, -1); e.closed = true; }
    return e.pts && e.pts.length && e.pts.every((p) => Number.isFinite(p[0]) && Number.isFinite(p[1])) ? e : null;
  }

  /** { units, entities, blocks, skipped: {TYPE: n} } in drawing coordinates. */
  function parse(text) {
    const p = pairs(text);
    const out = { units: 0, entities: [], blocks: {}, bases: {}, skipped: {}, hidden: 0, duplicates: 0 };
    const off = new Set(), seen = new Set();
    let section = '', block = null;
    for (let i = 0; i < p.length; i++) {
      const [code, raw] = p[i];
      const value = raw.trim();
      if (code === 9 && value === '$INSUNITS' && p[i + 1]) out.units = parseInt(p[i + 1][1], 10) || 0;
      if (code !== 0) continue;
      if (value === 'SECTION') { section = p[i + 1] && p[i + 1][0] === 2 ? p[i + 1][1].trim() : ''; continue; }
      if (value === 'ENDSEC') { section = ''; continue; }
      if (section === 'TABLES' && value === 'LAYER') {
        const tag = {};
        for (let j = i + 1; j < p.length && p[j][0] !== 0; j++) tag[p[j][0]] = p[j][1].trim();
        // a negative colour is a layer switched off; flag 1 is frozen
        if (tag[2] && (parseInt(tag[62], 10) < 0 || parseInt(tag[70], 10) & 1)) off.add(tag[2]);
        continue;
      }
      if (section !== 'ENTITIES' && section !== 'BLOCKS') continue;
      const tags = [];
      let j = i + 1;
      while (j < p.length && p[j][0] !== 0) tags.push(p[j++]);
      if (value === 'BLOCK') { const n = tags.find((t) => t[0] === 2); block = n ? n[1].trim() : ''; if (block) { out.blocks[block] = []; out.bases[block] = [10, 20].map((c) => parseFloat((tags.find((t) => t[0] === c) || [c, 0])[1]) || 0); } i = j - 1; continue; }
      if (value === 'ENDBLK') { block = null; i = j - 1; continue; }
      const vertices = [];
      if (value === 'POLYLINE') {
        while (j < p.length && p[j][1].trim() === 'VERTEX') {
          const v = { x: 0, y: 0, bulge: 0 };
          for (j++; j < p.length && p[j][0] !== 0; j++) {
            if (p[j][0] === 10) v.x = parseFloat(p[j][1]); else if (p[j][0] === 20) v.y = parseFloat(p[j][1]); else if (p[j][0] === 42) v.bulge = parseFloat(p[j][1]);
          }
          vertices.push(v);
        }
      }
      i = j - 1;
      if (value === 'VERTEX' || value === 'SEQEND' || value === 'ATTRIB') continue;
      const e = shape(value, tags, vertices);
      if (!e) { if (section === 'ENTITIES') out.skipped[value] = (out.skipped[value] || 0) + 1; continue; }
      if (section === 'BLOCKS') { if (block) out.blocks[block].push(e); }
      else if (!e.paper) {
        const key = [e.type, e.layer, e.block, e.sx, e.sy, e.rot, e.text, ...e.pts.map((q) => q[0].toFixed(6) + ',' + q[1].toFixed(6))].join('|');
        if (off.has(e.layer) || e.layer.toLowerCase() === 'defpoints') out.hidden++;
        else if (seen.has(key)) out.duplicates++;
        else { seen.add(key); out.entities.push(e); }
      }
      if (out.entities.length > MAX_ENTITIES) throw new Error(`This drawing has more than ${MAX_ENTITIES} entities. Split it or purge it first.`);
    }
    if (!out.entities.length) throw new Error('No readable lines, polylines, circles or blocks were found in model space.');
    return out;
  }

  /**
   * { page: {w, h}, draw: [{pts, closed, text?, size?}], metresPerPoint (null when the file states no units),
   *   conditions, items (each with src: {layer, type, handle, block?}), notes }
   */
  function toTakeoff(text) {
    const d = parse(text);
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const e of d.entities) for (const [x, y] of e.pts) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
    const span = Math.max(x1 - x0, y1 - y0) || 1;
    const k = PAGE / span;                                        // page points per drawing unit
    const at = ([x, y]) => [MARGIN + (x - x0) * k, MARGIN + (y1 - y) * k];   // DXF is y-up, a page is y-down
    const page = { w: (x1 - x0) * k + 2 * MARGIN, h: (y1 - y0) * k + 2 * MARGIN };
    const draw = [], items = [], conditions = [], byKey = new Map();

    const condition = (type, name) => {
      const key = type + '|' + name;
      if (!byKey.has(key)) {
        const c = { id: 'dxf' + byKey.size, name: name.slice(0, 60), type, color: COLORS[byKey.size % COLORS.length], height: null, depth: null, waste: 0, cost: 0 };
        byKey.set(key, c); conditions.push(c);
      }
      return byKey.get(key).id;
    };
    const add = (e, type, name) => items.push({ id: 'i' + items.length, cond: condition(type, name), page: 1, pts: e.pts.map(at), deduct: false, src: { layer: e.layer, type: e.type, handle: e.handle, block: e.block || '' } });

    /** Block coordinates -> drawing coordinates for one insert. */
    const place = ([ix, iy], e) => ([x, y]) => {
      const [bx, by] = d.bases[e.block] || [0, 0];
      const px = (x - bx) * e.sx, py = (y - by) * e.sy, cos = Math.cos(e.rot), sin = Math.sin(e.rot);
      return [ix + px * cos - py * sin, iy + px * sin + py * cos];
    };
    function drawBlock(name, to, depth) {
      for (const b of d.blocks[name] || []) {
        if (draw.length > 4 * MAX_ENTITIES) return;
        if (b.text !== undefined) continue;
        if (b.type === 'INSERT') { if (depth < 4) { const inner = place(b.pts[0], b); drawBlock(b.block, (q) => to(inner(q)), depth + 1); } continue; }
        draw.push({ pts: b.pts.map((q) => at(to(q))), closed: b.closed });
      }
    }

    const annotation = new Map();
    for (const e of d.entities) {
      if (ANNOTATION.test(e.layer) && e.text === undefined) {
        annotation.set(e.layer, (annotation.get(e.layer) || 0) + 1);
        if (e.type === 'INSERT') drawBlock(e.block, place(e.pts[0], e), 0); else draw.push({ pts: e.pts.map(at), closed: e.closed });
        continue;
      }
      if (e.type === 'TEXT' || e.type === 'MTEXT') { draw.push({ pts: [at(e.pts[0])], text: e.text, size: Math.max(6, e.height * k) }); continue; }
      if (e.type === 'INSERT') {
        const cos = Math.cos(e.rot), sin = Math.sin(e.rot);
        // names starting *U are generated for dynamic blocks and differ per variant
        const name = e.block.startsWith('*') ? 'dynamic or unnamed block' : e.block;
        for (let row = 0; row < e.rows; row++) {
          for (let col = 0; col < e.cols; col++) {
            const ox = col * e.dx, oy = row * e.dy;
            const pt = [e.pts[0][0] + ox * cos - oy * sin, e.pts[0][1] + ox * sin + oy * cos];
            drawBlock(e.block, place(pt, e), 0);
            add({ ...e, pts: [pt] }, 'count', `${name} (${e.layer})`);
            if (items.length > MAX_ENTITIES) throw new Error('This drawing has too many block copies to draft.');
          }
        }
        continue;
      }
      draw.push({ pts: e.pts.map(at), closed: e.closed });
      if (e.closed && e.pts.length >= 3) add(e, 'area', `${e.layer} areas`);
      else if (e.pts.length >= 2) add(e, 'length', `${e.layer} runs`);
    }
    const unit = METRES[d.units] || null;
    const notes = [];
    if (!unit) notes.push('The file does not say what its units are: calibrate on a known dimension before using any length or area.');
    if (annotation.size) notes.push(`Drawn but not measured, as annotation layers: ${[...annotation.keys()].join(', ')}.`);
    if (d.hidden) notes.push(`${d.hidden} entities on hidden, frozen or Defpoints layers were left out.`);
    if (d.duplicates) notes.push(`${d.duplicates} exact duplicates were counted once.`);
    const skipped = Object.entries(d.skipped).map(([t, n]) => `${n} ${t}`);
    if (skipped.length) notes.push('Not read: ' + skipped.join(', ') + '.');
    return { page, draw, metresPerPoint: unit ? unit / k : null, conditions, items, notes };
  }

  return { parse, toTakeoff, METRES };
});
