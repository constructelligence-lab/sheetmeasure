/* The project data model: defaults, validation of anything read from a file, and the save-file envelope.
 * Shared by the browser app and the MCP server, so a file written by either is read by both. No DOM. */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.TakeoffProject = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const PALETTE = ['#ff453a', '#ff9f0a', '#ffd60a', '#30d158', '#64d2ff', '#0a84ff', '#bf5af2', '#ff375f', '#8e8e93'];
  const uid = () => Math.random().toString(36).slice(2, 9);

  const defaultConditions = () => [
    { id: uid(), name: 'Interior partitions', type: 'length', color: '#ff9f0a', height: 9, depth: null, waste: 5, cost: 0 },
    { id: uid(), name: 'Exterior walls', type: 'length', color: '#0a84ff', height: 12, depth: null, waste: 5, cost: 0 },
    { id: uid(), name: 'Flooring', type: 'area', color: '#30d158', height: null, depth: null, waste: 10, cost: 0 },
    { id: uid(), name: 'Slab, 4 in', type: 'area', color: '#bf5af2', height: null, depth: 4, waste: 0, cost: 0 },
    { id: uid(), name: 'Doors', type: 'count', color: '#ff453a', height: null, depth: null, waste: 0, cost: 0 },
    { id: uid(), name: 'Windows', type: 'count', color: '#64d2ff', height: null, depth: null, waste: 0, cost: 0 },
    { id: uid(), name: 'Columns', type: 'count', color: '#ffd60a', height: null, depth: null, waste: 0, cost: 0 },
  ];

  /** A condition from untrusted input, or null when it is not one. */
  function cleanCondition(c) {
    if (!c || typeof c !== 'object' || !['length', 'area', 'count'].includes(c.type)) return null;
    const n = (v) => (Number.isFinite(+v) && v !== '' && v !== null && +v >= 0 ? +v : null);
    return {
      id: String(c.id || uid()).slice(0, 40), name: String(c.name || 'Untitled').slice(0, 60), type: c.type,
      color: /^#[0-9a-f]{6}$/i.test(c.color) ? c.color : PALETTE[5], height: n(c.height), depth: n(c.depth), waste: n(c.waste) || 0, cost: n(c.cost) || 0,
      // area only: roof or ramp slope in degrees; the measured plan area is multiplied by 1 / cos(slope)
      slope: c.type === 'area' && n(c.slope) > 0 && n(c.slope) < 85 ? n(c.slope) : 0,
    };
  }

  /** A whole project from untrusted input. Throws when it is not a project; drops anything malformed inside one. */
  function cleanProject(p) {
    if (!p || !Array.isArray(p.conditions) || !Array.isArray(p.items)) throw new Error('This is not an OpenTakeoff project file.');
    const out = { units: p.units === 'metric' ? 'metric' : 'imperial', conditions: p.conditions.map(cleanCondition).filter(Boolean), scales: {}, items: [] };
    for (const [pg, s] of Object.entries(p.scales || {})) {
      if (s && s.mPerPt > 0 && Number.isInteger(+pg) && +pg >= 1) out.scales[+pg] = { mPerPt: +s.mPerPt, label: String(s.label || ''), source: String(s.source || 'saved') };
    }
    const ids = new Set(out.conditions.map((c) => c.id));
    for (const it of p.items) {
      if (!it || !ids.has(it.cond) || !Array.isArray(it.pts) || !it.pts.length || !it.pts.every((q) => Array.isArray(q) && q.length === 2 && q.every(Number.isFinite))) continue;
      const item = { id: String(it.id || uid()).slice(0, 40), cond: it.cond, page: Math.max(1, Math.round(+it.page || 1)), pts: it.pts.map((q) => [+q[0], +q[1]]), deduct: !!it.deduct };
      // where an imported measurement came from (a DXF entity)
      if (it.src && typeof it.src === 'object') item.src = Object.fromEntries(['layer', 'type', 'handle', 'block'].map((k) => [k, String(it.src[k] || '').slice(0, 80)]));
      out.items.push(item);
    }
    return out;
  }

  /** The .takeoff.json file the app saves and the MCP server reads and writes. */
  function envelope(project, fingerprint) {
    return { app: 'sheetmeasure', version: 1, savedAt: new Date().toISOString(), fingerprint: fingerprint || null, project };
  }

  function emptyProject(units) {
    return { units: units === 'metric' ? 'metric' : 'imperial', conditions: defaultConditions(), scales: {}, items: [] };
  }

  return { PALETTE, uid, defaultConditions, cleanCondition, cleanProject, envelope, emptyProject };
});
