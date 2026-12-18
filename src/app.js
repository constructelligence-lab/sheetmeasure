/* OpenTakeoff: the browser app. Geometry, scale and quantity maths live in geometry.js, scale.js and quantities.js (tested in Node);
 * this file is the PDF viewer, the drawing tools, the panels and persistence. Everything stays on the device. */
(function () {
  'use strict';
  const G = window.TakeoffGeometry, SC = window.TakeoffScale, Q = window.TakeoffQuantities, P = window.TakeoffProject;
  const { PALETTE, uid, cleanCondition, cleanProject } = P;
  pdfjsLib.GlobalWorkerOptions.workerSrc = 'vendor/pdfjs/pdf.worker.min.js';

  const $ = (s) => document.querySelector(s);
  const SVGNS = 'http://www.w3.org/2000/svg';
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const LS_COND = 'sheetmeasure:conditions:v1';
  const lsKey = (fp) => `sheetmeasure:project:v1:${fp.name}:${fp.size}:${fp.pages}`;
  // the tool was called Open Takeoff before 0.2: read what it saved, write under the new name
  const lsRead = (key) => localStorage.getItem(key) || localStorage.getItem(key.replace(/^sheetmeasure:/, ['open', 'takeoff'].join('-') + ':'));

  function h(tag, attrs, ...kids) {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (k === 'class') e.className = v; else if (k.startsWith('on')) e.addEventListener(k.slice(2), v); else if (v !== false && v != null) e.setAttribute(k, v === true ? '' : v);
    }
    for (const kid of kids.flat()) if (kid != null) e.append(kid.nodeType ? kid : document.createTextNode(kid));
    return e;
  }
  function sv(tag, attrs) {
    const e = document.createElementNS(SVGNS, tag);
    for (const [k, v] of Object.entries(attrs || {})) e.setAttribute(k, v);
    return e;
  }

  // ── state ───────────────────────────────────────────────────────────────────────────────────────────────────────────
  function savedConditions(units) {
    try {
      const c = JSON.parse(lsRead(LS_COND) || 'null');
      if (c && c.units === units && Array.isArray(c.list) && c.list.length) return c.list.map(cleanCondition).filter(Boolean);
    } catch (e) { /* ignore */ }
    return null;
  }
  const newProject = (units) => ({ units: units || 'imperial', conditions: savedConditions(units || 'imperial') || P.defaultConditions(), scales: {}, items: [] });

  const S = {
    pdf: null, fp: null, page: 1, numPages: 0, zoom: 1, pageSize: { w: 612, h: 792 },
    project: newProject('imperial'),
    tool: 'select',            // select | pan | draw | calibrate
    cond: null,                // armed condition id
    rect: false, fill: false, find: false, deduct: false, snap: true, labels: true, scope: 'page',
    selected: null, draft: null, calib: null, hover: null, cursor: null,
    undo: [], redo: [], detected: {}, renderToken: 0, spaceDown: false, fresh: new Set(), prevNet: {}, resKey: '',
  };
  const els = {};

  // ── project helpers ─────────────────────────────────────────────────────────────────────────────────────────────────
  const condById = (id) => S.project.conditions.find((c) => c.id === id);
  const units = () => Q.UNIT[S.project.units];
  function commit() {
    S.undo.push(JSON.stringify(S.project));
    if (S.undo.length > 100) S.undo.shift();
    S.redo.length = 0;
  }
  function restore(json) {
    S.project = JSON.parse(json);
    if (S.selected && !S.project.items.some((i) => i.id === S.selected)) S.selected = null;
    if (S.cond && !condById(S.cond)) { S.cond = null; if (S.tool === 'draw') S.tool = 'select'; }
    changed();
  }
  function undo() { if (!S.undo.length) return; S.redo.push(JSON.stringify(S.project)); restore(S.undo.pop()); }
  function redo() { if (!S.redo.length) return; S.undo.push(JSON.stringify(S.project)); restore(S.redo.pop()); }
  let saveTimer = 0;
  function changed(skipSave) {
    refreshAll();
    if (skipSave === 'nosave') return;
    clearTimeout(saveTimer);
    saveTimer = setTimeout(autosave, 300);
  }
  function autosave() {
    if (!S.fp) return;
    try { localStorage.setItem(lsKey(S.fp), JSON.stringify(S.project)); setRight(); } catch (e) { setStatus('Could not save in this browser (storage full or blocked). Use Save to keep your work.'); }
    try { localStorage.setItem(LS_COND, JSON.stringify({ units: S.project.units, list: S.project.conditions })); } catch (e) { /* ignore */ }
  }

  // ── PDF ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
  /** A DXF drawing behind the same few methods the viewer uses on a PDF page. */
  function dxfDocument(t) {
    const page = {
      getViewport: ({ scale }) => ({ width: t.page.w * scale, height: t.page.h * scale, scale }),
      getTextContent: async () => ({ items: [] }),
      render: ({ canvasContext: c, viewport }) => {
        c.save(); c.fillStyle = '#fff'; c.fillRect(0, 0, viewport.width, viewport.height); c.scale(viewport.scale, viewport.scale);
        c.strokeStyle = '#222'; c.fillStyle = '#222'; c.lineWidth = 1;
        for (const d of t.draw) {
          if (d.text !== undefined) { c.font = `${d.size}px Helvetica, Arial, sans-serif`; c.fillText(d.text, d.pts[0][0], d.pts[0][1]); continue; }
          c.beginPath(); d.pts.forEach(([x, y], i) => (i ? c.lineTo(x, y) : c.moveTo(x, y))); if (d.closed) c.closePath(); c.stroke();
        }
        c.restore();
        return { promise: Promise.resolve(), cancel() {} };
      },
    };
    return { numPages: 1, getPage: async () => page };
  }

  async function openPdf(buf, name) {
    setStatus('Opening ' + name + '…');
    let pdf, imported = null;
    try {
      if (/\.dxf$/i.test(name)) { imported = window.TakeoffDxf.toTakeoff(new TextDecoder().decode(buf)); pdf = dxfDocument(imported); }
      else pdf = await pdfjsLib.getDocument({ data: new Uint8Array(buf.slice(0)) }).promise;
    } catch (e) { setStatus(/\.dxf$/i.test(name) ? e.message : 'That file could not be read as a PDF.'); return; }
    S.pdf = pdf; S.numPages = pdf.numPages;
    S.fp = { name, size: buf.byteLength, pages: pdf.numPages };
    let restored = 0;
    try {
      const raw = lsRead(lsKey(S.fp));
      if (raw) { S.project = cleanProject(JSON.parse(raw)); restored = S.project.items.length; } else S.project = newProject(S.project.units);
    } catch (e) { S.project = newProject(S.project.units); }
    if (imported && !restored) {
      S.project = cleanProject({ units: imported.metresPerPoint && imported.metresPerPoint > 0 ? 'metric' : S.project.units, conditions: imported.conditions, items: imported.items,
        scales: imported.metresPerPoint ? { 1: { mPerPt: imported.metresPerPoint, label: 'from the DXF units', source: 'detected' } } : {} });
    }
    S.undo = []; S.redo = []; S.selected = null; S.draft = null; S.calib = null; S.detected = {}; S.page = 1;
    S.cond = null; S.tool = 'select';
    els.empty.hidden = true; els.app.hidden = false; els.app.classList.add('enter');
    els.units.value = S.project.units;
    await goto(1, true);
    refreshAll();
    if (imported && !restored) {
      setStatus(`${name}: drafted ${imported.items.length} measurements from the drawing's layers and blocks. Delete what you do not need and check one dimension. ${imported.notes.join(' ')}`);
      return;
    }
    setStatus(restored ? `Restored ${restored} measurement${restored === 1 ? '' : 's'} saved in this browser for ${name}.` : `${name}: ${pdf.numPages} page${pdf.numPages === 1 ? '' : 's'}. Set the scale, then pick a condition and click on the drawing.`);
  }

  async function goto(n, fit) {
    S.page = clamp(n, 1, S.numPages);
    S.draft = null; S.calib = null; S.selected = null;
    if (!fit) { els.stage.classList.remove('swap'); void els.stage.offsetWidth; els.stage.classList.add('swap'); }
    const page = await S.pdf.getPage(S.page);
    const vp = page.getViewport({ scale: 1 });
    S.pageSize = { w: vp.width, h: vp.height };
    if (fit) S.zoom = clamp((els.viewport.clientWidth - 34) / vp.width, 0.1, 8);
    layoutStage();
    refreshAll();
    await renderPage();
    detectScale(page);
    els.viewport.scrollTop = 0;
  }

  function layoutStage() {
    const { w, h } = S.pageSize;
    els.stage.style.width = Math.round(w * S.zoom) + 'px';
    els.stage.style.height = Math.round(h * S.zoom) + 'px';
    els.overlay.setAttribute('viewBox', `0 0 ${w} ${h}`);
    els.zval.textContent = Math.round(S.zoom * 100) + '%';
  }

  let renderTimer = 0, renderTask = null;
  function scheduleRender() { clearTimeout(renderTimer); renderTimer = setTimeout(renderPage, 140); }
  async function renderPage() {
    if (!S.pdf) return;
    const token = ++S.renderToken;
    const page = await S.pdf.getPage(S.page);
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const { w, h } = S.pageSize;
    let scale = S.zoom * dpr;
    const MAX_PIXELS = 18e6;
    if (w * h * scale * scale > MAX_PIXELS) scale = Math.sqrt(MAX_PIXELS / (w * h));
    const vp = page.getViewport({ scale });
    const tmp = document.createElement('canvas');
    tmp.width = Math.max(1, Math.floor(vp.width)); tmp.height = Math.max(1, Math.floor(vp.height));
    if (renderTask) { try { renderTask.cancel(); } catch (e) { /* ignore */ } }
    renderTask = page.render({ canvasContext: tmp.getContext('2d'), viewport: vp });
    try { await renderTask.promise; } catch (e) { if (e && e.name === 'RenderingCancelledException') return; throw e; }
    if (token !== S.renderToken) return;
    els.canvas.width = tmp.width; els.canvas.height = tmp.height;
    els.canvas.getContext('2d').drawImage(tmp, 0, 0);
    els.canvas.dataset.ready = String(S.page);
  }

  async function detectScale(page) {
    const n = S.page;
    if (S.detected[n]) { renderScaleCard(); return; }
    let text = '';
    try { const tc = await page.getTextContent(); text = tc.items.map((i) => i.str).join('  '); } catch (e) { /* scanned or odd PDF */ }
    const r = SC.parseScaleText(text);
    S.detected[n] = r;
    // One distinct scale stated and none chosen yet: use it, and say so. Several or none: offer chips, never guess.
    if (!S.project.scales[n] && r.scales.length === 1 && !r.notToScale) {
      setScale(n, { mPerPt: r.scales[0].mPerPt, label: r.scales[0].label, source: 'detected' }, false, true);
      setStatus(`Using the scale this sheet states, ${r.scales[0].label}. Check it against a dimension you know before you rely on it.`);
    }
    if (n === S.page) renderScaleCard();
  }

  function setScale(page, scale, all, quiet) {
    if (!quiet) commit();
    const pages = all ? Array.from({ length: S.numPages }, (_, i) => i + 1) : [page];
    for (const p of pages) S.project.scales[p] = { mPerPt: scale.mPerPt, label: scale.label, source: scale.source };
    changed();
  }

  // ── coordinates ─────────────────────────────────────────────────────────────────────────────────────────────────────
  function toPage(e) {
    const r = els.overlay.getBoundingClientRect();
    return [(e.clientX - r.left) / S.zoom, (e.clientY - r.top) / S.zoom];
  }
  function toScreen(pt) {
    const r = els.overlay.getBoundingClientRect();
    return [r.left + pt[0] * S.zoom, r.top + pt[1] * S.zoom];
  }
  const pageItems = () => S.project.items.filter((i) => i.page === S.page);
  function snapCandidates() {
    const out = [];
    for (const it of pageItems()) for (const p of it.pts) out.push(p);
    if (S.draft && S.draft.pts) for (const p of S.draft.pts) out.push(p);
    return out;
  }
  function resolvePoint(e, from) {
    let p = toPage(e);
    if (e.shiftKey && from) p = G.constrain(p, from, 45);
    if (S.snap) { const s = G.snapPoint(p, snapCandidates(), 10 / S.zoom); if (s.snapped) return s.pt; }
    return p;
  }

  // ── drawing the overlay ─────────────────────────────────────────────────────────────────────────────────────────────
  function buildItems(zoom, opts) {
    opts = opts || {};
    const k = 1 / zoom, g = sv('g');
    const stroke = (px) => px * k;
    const label = (pt, text, selected) => {
      const t = sv('text', { x: pt[0], y: pt[1] - 6 * k, 'text-anchor': 'middle', 'font-size': 12 * k, 'font-family': '-apple-system, Helvetica, Arial, sans-serif', 'font-weight': 700, fill: '#fff', stroke: 'rgba(0,0,0,.78)', 'stroke-width': 3.4 * k, 'paint-order': 'stroke', 'stroke-linejoin': 'round' });
      t.textContent = text; if (selected) t.setAttribute('fill', '#ffe27a');
      return t;
    };
    for (const it of S.project.items) {
      if (it.page !== S.page) continue;
      const c = condById(it.cond); if (!c) continue;
      const sel = it.id === S.selected && !opts.export;
      const fresh = !opts.export && S.fresh.has(it.id);
      const pts = it.pts.map((p) => p.join(',')).join(' ');
      if (c.type === 'length') {
        if (sel) g.append(sv('polyline', { points: pts, fill: 'none', stroke: '#fff', 'stroke-width': stroke(7), 'stroke-linecap': 'round', 'stroke-linejoin': 'round', opacity: 0.9 }));
        g.append(sv('polyline', Object.assign({ points: pts, fill: 'none', stroke: c.color, 'stroke-width': stroke(3.2), 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }, fresh ? { pathLength: 1, class: 'fresh-line' } : {})));
        if (sel) g.append(sv('polyline', { points: pts, fill: 'none', stroke: '#fff', 'stroke-width': 1.5, 'stroke-linecap': 'round', 'vector-effect': 'non-scaling-stroke', class: 'ants' }));
      } else if (c.type === 'area') {
        const ded = it.deduct;
        g.append(sv('polygon', Object.assign({ points: pts, fill: ded ? '#ff3b30' : c.color, 'fill-opacity': ded ? 0.28 : 0.24, stroke: sel ? '#fff' : c.color, 'stroke-width': stroke(sel ? 3.5 : 2.2), 'stroke-dasharray': ded ? `${6 * k} ${4 * k}` : 'none', 'stroke-linejoin': 'round' }, fresh ? { class: 'fresh-area' } : {})));
        if (sel) g.append(sv('polygon', { points: pts, fill: 'none', stroke: c.color, 'stroke-width': 1.6, 'stroke-linejoin': 'round', 'vector-effect': 'non-scaling-stroke', class: 'ants' }));
      } else {
        const p = it.pts[0];
        if (sel) g.append(sv('circle', { cx: p[0], cy: p[1], r: stroke(10.5), fill: 'none', stroke: '#fff', 'stroke-width': stroke(2.5) }));
        g.append(sv('circle', Object.assign({ cx: p[0], cy: p[1], r: stroke(7), fill: c.color, stroke: '#fff', 'stroke-width': stroke(2) }, fresh ? { class: 'fresh-pop' } : {})));
      }
      if (S.labels && c.type !== 'count') {
        const q = Q.itemQty(S.project, it, c);
        const pos = c.type === 'length' ? G.midpointAlong(it.pts) : G.centroid(it.pts);
        const lab = label(c.type === 'area' ? [pos[0], pos[1] + 4 * k] : pos, (it.deduct ? '−' : '') + Q.formatQty(q, units()[c.type]), sel);
        if (fresh) lab.setAttribute('class', 'fresh-label');
        g.append(lab);
      }
      if (sel) for (const p of it.pts) if (c.type !== 'count') g.append(sv('circle', { cx: p[0], cy: p[1], r: stroke(4), fill: '#fff', stroke: c.color, 'stroke-width': stroke(1.6), class: 'handle' }));
    }
    if (!opts.export) S.fresh.clear();
    return g;
  }
  function buildDraft(zoom) {
    const k = 1 / zoom, g = sv('g');
    const stroke = (px) => px * k;
    {
      const d = S.draft;
      if (d) {
        const c = condById(d.cond);
        const live = d.cursor ? d.pts.concat([d.cursor]) : d.pts.slice();
        const col = d.deduct ? '#ff3b30' : (c ? c.color : '#0a84ff');
        if (d.kind === 'area' && live.length > 2) g.append(sv('polygon', { points: live.map((p) => p.join(',')).join(' '), fill: col, 'fill-opacity': 0.18, stroke: 'none' }));
        g.append(sv(d.kind === 'area' ? 'polygon' : 'polyline', { points: live.map((p) => p.join(',')).join(' '), fill: 'none', stroke: col, 'stroke-width': stroke(2.4), 'stroke-dasharray': `${7 * k} ${4 * k}`, 'stroke-linejoin': 'round' }));
        for (const p of d.pts) g.append(sv('circle', { cx: p[0], cy: p[1], r: stroke(3.6), fill: '#fff', stroke: col, 'stroke-width': stroke(1.6) }));
      }
      if (S.calib) {
        const pts = S.calib.cursor && S.calib.pts.length === 1 ? S.calib.pts.concat([S.calib.cursor]) : S.calib.pts;
        if (pts.length === 2) g.append(sv('line', { x1: pts[0][0], y1: pts[0][1], x2: pts[1][0], y2: pts[1][1], stroke: '#ff3b30', 'stroke-width': stroke(2.4), 'stroke-dasharray': `${6 * k} ${4 * k}` }));
        for (const p of S.calib.pts) g.append(sv('circle', { cx: p[0], cy: p[1], r: stroke(5), fill: '#fff', stroke: '#ff3b30', 'stroke-width': stroke(2) }));
      }
      if (S.hover && (S.tool === 'draw' || S.tool === 'calibrate')) g.append(sv('circle', { cx: S.hover.pt[0], cy: S.hover.pt[1], r: stroke(S.hover.snapped ? 6 : 3), fill: S.hover.snapped ? 'rgba(10,132,255,.25)' : 'none', stroke: S.hover.snapped ? '#0a84ff' : 'rgba(0,0,0,.5)', 'stroke-width': stroke(1.5) }));
    }
    return g;
  }
  const layers = { items: sv('g'), draft: sv('g') };
  let drawQueued = false, draftQueued = false;
  function drawOverlay() {
    if (drawQueued) return; drawQueued = true;
    requestAnimationFrame(() => { drawQueued = false; draftQueued = false; layers.items.replaceChildren(buildItems(S.zoom)); layers.draft.replaceChildren(buildDraft(S.zoom)); });
  }
  // while drawing, only the draft layer is rebuilt on pointer moves, so a finished shape's entrance animation is never cut short
  function drawDraft() {
    if (drawQueued || draftQueued) return; draftQueued = true;
    requestAnimationFrame(() => { draftQueued = false; if (!drawQueued) layers.draft.replaceChildren(buildDraft(S.zoom)); });
  }

  // ── tools ───────────────────────────────────────────────────────────────────────────────────────────────────────────
  function setTool(t) {
    S.tool = t; S.draft = null; if (t !== 'calibrate') S.calib = null;
    refreshToolbar(); drawOverlay(); updateCursorClass();
  }
  function armCondition(id) {
    S.cond = id; S.selected = null;
    const c = condById(id);
    if (!c) return;
    if (c.type !== 'area') { S.rect = false; S.fill = false; S.deduct = false; }
    if (c.type !== 'count') S.find = false;
    setTool('draw');
    renderConditions(); refreshToolbar();
    setStatus(hintFor(c));
  }
  function hintFor(c) {
    if (!S.project.scales[S.page]) return 'No scale is set for this page yet. Set it first, or the quantities stay blank.';
    if (c.type === 'count' && S.find) return 'Draw a box around one symbol: click two opposite corners, just outside it.';
    if (c.type === 'count') return `Click each ${c.name.toLowerCase().replace(/s$/, '')} to count it.`;
    if (c.type === 'length') return 'Click along the run. Enter or a double-click finishes, Esc cancels, Backspace removes the last point.';
    if (S.fill) return 'Click inside a room. Check the outline: a doorway with no line across it lets the area spill out.';
    return S.rect ? 'Click two opposite corners.' : 'Click each corner. Enter, a double-click or the first point closes the shape.';
  }
  function updateCursorClass() {
    const v = els.viewport;
    v.classList.toggle('pan', S.tool === 'pan' || S.spaceDown);
    v.classList.toggle('draw', S.tool === 'draw');
    v.classList.toggle('calib', S.tool === 'calibrate');
  }

  function finishDraft() {
    const d = S.draft; if (!d || d.find) return;
    const need = d.kind === 'area' ? 3 : 2;
    if (d.pts.length < need) { setStatus(d.kind === 'area' ? 'An area needs at least three points.' : 'A length needs at least two points.'); return; }
    addItem({ cond: d.cond, page: S.page, pts: d.pts, deduct: d.deduct });
    S.draft = null; drawOverlay();
  }
  /** One click: render the page at a fixed resolution (not the zoom, so the same click always gives the same area). */
  let fillCache = null;
  async function raster(page) {
    if (!fillCache || fillCache.pdf !== S.pdf || fillCache.page !== page) {
      const pg = await S.pdf.getPage(page);
      const size = pg.getViewport({ scale: 1 });
      const scale = Math.min(4, 3000 / Math.max(size.width, size.height));
      const cv = document.createElement('canvas');
      cv.width = Math.round(size.width * scale); cv.height = Math.round(size.height * scale);
      const ctx = cv.getContext('2d', { willReadFrequently: true });
      ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, cv.width, cv.height);
      await pg.render({ canvasContext: ctx, viewport: pg.getViewport({ scale }) }).promise;
      fillCache = { pdf: S.pdf, page, scale, w: cv.width, h: cv.height, data: ctx.getImageData(0, 0, cv.width, cv.height).data };
    }
    return S.page === page ? fillCache : null;
  }

  /** Count every symbol like the one inside the box, as one step that Undo takes back. */
  async function findLike(c, p, q) {
    const page = S.page;
    setStatus('Looking for symbols like that one…');
    const f = await raster(page);
    if (!f) return;
    await new Promise((r) => setTimeout(r, 30)); // let the message show before the search holds the page
    const box = { x: Math.min(p[0], q[0]) * f.scale, y: Math.min(p[1], q[1]) * f.scale, w: Math.abs(q[0] - p[0]) * f.scale, h: Math.abs(q[1] - p[1]) * f.scale };
    const r = window.TakeoffMatch.findSymbol(f.data, f.w, f.h, box);
    if (r.error) { setStatus({ empty: 'There is nothing drawn in that box.', small: 'That box is too small. Draw it around the whole symbol.', big: 'That box is too big. Draw it tightly around one symbol.' }[r.error]); return; }
    const near = Math.min(box.w, box.h) / f.scale;
    const fresh = r.matches.map((m) => [m.x / f.scale, m.y / f.scale])
      .filter((pt) => !S.project.items.some((i) => i.page === page && i.cond === c.id && G.dist(i.pts[0], pt) < near));
    if (!fresh.length) { setStatus('Every match is already counted.'); return; }
    commit();
    for (const pt of fresh) { const item = { id: uid(), cond: c.id, page, pts: [pt], deduct: false, src: { type: 'matched symbol' } }; S.project.items.push(item); S.fresh.add(item.id); }
    changed();
    setStatus(`Marked ${fresh.length}. Check each marker: delete wrong ones, click any it missed, or Undo them all.`);
  }

  async function fillAt(c, pt) {
    const page = S.page, deduct = S.deduct;
    const f = await raster(page);
    if (!f) return;
    // breaks in a dashed line are a few pixels at this size; a doorway is far wider and stays open
    const gap = Math.max(3, Math.min(8, Math.round(Math.max(f.w, f.h) / 350)));
    const r = window.TakeoffFill.traceRegion(f.data, f.w, f.h, pt[0] * f.scale, pt[1] * f.scale, 200, gap);
    if (r.error) {
      setStatus({ line: 'That click landed on a line. Click in open space inside the room.', open: 'That space is open to the edge of the sheet (a gap or a doorway), so there is no area to take. Draw it by corners.', small: 'That space is too small to measure this way. Draw it by corners.' }[r.error]);
      return;
    }
    const pts = r.points.map(([x, y]) => [x / f.scale, y / f.scale]);
    // never count the same floor twice: a leak can return a room that is already measured
    const twice = S.project.items.some((i) => i.page === page && i.cond === c.id && !!i.deduct === !!deduct
      && (G.pointInPolygon(pt, i.pts) || G.pointInPolygon(G.interiorPoint(i.pts), pts)));
    if (twice) { setStatus('That overlaps an area already measured, so nothing was added. A gap may have let it spill: draw this room by corners.'); return; }
    addItem({ cond: c.id, page, pts, deduct, src: { type: 'one-click fill' } });
    setStatus('Measured to the inside of the lines. Check the outline; Undo removes it.');
  }
  function addItem(it) {
    commit();
    const item = { id: uid(), cond: it.cond, page: it.page, pts: it.pts.map((p) => [p[0], p[1]]), deduct: !!it.deduct };
    if (it.src) item.src = it.src;
    S.project.items.push(item);
    S.fresh.add(item.id);
    changed();
    return item;
  }

  function hitTest(p) {
    const r = 9 / S.zoom;
    let best = null, bd = Infinity;
    for (const it of pageItems()) {
      const c = condById(it.cond); if (!c) continue;
      let d;
      if (c.type === 'count') d = G.dist(p, it.pts[0]);
      else if (c.type === 'length') d = G.distanceToPath(p, it.pts, false);
      else d = G.pointInPolygon(p, it.pts) ? Math.min(G.distanceToPath(p, it.pts, true), r * 0.9) : G.distanceToPath(p, it.pts, true);
      if (d <= r && d < bd) { bd = d; best = it; }
    }
    return best;
  }

  function onPointerDown(e) {
    if (!S.pdf) return;
    const mid = e.button === 1;
    if (mid || S.tool === 'pan' || S.spaceDown) { startPan(e); return; }
    if (e.button !== 0) return;
    const inStage = els.stage.contains(e.target);
    if (!inStage) return;
    if (S.tool === 'calibrate') {
      const p = resolvePoint(e, S.calib && S.calib.pts[0]);
      S.calib = S.calib || { pts: [], cursor: null };
      S.calib.pts.push(p);
      if (S.calib.pts.length === 2) openCalibrate();
      drawOverlay();
      return;
    }
    if (S.tool === 'draw') {
      const c = condById(S.cond); if (!c) return;
      if (!S.project.scales[S.page]) { setStatus('Set the scale for this page first. Pick one from the list or calibrate on a known distance.'); flashScale(); return; }
      if (c.type === 'count' && S.find) {
        const at = toPage(e);
        if (!S.draft) S.draft = { cond: c.id, kind: 'area', pts: [at], cursor: at, deduct: false, rect: true, find: true };
        else { const first = S.draft.pts[0]; S.draft = null; findLike(c, first, at); }
        drawOverlay(); return;
      }
      if (c.type === 'count') { addItem({ cond: c.id, page: S.page, pts: [toPage(e)], deduct: false }); return; }
      if (c.type === 'area' && S.fill) { fillAt(c, toPage(e)); return; }
      const d = S.draft || (S.draft = { cond: c.id, kind: c.type, pts: [], cursor: null, deduct: c.type === 'area' && S.deduct, rect: c.type === 'area' && S.rect });
      const last = d.pts[d.pts.length - 1];
      const p = resolvePoint(e, d.rect ? null : last);
      if (d.rect) {
        if (!d.pts.length) { d.pts = [p]; d.cursor = p; }
        else { d.pts = G.rectFromCorners(d.pts[0], p); finishDraft(); }
        drawOverlay(); return;
      }
      if (d.kind === 'area' && d.pts.length >= 3 && G.dist(p, d.pts[0]) <= 10 / S.zoom) { finishDraft(); return; }
      if (last && G.dist(p, last) < 0.5 / S.zoom) return;
      d.pts.push(p); (d.adds = d.adds || []).push(performance.now()); drawOverlay();
      return;
    }
    // select: drag a point of the selected shape, or the shape itself; Alt-click a point removes it
    if (startEdit(e)) return;
    const hit = hitTest(toPage(e));
    S.selected = hit ? hit.id : null;
    drawOverlay(); renderResults();
    if (hit) { const c = condById(hit.cond); setStatus(`${c.name}: ${Q.formatQty(Q.itemQty(S.project, hit, c), units()[c.type])}${hit.deduct ? ' (deduction)' : ''}. Drag it or its points; Delete removes it.`); startEdit(e); }
  }

  const selectedItem = () => S.project.items.find((i) => i.id === S.selected && i.page === S.page);
  const minPoints = (type) => (type === 'area' ? 3 : type === 'length' ? 2 : 1);
  function vertexAt(item, p) {
    let best = -1, bd = 8 / S.zoom;
    item.pts.forEach((q, i) => { const d = G.dist(p, q); if (d <= bd) { bd = d; best = i; } });
    return best;
  }
  function startEdit(e) {
    const it = selectedItem(); if (!it) return false;
    const c = condById(it.cond), p = toPage(e), v = vertexAt(it, p);
    if (v >= 0 && e.altKey) {
      if (c.type === 'count' || it.pts.length <= minPoints(c.type)) { setStatus('That shape needs all its points. Press Delete to remove the whole measurement.'); return true; }
      commit(); it.pts.splice(v, 1); changed(); return true;
    }
    const body = v < 0 && (c.type === 'count' ? G.dist(p, it.pts[0]) <= 10 / S.zoom
      : c.type === 'area' ? G.pointInPolygon(p, it.pts) || G.distanceToPath(p, it.pts, true) <= 6 / S.zoom
        : G.distanceToPath(p, it.pts, false) <= 6 / S.zoom);
    if (v < 0 && !body) return false;
    S.edit = { id: it.id, vertex: v, from: p, orig: it.pts.map((q) => q.slice()), moved: false, before: JSON.stringify(S.project), pointer: e.pointerId };
    els.viewport.setPointerCapture(e.pointerId);
    return true;
  }
  function onEditMove(e) {
    const ed = S.edit; if (!ed) return;
    const it = S.project.items.find((i) => i.id === ed.id); if (!it) return;
    let p = toPage(e);
    if (!ed.moved && G.dist(p, ed.from) * S.zoom < 3) return; // a click, not a drag
    ed.moved = true;
    if (ed.vertex >= 0) {
      if (S.snap) {
        const others = []; for (const o of pageItems()) o.pts.forEach((q, i) => { if (!(o.id === it.id && i === ed.vertex)) others.push(q); });
        p = G.snapPoint(p, others, 10 / S.zoom).pt;
      }
      it.pts[ed.vertex] = [p[0], p[1]];
    } else it.pts = ed.orig.map((q) => [q[0] + p[0] - ed.from[0], q[1] + p[1] - ed.from[1]]);
    drawOverlay(); renderResults();
  }
  function endEdit() {
    const ed = S.edit; if (!ed) return;
    S.edit = null;
    try { els.viewport.releasePointerCapture(ed.pointer); } catch (x) { /* ignore */ }
    if (!ed.moved) return;
    S.undo.push(ed.before); S.redo.length = 0; // one undo step for the whole drag
    changed();
  }
  function insertPoint(e) {
    const it = selectedItem(); if (!it) return;
    const c = condById(it.cond); if (c.type === 'count') return;
    const p = toPage(e), edge = G.nearestEdge(p, it.pts, c.type === 'area');
    if (edge.dist > 8 / S.zoom || vertexAt(it, p) >= 0) return;
    commit(); it.pts.splice(edge.index, 0, [p[0], p[1]]); changed();
    setStatus('Point added. Drag it into place.');
  }

  function onPointerMove(e) {
    if (S.panning) return;
    if (!S.pdf || !els.stage.contains(e.target)) { S.hover = null; return; }
    const from = S.draft && !S.draft.rect ? S.draft.pts[S.draft.pts.length - 1] : S.calib ? S.calib.pts[0] : null;
    const p = S.tool === 'draw' || S.tool === 'calibrate' ? resolvePoint(e, from) : toPage(e);
    S.cursor = p;
    S.hover = { pt: p, snapped: S.snap && (S.tool === 'draw' || S.tool === 'calibrate') && snapCandidates().some((c) => G.dist(c, p) < 1e-6) };
    if (S.draft) S.draft.cursor = p;
    if (S.calib) S.calib.cursor = p;
    liveReadout();
    if (S.tool === 'draw' || S.tool === 'calibrate') drawDraft();
  }
  function liveReadout() {
    const d = S.draft, k = Q.unitsPerPoint(S.project, S.page);
    if (!S.cursor) return;
    if (!d || k == null) { if (S.calib && S.calib.pts.length === 1 && S.cursor) setStatus(`Distance ${(G.dist(S.calib.pts[0], S.cursor)).toFixed(1)} pt on the sheet. Click the second point.`); return; }
    const pts = d.pts.concat([d.cursor || S.cursor]), u = units();
    if (d.kind === 'length') setStatus(`Length so far ${Q.formatQty(G.polylineLength(pts) * k, u.length)}. Enter finishes.`);
    else if (d.rect && d.pts.length === 1) { const r = G.rectFromCorners(d.pts[0], d.cursor || S.cursor); setStatus(`${Q.formatQty(G.polylineLength([r[0], r[1]]) * k, u.length)} × ${Q.formatQty(G.polylineLength([r[1], r[2]]) * k, u.length)} = ${Q.formatQty(G.polygonArea(r) * k * k, u.area)}`); }
    else setStatus(`Area so far ${Q.formatQty(G.polygonArea(pts) * k * k, u.area)}${d.deduct ? ' (deduction)' : ''}. Enter finishes.`);
  }

  function startPan(e) {
    e.preventDefault();
    const v = els.viewport; S.panning = { x: e.clientX, y: e.clientY, l: v.scrollLeft, t: v.scrollTop };
    v.classList.add('panning'); v.setPointerCapture(e.pointerId);
  }
  function onPanMove(e) {
    if (!S.panning) return;
    els.viewport.scrollLeft = S.panning.l - (e.clientX - S.panning.x);
    els.viewport.scrollTop = S.panning.t - (e.clientY - S.panning.y);
  }
  function endPan(e) { if (!S.panning) return; S.panning = null; els.viewport.classList.remove('panning'); try { els.viewport.releasePointerCapture(e.pointerId); } catch (x) { /* ignore */ } }

  function onDblClick(e) {
    if (S.tool === 'select') { insertPoint(e); return; }
    if (S.tool !== 'draw' || !S.draft || S.draft.rect) return;
    // a double-click is two clicks: when both added a point (the mouse moved a hair between them), drop the second
    const a = S.draft.adds || [], p = S.draft.pts, n = p.length;
    if (n > 2 && a.length > 1 && a[a.length - 1] - a[a.length - 2] < 500 && G.dist(p[n - 1], p[n - 2]) * S.zoom <= 6) p.pop();
    finishDraft();
  }

  // zoom
  function setZoom(z, anchor) {
    z = clamp(z, 0.1, 8);
    const v = els.viewport, r = v.getBoundingClientRect();
    const ax = (anchor ? anchor.clientX : r.left + r.width / 2) - r.left, ay = (anchor ? anchor.clientY : r.top + r.height / 2) - r.top;
    const px = (v.scrollLeft + ax - els.stage.offsetLeft) / S.zoom, py = (v.scrollTop + ay - els.stage.offsetTop) / S.zoom;
    S.zoom = z; layoutStage();
    v.scrollLeft = px * z + els.stage.offsetLeft - ax; v.scrollTop = py * z + els.stage.offsetTop - ay;
    drawOverlay(); scheduleRender();
  }
  const fit = () => { setZoom((els.viewport.clientWidth - 34) / S.pageSize.w); els.viewport.scrollLeft = 0; };

  function onWheel(e) {
    if (!(e.ctrlKey || e.metaKey)) return;
    e.preventDefault();
    setZoom(S.zoom * Math.exp(-e.deltaY * 0.01), e);
  }

  function onKey(e) {
    const t = e.target;
    if (t && (t.tagName === 'INPUT' || t.tagName === 'SELECT' || t.tagName === 'TEXTAREA' || t.closest('dialog'))) return;
    if (!S.pdf) return;
    const mod = e.metaKey || e.ctrlKey, key = e.key;
    if (t && t.tagName === 'BUTTON' && (key === ' ' || key === 'Enter')) return;
    if (mod && key.toLowerCase() === 'z') { e.preventDefault(); e.shiftKey ? redo() : undo(); return; }
    if (mod && key.toLowerCase() === 'y') { e.preventDefault(); redo(); return; }
    if (mod) return;
    if (key === ' ') { if (!S.spaceDown) { S.spaceDown = true; updateCursorClass(); } e.preventDefault(); return; }
    switch (key) {
      case 'Escape': if (S.draft || S.calib) { S.draft = null; S.calib = null; drawOverlay(); } else { S.selected = null; setTool('select'); S.cond = null; renderConditions(); } break;
      case 'Enter': finishDraft(); break;
      case 'Backspace': case 'Delete':
        if (S.draft && S.draft.pts.length) { S.draft.pts.pop(); if (!S.draft.pts.length) S.draft = null; drawOverlay(); }
        else if (S.selected) deleteSelected();
        e.preventDefault(); break;
      case 'v': case 'V': setTool('select'); break;
      case 'h': case 'H': setTool('pan'); break;
      case 'r': case 'R': toggle('rect'); break;
      case 'f': case 'F': toggle('fill'); break;
      case 'm': case 'M': toggle('find'); break;
      case 'd': case 'D': toggle('deduct'); break;
      case 's': case 'S': toggle('snap'); break;
      case 'l': case 'L': toggle('labels'); break;
      case '+': case '=': setZoom(S.zoom * 1.25); break;
      case '-': case '_': setZoom(S.zoom / 1.25); break;
      case '0': fit(); break;
      case 'PageDown': if (S.page < S.numPages) goto(S.page + 1); e.preventDefault(); break;
      case 'PageUp': if (S.page > 1) goto(S.page - 1); e.preventDefault(); break;
      default: break;
    }
  }
  function onKeyUp(e) { if (e.key === ' ') { S.spaceDown = false; updateCursorClass(); } }
  function toggle(name) {
    if (name === 'find') { const c = condById(S.cond); if (!c || c.type !== 'count') { setStatus('Find similar applies to count conditions, such as doors. Pick one first.'); return; } S[name] = !S[name]; S.draft = null; refreshToolbar(); drawOverlay(); setStatus(hintFor(c)); return; }
    if (name === 'rect' || name === 'fill' || name === 'deduct') { const c = condById(S.cond); if (!c || c.type !== 'area') { setStatus('Rectangle and Deduct apply to area conditions. Pick one first.'); return; } }
    S[name] = !S[name];
    if (name === 'fill' && S.fill) S.rect = false;
    if (name === 'rect' && S.rect) S.fill = false;
    const areaTool = name === 'rect' || name === 'fill' || name === 'deduct';
    if (areaTool) S.draft = null;
    refreshToolbar(); drawOverlay();
    if (areaTool) { const c = condById(S.cond); if (c) setStatus(S.deduct ? 'Deduction mode: the next area is subtracted (an opening, a stair, a void).' : hintFor(c)); }
  }
  function deleteSelected() {
    if (!S.selected) return;
    commit(); S.project.items = S.project.items.filter((i) => i.id !== S.selected); S.selected = null; changed(); setStatus('Measurement removed. Undo brings it back.');
  }

  // ── panels ──────────────────────────────────────────────────────────────────────────────────────────────────────────
  let lastMsg = '';
  function setStatus(m) {
    m = m || '';
    const fresh = m.slice(0, 10) !== lastMsg.slice(0, 10); // live readouts share a prefix: only a new message animates in
    lastMsg = m; els.msg.textContent = m;
    if (fresh && m) { els.msg.classList.remove('flash'); void els.msg.offsetWidth; els.msg.classList.add('flash'); }
  }
  function setRight() {
    const s = S.project.scales[S.page];
    els.right.textContent = (s ? 'Scale ' + SC.describe(s) : 'No scale') + ' · saved in this browser';
  }
  function flashScale() { const c = $('#scale-card'); c.animate([{ boxShadow: '0 0 0 0 rgba(255,159,10,.0)' }, { boxShadow: '0 0 0 4px rgba(255,159,10,.7)' }, { boxShadow: '0 0 0 0 rgba(255,159,10,0)' }], { duration: 900 }); }

  function refreshToolbar() {
    const set = (id, on) => { $(id).setAttribute('aria-pressed', on ? 'true' : 'false'); };
    set('#t-select', S.tool === 'select'); set('#t-pan', S.tool === 'pan');
    set('#t-rect', S.rect); set('#t-fill', S.fill); set('#t-find', S.find); set('#t-deduct', S.deduct); set('#t-snap', S.snap); set('#t-labels', S.labels);
    const area = (condById(S.cond) || {}).type === 'area';
    $('#t-rect').disabled = !area; $('#t-fill').disabled = !area; $('#t-find').disabled = (condById(S.cond) || {}).type !== 'count'; $('#t-deduct').disabled = !area;
    $('#t-undo').disabled = !S.undo.length; $('#t-redo').disabled = !S.redo.length;
    $('#p-val').textContent = `${S.page} / ${S.numPages}`;
    $('#p-prev').disabled = S.page <= 1; $('#p-next').disabled = S.page >= S.numPages;
    $('#scope-page').setAttribute('aria-pressed', S.scope === 'page'); $('#scope-all').setAttribute('aria-pressed', S.scope === 'all');
    $('.seg').dataset.pos = S.scope === 'page' ? '0' : '1';
    $('.float.pager').hidden = S.numPages <= 1;
    els.zval.textContent = Math.round(S.zoom * 100) + '%';
  }

  function renderScaleCard() {
    $('#scale-page').textContent = S.numPages > 1 ? `· page ${S.page} of ${S.numPages}` : '';
    const sel = els.preset, cur = S.project.scales[S.page];
    sel.replaceChildren(h('option', { value: '' }, cur ? 'Change scale…' : 'Choose a scale…'));
    const order = S.project.units === 'metric' ? [2, 0, 1] : [0, 1, 2];
    for (const gi of order) {
      const grp = SC.PRESETS[gi];
      sel.append(h('optgroup', { label: grp.group }, grp.items.map((it, i) => h('option', { value: `${gi}:${i}` }, it.label))));
    }
    const box = $('#scale-note'); box.replaceChildren();
    const det = S.detected[S.page];
    const chips = $('#scale-detected'); chips.replaceChildren();
    if (det && det.scales.length) {
      chips.append(h('span', { class: 'note', style: 'width:100%;margin:2px 0' }, 'Stated on this sheet:'));
      for (const s of det.scales.slice(0, 5)) chips.append(h('button', { class: 'chip', type: 'button', title: 'Use this scale', onclick: () => setScale(S.page, { mPerPt: s.mPerPt, label: s.label, source: 'detected' }, els.scaleAll.checked) }, s.label));
    }
    const sheet = `${(S.pageSize.w / 72).toFixed(1)} × ${(S.pageSize.h / 72).toFixed(1)} in sheet`;
    if (cur) {
      box.append(h('div', { class: 'scale-now' }, h('span', null, cur.label || SC.describe(cur)), h('span', { class: 'badge' }, cur.source || 'set')));
      box.append(h('p', { class: 'note' }, `${sheet}. Verify with a known dimension before you trust the quantities.`));
    } else {
      box.append(h('div', { class: 'warn-box' }, 'No scale yet. Quantities stay blank until you set one.'));
      box.append(h('p', { class: 'note' }, sheet + '.'));
    }
    if (det && det.notToScale) box.append(h('div', { class: 'warn-box' }, 'This sheet says "not to scale" somewhere. Calibrate on a known dimension.'));
  }

  function renderConditions() {
    const ul = els.conds; ul.replaceChildren();
    for (const c of S.project.conditions) {
      const li = h('li', { class: 'cond-wrap' },
        h('button', { class: 'cond', type: 'button', 'aria-pressed': S.cond === c.id ? 'true' : 'false', onclick: () => armCondition(c.id) },
          h('span', { class: 'sw', style: `background:${c.color}` }), h('span', { class: 'nm' }, c.name), h('span', { class: 'ty' }, c.type === 'length' ? units().length : c.type === 'area' ? units().area : 'EA')),
        h('button', { class: 'ed', type: 'button', 'aria-label': 'Edit ' + c.name, title: 'Edit', onclick: (ev) => { ev.stopPropagation(); editCondition(c.id); } }, '✎'));
      ul.append(li);
    }
  }

  const reduceMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  function qtyParts(q, unit) { const t = Q.formatQty(q, unit), i = t.lastIndexOf(' '); return { num: t.slice(0, i), unit: t.slice(i + 1) }; }
  function tween(node, from, to, unit) {
    if (from == null || from === to || reduceMotion()) return;
    const t0 = performance.now(), D = 460;
    const step = (t) => { const k = Math.min(1, (t - t0) / D), e = 1 - Math.pow(1 - k, 3); node.textContent = qtyParts(from + (to - from) * e, unit).num; if (k < 1 && node.isConnected) requestAnimationFrame(step); };
    requestAnimationFrame(step);
  }
  function qtyCell(id, r, next, prev) {
    const cell = h('div', { class: 'qty' });
    if (r.items || r.cond.type === 'count') {
      const parts = qtyParts(r.net, r.unit), n = h('span', { class: 'num' }, parts.num);
      cell.append(n, h('span', { class: 'unit' }, parts.unit));
      tween(n, prev[id], r.net, r.unit);
    } else cell.append(h('span', { class: 'num' }, '—'));
    next[id] = r.net;
    return cell;
  }
  const money = (n) => (n || n === 0 ? '$' + Math.round(n).toLocaleString('en-US') : '');
  function renderResults() {
    const box = els.results; box.replaceChildren();
    const rows = Q.summarize(S.project, S.scope === 'page' ? S.page : null);
    const wrap = h('div', { class: 'res' });
    const key = S.scope + ':' + S.page, prev = S.resKey === key ? S.prevNet : {}, next = {};
    let unscaled = 0;
    for (const r of rows) {
      const c = r.cond; unscaled += r.unscaled;
      const sub = [];
      if (!r.items) { /* nothing measured yet: no working to show */ } else {
      if (c.type === 'area' && r.deduct > 0) sub.push(h('span', null, `${Q.formatQty(r.gross, r.unit)} − ${Q.formatQty(r.deduct, r.unit)} deducted`));
      if (r.slope) sub.push(h('span', null, r.slope.note));
      if (r.derived) sub.push(h('span', null, `${r.derived.note} = `, h('b', null, Q.formatQty(r.derived.qty, r.derived.unit))));
      if (Number(c.waste) > 0 && r.net > 0) sub.push(h('span', null, `+${c.waste}% waste = `, h('b', null, Q.formatQty(r.billable.qty, r.billable.unit))));
      if (c.cost && r.net > 0) sub.push(h('span', null, `${money(c.cost)} per ${r.billable.unit} = `, h('b', null, money(r.cost))));
      }
      const row = h('div', { class: 'res-row' + (r.items ? '' : ' none') },
        h('div', { class: 'nm' }, h('span', { class: 'sw', style: `background:${c.color}` }), h('span', null, c.name)),
        qtyCell(c.id, r, next, prev),
        sub.length ? h('div', { class: 'sub' }, sub.flatMap((s, i) => (i ? [' · ', s] : [s]))) : null);
      wrap.append(row);
    }
    S.prevNet = next; S.resKey = key;
    const tc = Q.totalCost(rows);
    if (tc > 0) wrap.append(h('div', { class: 'res-total' }, h('span', null, 'Total cost'), h('span', null, money(tc))));
    box.append(wrap);
    if (unscaled) box.append(h('p', { class: 'res-warn' }, `${unscaled} measurement${unscaled === 1 ? ' is' : 's are'} on a page with no scale and not counted.`));
  }

  function refreshAll() { refreshToolbar(); renderScaleCard(); renderConditions(); renderResults(); setRight(); drawOverlay(); }

  // ── condition editor ────────────────────────────────────────────────────────────────────────────────────────────────
  let editing = null, pickedColor = PALETTE[0];
  function editCondition(id) {
    const c = id ? condById(id) : { id: null, name: '', type: 'length', color: PALETTE[S.project.conditions.length % PALETTE.length], height: null, depth: null, waste: 0, cost: 0 };
    editing = c.id; pickedColor = c.color;
    const f = $('#form-cond'), u = units(), metric = S.project.units === 'metric';
    $('#cond-title').textContent = id ? 'Edit condition' : 'New condition';
    $('#c-name').value = c.name; $('#c-height').value = c.height ?? ''; $('#c-depth').value = c.depth ?? ''; $('#c-waste').value = c.waste || 0; $('#c-cost').value = c.cost || '';
    $('#c-slope-t').textContent = metric ? 'Slope' : 'Pitch'; $('#c-slope-u').textContent = metric ? 'degrees' : 'rise in 12';
    $('#c-slope').value = c.slope ? +(metric ? c.slope : Q.pitchFromDeg(c.slope)).toFixed(2) : '';
    f.querySelectorAll('input[name=c-type]').forEach((r) => { r.checked = r.value === c.type; });
    $('#c-height-u').textContent = metric ? 'm' : 'ft'; $('#c-depth-u').textContent = metric ? 'mm' : 'in';
    $('#c-delete').hidden = !id;
    $('#c-colors').replaceChildren(...PALETTE.map((col) => h('button', { type: 'button', style: `background:${col}`, 'aria-label': col, 'aria-pressed': col === pickedColor ? 'true' : 'false', onclick: (ev) => { pickedColor = col; $('#c-colors').querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', b === ev.currentTarget ? 'true' : 'false')); } })));
    syncCondForm();
    $('#dlg-cond').showModal();
    $('#c-name').focus();
    void u;
  }
  function syncCondForm() {
    const type = ($('#form-cond input[name=c-type]:checked') || {}).value || 'length';
    $('#c-height-l').hidden = type !== 'length'; $('#c-depth-l').hidden = type !== 'area'; $('#c-slope-l').hidden = type !== 'area';
    const u = units(), metric = S.project.units === 'metric';
    $('#c-cost-u').textContent = type === 'count' ? 'per each' : type === 'length' ? `per ${u.area} of wall (or per ${u.length} with no height)` : `per ${u.area} (or per ${u.volume} with a depth)`;
    $('#c-help').textContent = type === 'length' ? `Add a height to also get wall area (${u.area}). Waste and cost apply to that area, or to the length when there is no height.`
      : type === 'area' ? `For a roof or ramp, set the ${metric ? 'slope' : 'pitch'}: the plan area is multiplied up to the sloped surface. Add a depth (${metric ? 'mm' : 'inches'}) to also get volume (${u.volume}). Deductions (openings, voids) are subtracted from the area.`
      : 'Each click is one. Waste and cost apply to the count.';
  }
  function saveCondition(ev) {
    ev.preventDefault();
    const type = $('#form-cond input[name=c-type]:checked').value;
    const num = (id) => { const v = parseFloat($(id).value); return Number.isFinite(v) && v >= 0 ? v : null; };
    const next = { id: editing || uid(), name: $('#c-name').value.trim() || 'Untitled', type, color: pickedColor, height: type === 'length' ? num('#c-height') : null, depth: type === 'area' ? num('#c-depth') : null, slope: type === 'area' && num('#c-slope') ? (S.project.units === 'metric' ? Math.min(84, num('#c-slope')) : Q.degFromPitch(num('#c-slope'))) : 0, waste: num('#c-waste') || 0, cost: num('#c-cost') || 0 };
    commit();
    const i = S.project.conditions.findIndex((c) => c.id === next.id);
    if (i >= 0) {
      if (S.project.conditions[i].type !== type) S.project.items = S.project.items.filter((it) => it.cond !== next.id); // a different kind of measurement cannot reuse the old shapes
      S.project.conditions[i] = next;
    } else S.project.conditions.push(next);
    $('#dlg-cond').close(); changed();
    if (!editing) armCondition(next.id);
  }
  function deleteCondition() {
    const c = condById(editing); if (!c) return;
    const n = S.project.items.filter((i) => i.cond === c.id).length;
    if (n && !confirm(`Delete "${c.name}" and its ${n} measurement${n === 1 ? '' : 's'}? Undo brings them back.`)) return;
    commit();
    S.project.conditions = S.project.conditions.filter((x) => x.id !== c.id); S.project.items = S.project.items.filter((i) => i.cond !== c.id);
    if (S.cond === c.id) { S.cond = null; setTool('select'); }
    $('#dlg-cond').close(); changed();
  }

  // ── calibrate ───────────────────────────────────────────────────────────────────────────────────────────────────────
  function openCalibrate() {
    const input = $('#k-dist'); input.value = ''; $('#k-preview').textContent = 'Type the distance. Feet and inches (12\'-6"), decimals, or metric (3.2m, 450mm).';
    $('#dlg-calib').showModal(); input.focus();
  }
  function calibPreview() {
    const m = SC.parseLength($('#k-dist').value, S.project.units === 'metric' ? 'm' : 'ft');
    const pts = S.calib && S.calib.pts.length === 2 ? G.dist(S.calib.pts[0], S.calib.pts[1]) : 0;
    if (!Number.isFinite(m) || m <= 0) { $('#k-preview').textContent = $('#k-dist').value ? 'Not a distance I can read. Try 12\'-6", 12.5 or 3.2m.' : $('#k-preview').textContent; return; }
    const mpp = SC.fromCalibration(pts, m);
    const ftPerIn = (mpp * 72) / SC.M_PER_FT;
    $('#k-preview').textContent = `${(m / SC.M_PER_FT).toFixed(2)} ft (${m.toFixed(3)} m) over ${(pts / 72).toFixed(2)} in of sheet, about 1 in = ${ftPerIn.toFixed(2)} ft.`;
  }
  function applyCalibration(ev) {
    ev.preventDefault();
    const m = SC.parseLength($('#k-dist').value, S.project.units === 'metric' ? 'm' : 'ft');
    const pts = S.calib && S.calib.pts.length === 2 ? G.dist(S.calib.pts[0], S.calib.pts[1]) : 0;
    const mpp = SC.fromCalibration(pts, m);
    if (!Number.isFinite(mpp)) { calibPreview(); return; }
    const label = S.project.units === 'metric' ? `calibrated: ${(m).toFixed(3)} m` : `calibrated: ${(m / SC.M_PER_FT).toFixed(2)} ft`;
    $('#dlg-calib').close();
    S.calib = null;
    setScale(S.page, { mPerPt: mpp, label, source: 'calibrated' }, els.scaleAll.checked);
    setTool('select');
    setStatus('Scale set from your measurement. Measure another known dimension to check it.');
  }

  // ── files ───────────────────────────────────────────────────────────────────────────────────────────────────────────
  function download(name, blob) {
    const a = h('a', { href: URL.createObjectURL(blob), download: name });
    document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  }
  const baseName = () => (S.fp ? S.fp.name.replace(/\.pdf$/i, '') : 'takeoff');
  function saveProject() {
    if (!S.pdf) { setStatus('Open a PDF first.'); return; }
    download(baseName() + '.takeoff.json', new Blob([JSON.stringify(P.envelope(S.project, S.fp), null, 1)], { type: 'application/json' }));
    setStatus('Saved. Keep the .takeoff.json next to the PDF; Load restores the measurements.');
  }
  async function loadProject(file) {
    try {
      const j = JSON.parse(await file.text());
      const p = cleanProject(j.project || j);
      if (!S.pdf) { setStatus('Open the PDF first, then load its measurements.'); return; }
      const fp = j.fingerprint;
      if (fp && (fp.size !== S.fp.size || fp.pages !== S.fp.pages) && !confirm(`These measurements were made on "${fp.name}" (${fp.pages} pages). Load them onto "${S.fp.name}" anyway?`)) return;
      commit(); S.project = p; S.cond = null; S.selected = null; els.units.value = p.units; changed();
      setStatus(`Loaded ${p.items.length} measurement${p.items.length === 1 ? '' : 's'} and ${p.conditions.length} conditions.`);
    } catch (e) { setStatus(e.message || 'That file could not be loaded.'); }
  }
  function exportXlsx() {
    const bytes = window.TakeoffXlsx.workbook([{ name: 'Summary', rows: Q.summaryRows(S.project, S.scope === 'page' ? S.page : null) }, { name: 'Measurements', rows: Q.detailRows(S.project) }]);
    download(baseName() + '-takeoff.xlsx', new Blob([bytes], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
  }
  function exportSummary() { download(baseName() + '-takeoff-summary.csv', new Blob(['﻿', Q.summaryCsv(S.project, S.scope === 'page' ? S.page : null)], { type: 'text/csv' })); }
  function exportDetail() { download(baseName() + '-takeoff-detail.csv', new Blob(['﻿', Q.detailCsv(S.project)], { type: 'text/csv' })); }
  const AI_PROMPT = 'Below is a construction takeoff I measured in OpenTakeoff. Check it for omissions and mistakes, and tell me what to double-check before I price it. Treat my heights, depths, waste and costs as assumptions.\n\n';
  async function copyText(text, btn, done) {
    let ok = false;
    try { await navigator.clipboard.writeText(text); ok = true; } catch (e) {
      const ta = h('textarea', { style: 'position:fixed;opacity:0' }); ta.value = text; document.body.append(ta); ta.select();
      try { ok = document.execCommand('copy'); } catch (x) { ok = false; } ta.remove();
    }
    setStatus(ok ? done : 'The browser blocked copying.');
    if (btn) { const was = btn.innerHTML; btn.textContent = ok ? 'Copied ✓' : 'Copy failed'; setTimeout(() => { btn.innerHTML = was; }, 1600); }
  }
  const aiText = () => AI_PROMPT + Q.aiSummary(S.project, { name: S.fp ? baseName() : '' });
  async function copyTable() {
    const rows = Q.summarize(S.project, S.scope === 'page' ? S.page : null);
    const tsv = ['Condition\tNet\tUnit\tPriced qty\tPriced unit\tCost'].concat(rows.map((r) => [r.cond.name, +r.net.toFixed(2), r.unit, +r.billable.qty.toFixed(2), r.billable.unit, r.cond.cost ? +r.cost.toFixed(2) : ''].join('\t'))).join('\n');
    try { await navigator.clipboard.writeText(tsv); setStatus('Copied. Paste into Excel or Sheets.'); } catch (e) { setStatus('The browser blocked copying. Use the CSV export.'); }
  }
  async function exportPng() {
    if (!S.pdf) return;
    await renderPage();
    const w = els.canvas.width, hgt = els.canvas.height, zoom = w / S.pageSize.w;
    const svg = sv('svg', { xmlns: SVGNS, width: w, height: hgt, viewBox: `0 0 ${S.pageSize.w} ${S.pageSize.h}` });
    svg.append(buildItems(zoom, { export: true }));
    const url = URL.createObjectURL(new Blob([new XMLSerializer().serializeToString(svg)], { type: 'image/svg+xml' }));
    const img = new Image();
    await new Promise((res, rej) => { img.onload = res; img.onerror = rej; img.src = url; });
    const out = document.createElement('canvas'); out.width = w; out.height = hgt;
    const ctx = out.getContext('2d'); ctx.drawImage(els.canvas, 0, 0); ctx.drawImage(img, 0, 0, w, hgt);
    URL.revokeObjectURL(url);
    out.toBlob((b) => download(`${baseName()}-page-${S.page}.png`, b), 'image/png');
  }

  async function loadSample() {
    try {
      const r = await fetch('samples/sample-plan.pdf');
      if (!r.ok) throw new Error('missing');
      await openPdf(await r.arrayBuffer(), 'sample-plan.pdf');
    } catch (e) { setStatus('Could not load the sample. Serve this folder over http (see the README); browsers block it from file://.'); }
  }

  function changeUnits(u) {
    if (u === S.project.units) return;
    const metric = u === 'metric';
    commit();
    for (const c of S.project.conditions) {
      if (c.height != null) c.height = +(metric ? c.height * 0.3048 : c.height / 0.3048).toFixed(3);
      if (c.depth != null) c.depth = +(metric ? c.depth * 25.4 : c.depth / 25.4).toFixed(2);
    }
    S.project.units = u; changed();
    setStatus(metric ? 'Metric: heights are now in metres and depths in millimetres (converted).' : 'Imperial: heights are now in feet and depths in inches (converted).');
  }

  // ── wiring ──────────────────────────────────────────────────────────────────────────────────────────────────────────
  function init() {
    Object.assign(els, {
      app: $('#app'), empty: $('#empty'), viewport: $('#viewport'), stage: $('#stage'), canvas: $('#pdf'), overlay: $('#overlay'),
      preset: $('#scale-preset'), scaleAll: $('#scale-all'), conds: $('#cond-list'), results: $('#results'), msg: $('#status-msg'), right: $('#status-right'), zval: $('#z-val'), units: $('#units'), drop: $('#drop'),
    });
    const filePdf = $('#file-pdf'), fileJson = $('#file-json');
    const pick = () => filePdf.click();
    $('#btn-open').onclick = pick; $('#empty-open').onclick = pick;
    $('#btn-sample').onclick = loadSample; $('#empty-sample').onclick = loadSample;
    $('#btn-save').onclick = saveProject; $('#btn-load').onclick = () => fileJson.click();
    $('#btn-help').onclick = () => $('#dlg-help').showModal();
    $('#btn-ai').onclick = () => $('#dlg-ai').showModal();
    $('#ai-copy-md').onclick = (e) => copyText(aiText(), e.currentTarget, 'Copied. Paste it into your assistant.');
    $('#btn-ai-copy').onclick = (e) => copyText(aiText(), e.currentTarget, 'Copied for an AI assistant. Paste it into Claude, ChatGPT or any chat.');
    $('#ai-copy-json').onclick = (e) => copyText(JSON.stringify(P.envelope(S.project, S.fp), null, 1), e.currentTarget, 'Copied the project JSON.');
    $('#ai-copy-cmd').onclick = (e) => copyText($('#ai-cmd').textContent, e.currentTarget, 'Copied. Replace the path with where you cloned the repo.');
    filePdf.onchange = async () => { const f = filePdf.files[0]; filePdf.value = ''; if (f) await openPdf(await f.arrayBuffer(), f.name); };
    fileJson.onchange = async () => { const f = fileJson.files[0]; fileJson.value = ''; if (f) await loadProject(f); };
    els.units.onchange = () => changeUnits(els.units.value);

    // drop a PDF (or a saved project) anywhere
    const over = (on) => els.drop.classList.toggle('over', on);
    ['dragenter', 'dragover'].forEach((t) => window.addEventListener(t, (e) => { e.preventDefault(); over(true); }));
    ['dragleave', 'drop'].forEach((t) => window.addEventListener(t, (e) => { e.preventDefault(); over(false); }));
    window.addEventListener('drop', async (e) => {
      const f = e.dataTransfer && e.dataTransfer.files[0]; if (!f) return;
      if (/\.(pdf|dxf)$/i.test(f.name) || f.type === 'application/pdf') await openPdf(await f.arrayBuffer(), f.name);
      else if (/\.json$/i.test(f.name)) await loadProject(f);
    });

    $('#t-select').onclick = () => setTool('select'); $('#t-pan').onclick = () => setTool('pan');
    $('#t-rect').onclick = () => toggle('rect'); $('#t-fill').onclick = () => toggle('fill'); $('#t-find').onclick = () => toggle('find'); $('#t-deduct').onclick = () => toggle('deduct');
    $('#t-snap').onclick = () => toggle('snap'); $('#t-labels').onclick = () => toggle('labels');
    $('#t-undo').onclick = undo; $('#t-redo').onclick = redo;
    $('#z-in').onclick = () => setZoom(S.zoom * 1.25); $('#z-out').onclick = () => setZoom(S.zoom / 1.25); $('#z-fit').onclick = fit;
    $('#p-prev').onclick = () => goto(S.page - 1); $('#p-next').onclick = () => goto(S.page + 1);
    $('#scope-page').onclick = () => { S.scope = 'page'; refreshToolbar(); renderResults(); }; $('#scope-all').onclick = () => { S.scope = 'all'; refreshToolbar(); renderResults(); };

    els.preset.onchange = () => {
      const v = els.preset.value; if (!v) return;
      const [gi, i] = v.split(':').map(Number), it = SC.PRESETS[gi].items[i];
      setScale(S.page, { mPerPt: it.mPerPt, label: it.label, source: 'preset' }, els.scaleAll.checked);
    };
    $('#btn-calibrate').onclick = () => { S.draft = null; S.calib = { pts: [], cursor: null }; setTool('calibrate'); S.calib = { pts: [], cursor: null }; setStatus('Click two points a known distance apart, such as the ends of a dimension string.'); };
    $('#btn-add-cond').onclick = () => editCondition(null);
    $('#btn-xlsx').onclick = exportXlsx; $('#btn-csv').onclick = exportSummary; $('#btn-csv-detail').onclick = exportDetail; $('#btn-copy').onclick = copyTable; $('#btn-png').onclick = exportPng;

    $('#form-cond').addEventListener('submit', saveCondition);
    $('#form-cond').querySelectorAll('input[name=c-type]').forEach((r) => r.addEventListener('change', syncCondForm));
    $('#c-cancel').onclick = () => $('#dlg-cond').close(); $('#c-delete').onclick = deleteCondition;
    $('#form-calib').addEventListener('submit', applyCalibration);
    $('#k-dist').addEventListener('input', calibPreview);
    $('#k-cancel').onclick = () => { $('#dlg-calib').close(); };
    $('#dlg-calib').addEventListener('close', () => { if (S.calib && S.calib.pts.length === 2) { S.calib = null; drawOverlay(); } });

    const v = els.viewport;
    v.addEventListener('pointerdown', onPointerDown);
    v.addEventListener('pointermove', (e) => { onPanMove(e); onEditMove(e); onPointerMove(e); });
    v.addEventListener('pointerup', (e) => { endPan(e); endEdit(); }); v.addEventListener('pointercancel', (e) => { endPan(e); endEdit(); });
    v.addEventListener('pointerleave', () => { S.hover = null; drawDraft(); });
    v.addEventListener('dblclick', onDblClick);
    v.addEventListener('wheel', onWheel, { passive: false });
    v.addEventListener('contextmenu', (e) => { if (S.draft) { e.preventDefault(); finishDraft(); } });
    window.addEventListener('keydown', onKey); window.addEventListener('keyup', onKeyUp);
    window.addEventListener('resize', () => { if (S.pdf) drawOverlay(); });
    window.addEventListener('beforeunload', () => { clearTimeout(saveTimer); autosave(); });

    // a test and scripting hook; it reads state and measures points, nothing more
    window.__takeoff = { S, toScreen, toPage: (e) => toPage(e), summary: () => Q.summarize(S.project, S.scope === 'page' ? S.page : null), ready: () => !!S.pdf && els.canvas.dataset.ready === String(S.page) && !!S.detected[S.page] };
    els.overlay.append(layers.items, layers.draft);
    renderConditions(); refreshToolbar();
  }
  init();
})();
