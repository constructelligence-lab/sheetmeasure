/* From a project (conditions, per-page scales, measurements) to quantities, costs and CSV. Pure functions; no DOM.
 *
 * project = {
 *   units: 'imperial' | 'metric',
 *   conditions: [{ id, name, type: 'length'|'area'|'count', color, height, depth, waste, cost }],
 *   scales: { [page]: { mPerPt, label } },
 *   items: [{ id, cond, page, pts: [[x, y], ...], deduct? }]
 * }
 * Points are in PDF points at 100% zoom. height is in feet (imperial) or metres; depth is in inches (imperial) or millimetres.
 */
(function (root, factory) {
  const G = typeof require === 'function' ? require('./geometry.js') : root.TakeoffGeometry;
  const api = factory(G);
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.TakeoffQuantities = api;
})(typeof self !== 'undefined' ? self : this, function (G) {
  'use strict';

  const M_PER_FT = 0.3048;
  const UNIT = {
    imperial: { length: 'LF', area: 'SF', count: 'EA', volume: 'CY', base: 'ft' },
    metric: { length: 'm', area: 'm²', count: 'EA', volume: 'm³', base: 'm' },
  };

  /** Project length units per PDF point on a page, or null when the page has no scale. */
  function unitsPerPoint(project, page) {
    const s = project.scales && project.scales[page];
    if (!s || !(s.mPerPt > 0)) return null;
    return project.units === 'metric' ? s.mPerPt : s.mPerPt / M_PER_FT;
  }

  /** Plan area to surface area for a slope in degrees. A 6 in 12 roof is 26.565 degrees, factor 1.118. */
  const slopeFactor = (deg) => (+deg > 0 && +deg < 85 ? 1 / Math.cos((+deg * Math.PI) / 180) : 1);
  const degFromPitch = (riseIn12) => (Math.atan(+riseIn12 / 12) * 180) / Math.PI;
  const pitchFromDeg = (deg) => 12 * Math.tan((+deg * Math.PI) / 180);
  const slopeLabel = (project, deg) => (project.units === 'metric' ? `${trim(+deg)}°` : `${trim(pitchFromDeg(deg))} in 12`);

  /** Measured quantity of one item in the condition's own unit (LF/m, SF/m², EA), or null when its page has no scale. */
  function itemQty(project, item, cond) {
    if (cond.type === 'count') return 1;
    const k = unitsPerPoint(project, item.page);
    if (k == null) return null;
    return cond.type === 'length' ? G.polylineLength(item.pts) * k : G.polygonArea(item.pts) * k * k * slopeFactor(cond.slope);
  }

  const num = (v) => (Number.isFinite(+v) ? +v : 0);

  /**
   * One row per condition. pageFilter (a page number) limits the rows to that page.
   * Row: { cond, unit, items, gross, deduct, net, unscaled, derived: {qty, unit, note}|null, billable: {qty, unit}, cost }
   * Deductions apply to area conditions only. net never goes below zero.
   * billable is the quantity that is priced: wall area for a length with a height, volume for an area with a depth, else the net, all plus waste.
   */
  function summarize(project, pageFilter) {
    const u = UNIT[project.units] || UNIT.imperial;
    return project.conditions.map((cond) => {
      let gross = 0, deduct = 0, items = 0, unscaled = 0;
      for (const it of project.items) {
        if (it.cond !== cond.id || (pageFilter && it.page !== pageFilter)) continue;
        const q = itemQty(project, it, cond);
        if (q == null) { unscaled++; continue; }
        items++;
        if (it.deduct && cond.type === 'area') deduct += q; else gross += q;
      }
      const net = Math.max(0, gross - deduct);
      const unit = u[cond.type];
      let derived = null, base = net, baseUnit = unit;
      const height = num(cond.height), depth = num(cond.depth);
      if (cond.type === 'length' && height > 0) {
        derived = { qty: net * height, unit: u.area, note: `${trim(net)} ${unit} × ${trim(height)} ${u.base} high` };
        base = derived.qty; baseUnit = derived.unit;
      } else if (cond.type === 'area' && depth > 0) {
        const vol = project.units === 'metric' ? net * (depth / 1000) : (net * (depth / 12)) / 27;
        derived = { qty: vol, unit: u.volume, note: `${trim(net)} ${unit} × ${trim(depth)} ${project.units === 'metric' ? 'mm' : 'in'} deep` };
        base = vol; baseUnit = u.volume;
      }
      const waste = num(cond.waste);
      const qty = base * (1 + waste / 100);
      const factor = cond.type === 'area' ? slopeFactor(cond.slope) : 1;
      const slope = factor > 1 ? { factor, planNet: net / factor, note: `${trim(net / factor)} ${unit} plan × ${factor.toFixed(3)} (${slopeLabel(project, cond.slope)})` } : null;
      return { cond, unit, items, gross, deduct, net, unscaled, slope, derived, billable: { qty, unit: baseUnit }, cost: qty * num(cond.cost) };
    });
  }

  function trim(n) {
    return (Math.round(n * 100) / 100).toString();
  }

  const totalCost = (rows) => rows.reduce((s, r) => s + r.cost, 0);

  /** CSV field: quote when it holds a comma, quote or line break. */
  const csvField = (v) => {
    const s = v == null ? '' : String(v);
    return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  };
  const csvLine = (a) => a.map(csvField).join(',');
  const round = (n, d) => (Number.isFinite(n) ? Math.round(n * 10 ** d) / 10 ** d : '');

  /** Summary table: a header row then one row per condition. Used by the CSV and the Excel export. */
  function summaryRows(project, pageFilter) {
    const rows = summarize(project, pageFilter);
    const out = [(['Condition', 'Type', 'Items', 'Gross', 'Deductions', 'Net', 'Unit', 'Height or depth', 'Slope factor', 'Derived qty', 'Derived unit', 'Waste %', 'Priced qty', 'Priced unit', 'Unit cost', 'Extended cost'])];
    for (const r of rows) {
      const c = r.cond;
      out.push(([c.name, c.type, r.items, round(r.gross, 2), round(r.deduct, 2), round(r.net, 2), r.unit,
        c.type === 'length' ? c.height || '' : c.type === 'area' ? c.depth || '' : '',
        r.slope ? round(r.slope.factor, 4) : '',
        r.derived ? round(r.derived.qty, 2) : '', r.derived ? r.derived.unit : '', num(c.waste), round(r.billable.qty, 2), r.billable.unit, num(c.cost) || '', num(c.cost) ? round(r.cost, 2) : '']));
    }
    return out;
  }

  const toCsv = (rows) => rows.map(csvLine).join('\r\n') + '\r\n';
  /** Summary CSV: one line per condition. */
  const summaryCsv = (project, pageFilter) => toCsv(summaryRows(project, pageFilter));

  /** Detail CSV: one line per measurement, so a number in the summary can be traced back to the drawing. */
  function detailRows(project) {
    const byId = new Map(project.conditions.map((c) => [c.id, c]));
    const out = [['Item', 'Condition', 'Type', 'Page', 'Deduction', 'Quantity', 'Unit', 'Points', 'Source']];
    const u = UNIT[project.units] || UNIT.imperial;
    project.items.forEach((it, i) => {
      const c = byId.get(it.cond);
      if (!c) return;
      const q = itemQty(project, it, c);
      out.push([i + 1, c.name, c.type, it.page, it.deduct ? 'yes' : '', q == null ? 'no scale' : round(q, 2), u[c.type], it.pts.length,
        !it.src ? 'drawn by hand' : it.src.layer ? `${it.src.type}${it.src.handle ? ' #' + it.src.handle : ''} on layer ${it.src.layer}` : it.src.type]);
    });
    return out;
  }
  const detailCsv = (project) => toCsv(detailRows(project));

  /** Quantity label shown on the drawing, e.g. "42.5 LF" or "1,200 SF". */
  function formatQty(q, unit) {
    if (q == null) return 'no scale';
    const d = unit === 'EA' ? 0 : q >= 1000 ? 0 : q >= 100 ? 1 : 2;
    return q.toLocaleString('en-US', { maximumFractionDigits: d, minimumFractionDigits: 0 }) + ' ' + unit;
  }

  /**
   * Things worth a second look in a takeoff, as [{ level: 'warn' | 'info', message }]. Heuristics, not proof: each is a question to ask the estimator.
   */
  function audit(project) {
    const out = [];
    const u = UNIT[project.units] || UNIT.imperial;
    const byId = new Map(project.conditions.map((c) => [c.id, c]));
    if (!project.conditions.length) out.push({ level: 'warn', message: 'There are no conditions.' });
    // measurements on pages without a scale are not counted
    const noScale = new Map();
    for (const it of project.items) {
      const c = byId.get(it.cond);
      if (c && c.type !== 'count' && !(project.scales[it.page] && project.scales[it.page].mPerPt > 0)) noScale.set(it.page, (noScale.get(it.page) || 0) + 1);
    }
    for (const [pg, n] of noScale) out.push({ level: 'warn', message: `Page ${pg} has ${n} length or area measurement${n === 1 ? '' : 's'} but no scale, so they are not counted.` });
    // shapes that are not shapes
    for (const it of project.items) {
      const c = byId.get(it.cond); if (!c) continue;
      if (c.type === 'length' && it.pts.length < 2) out.push({ level: 'warn', message: `A "${c.name}" run on page ${it.page} has one point, so it measures nothing.` });
      if (c.type === 'area' && it.pts.length < 3) out.push({ level: 'warn', message: `A "${c.name}" area on page ${it.page} has fewer than three points, so it measures nothing.` });
    }
    const rows = summarize(project);
    for (const r of rows) {
      const c = r.cond;
      if (!r.items && !r.unscaled) out.push({ level: 'info', message: `Nothing is measured for "${c.name}".` });
      if (c.type === 'area' && r.deduct > 0 && r.deduct >= r.gross) out.push({ level: 'warn', message: `Deductions for "${c.name}" (${formatQty(r.deduct, r.unit)}) are as large as the area (${formatQty(r.gross, r.unit)}), so the net is zero.` });
      if (c.type === 'length' && !c.height && r.net > 0) out.push({ level: 'info', message: `"${c.name}" has no height, so there is no wall area to price.` });
    }
    // two counts almost on top of each other are usually one door clicked twice
    for (const c of project.conditions) {
      if (c.type !== 'count') continue;
      const pts = project.items.filter((it) => it.cond === c.id);
      let dup = 0;
      for (let i = 0; i < pts.length; i++) for (let j = i + 1; j < pts.length; j++) if (pts[i].page === pts[j].page && G.dist(pts[i].pts[0], pts[j].pts[0]) < 3) dup++;
      if (dup) out.push({ level: 'warn', message: `${dup} pair${dup === 1 ? '' : 's'} of "${c.name}" markers sit within 3 points of each other: possibly counted twice.` });
    }
    // tiny shapes are usually a stray click
    for (const it of project.items) {
      const c = byId.get(it.cond); if (!c || c.type === 'count') continue;
      const q = itemQty(project, it, c);
      if (q != null && q < (c.type === 'length' ? 0.25 : 1) * (project.units === 'metric' ? 0.3 : 1)) out.push({ level: 'info', message: `A "${c.name}" measurement on page ${it.page} is only ${formatQty(q, u[c.type])}: a stray click?` });
    }
    return out;
  }

  /**
   * A plain-text summary of a takeoff for pasting into an AI assistant or a message: the quantities with their working, the scale and
   * the assumptions behind them, and the audit findings. meta: { name }.
   */
  function aiSummary(project, meta) {
    const rows = summarize(project);
    const lines = [`# Takeoff${meta && meta.name ? ': ' + meta.name : ''}`, '', `Units: ${project.units}.`];
    const pages = Object.keys(project.scales).map(Number).sort((a, b) => a - b);
    lines.push(pages.length ? 'Scale: ' + pages.map((p) => `page ${p} ${project.scales[p].label || project.scales[p].mPerPt.toPrecision(4) + ' m per point'}${project.scales[p].source ? ' (' + project.scales[p].source + ')' : ''}`).join('; ') + '.' : 'Scale: none set.', '');
    lines.push('## Quantities', '', '| Condition | Measured | Working | Priced quantity | Cost |', '| --- | ---: | --- | ---: | ---: |');
    for (const r of rows) {
      const c = r.cond, work = [];
      if (c.type === 'area' && r.deduct > 0) work.push(`${formatQty(r.gross, r.unit)} gross − ${formatQty(r.deduct, r.unit)} deducted`);
      if (r.slope && r.net > 0) work.push(r.slope.note);
      if (r.derived && r.net > 0) work.push(r.derived.note + ' = ' + formatQty(r.derived.qty, r.derived.unit));
      if (num(c.waste) > 0 && r.net > 0) work.push(`+${c.waste}% waste`);
      lines.push(`| ${c.name} (${c.type}) | ${r.items || c.type === 'count' ? formatQty(r.net, r.unit) : 'not measured'} | ${work.join('; ') || ''} | ${r.net > 0 ? formatQty(r.billable.qty, r.billable.unit) : ''} | ${num(c.cost) && r.net > 0 ? '$' + Math.round(r.cost).toLocaleString('en-US') : ''} |`);
    }
    const total = totalCost(rows);
    if (total > 0) lines.push('', `Total cost: $${Math.round(total).toLocaleString('en-US')}.`);
    const found = audit(project);
    lines.push('', '## Checks', '', ...(found.length ? found.map((f) => `- ${f.level === 'warn' ? 'Check' : 'Note'}: ${f.message}`) : ['- Nothing flagged.']));
    lines.push('', '## Notes', '', "- Quantities are what was measured on the drawing at the stated scale. Heights, depths, waste and unit costs are the estimator's inputs.",
      '- Lengths are measured gross, straight through openings; openings are counted separately.');
    return lines.join('\n') + '\n';
  }

  return { UNIT, slopeFactor, degFromPitch, pitchFromDeg, unitsPerPoint, itemQty, summarize, totalCost, summaryRows, detailRows, summaryCsv, detailCsv, formatQty, csvField, audit, aiSummary };
});
