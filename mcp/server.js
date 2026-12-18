#!/usr/bin/env node
/* OpenTakeoff MCP server: lets Claude Code, Claude Desktop, Cursor and any MCP client read, check and edit saved takeoffs.
 *
 * It works on `.takeoff.json` files (the app's Save button writes them), speaks the Model Context Protocol over stdio, has no
 * dependencies and never touches the network. Files are limited to one folder: the current directory, or TAKEOFF_DIR.
 *
 *   claude mcp add sheetmeasure -- node /path/to/sheetmeasure/mcp/server.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const readline = require('readline');
const G = require('../src/geometry.js');
const SC = require('../src/scale.js');
const Q = require('../src/quantities.js');
const P = require('../src/project.js');
const D = require('../src/dxf.js');
const pkg = require('../package.json');

const ROOT = path.resolve(process.env.TAKEOFF_DIR || process.cwd());
const SUFFIX = '.takeoff.json';
const PROTOCOLS = ['2025-06-18', '2025-03-26', '2024-11-05'];

class ToolError extends Error {}

// ── files ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
function resolveFile(file) {
  if (typeof file !== 'string' || !file) throw new ToolError('file is required (a path to a .takeoff.json file).');
  const full = path.resolve(ROOT, file);
  if (full !== ROOT && !full.startsWith(ROOT + path.sep)) throw new ToolError(`That path is outside the allowed folder (${ROOT}). Set TAKEOFF_DIR to widen it.`);
  if (!full.endsWith(SUFFIX)) throw new ToolError(`Only ${SUFFIX} files can be read or written.`);
  return full;
}
function load(file, create) {
  const full = resolveFile(file);
  if (!fs.existsSync(full)) {
    if (!create) throw new ToolError(`No such file: ${path.relative(ROOT, full)}. Use list_takeoff_files to see what is there.`);
    return { full, env: P.envelope({ units: create.units === 'metric' ? 'metric' : 'imperial', conditions: [], scales: {}, items: [] }, null), isNew: true };
  }
  let env;
  try { env = JSON.parse(fs.readFileSync(full, 'utf8')); } catch (e) { throw new ToolError('That file is not valid JSON.'); }
  try { env.project = P.cleanProject(env.project || env); } catch (e) { throw new ToolError(e.message); }
  return { full, env, isNew: false };
}
function save(h) {
  h.env.savedAt = new Date().toISOString();
  const tmp = h.full + '.tmp-' + process.pid;
  fs.writeFileSync(tmp, JSON.stringify(h.env, null, 1) + '\n');
  fs.renameSync(tmp, h.full);
}
function findCondition(project, ref) {
  if (typeof ref !== 'string' || !ref) throw new ToolError('condition is required (a condition name or id).');
  const key = ref.trim().toLowerCase();
  const c = project.conditions.find((x) => x.id === ref || x.name.toLowerCase() === key) || project.conditions.find((x) => x.name.toLowerCase().includes(key));
  if (!c) throw new ToolError(`No condition matches "${ref}". Conditions: ${project.conditions.map((x) => x.name).join(', ') || 'none'}.`);
  return c;
}
const pageArg = (v) => { if (v == null) return null; const n = Math.round(+v); if (!(n >= 1)) throw new ToolError('page must be 1 or more.'); return n; };

// ── tool implementations ──────────────────────────────────────────────────────────────────────────────────────────────
const round = (n, d) => (Number.isFinite(n) ? Math.round(n * 10 ** d) / 10 ** d : null);
function rowJson(r) {
  return {
    condition: r.cond.name, type: r.cond.type, measurements: r.items, gross: round(r.gross, 2), deducted: round(r.deduct, 2), net: round(r.net, 2), unit: r.unit,
    derived: r.derived ? { quantity: round(r.derived.qty, 2), unit: r.derived.unit, working: r.derived.note } : null,
    waste_percent: r.cond.waste || 0, priced_quantity: round(r.billable.qty, 2), priced_unit: r.billable.unit, unit_cost: r.cond.cost || null, cost: r.cond.cost ? round(r.cost, 2) : null,
    measurements_without_scale: r.unscaled,
  };
}

const TOOLS = [
  {
    name: 'import_dxf', title: 'Draft a takeoff from a DXF',
    description: 'Read an ASCII DXF drawing in the allowed folder and write a new .takeoff.json: line and polyline lengths and closed areas by layer, block counts by name, each measurement recording the entity it came from. A draft for a person to check, never a finished takeoff. Does not overwrite an existing takeoff.',
    inputSchema: { type: 'object', properties: { drawing: { type: 'string', description: 'Path to the .dxf file.' } }, required: ['drawing'], additionalProperties: false },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    run(a) {
      const src = path.resolve(ROOT, String(a.drawing || ''));
      if (!src.startsWith(ROOT + path.sep) || !/\.dxf$/i.test(src)) throw new ToolError('drawing must be a .dxf file inside the allowed folder.');
      if (!fs.existsSync(src) || !fs.realpathSync(src).startsWith(fs.realpathSync(ROOT) + path.sep)) throw new ToolError('No such drawing in the allowed folder.');
      if (fs.statSync(src).size > 40e6) throw new ToolError('That drawing is over 40 MB.');
      const full = src.replace(/\.dxf$/i, SUFFIX);
      if (fs.existsSync(full)) throw new ToolError(`${path.relative(ROOT, full)} already exists. Move it first; this tool does not overwrite a takeoff.`);
      let t;
      try { t = D.toTakeoff(fs.readFileSync(src, 'utf8')); } catch (e) { throw new ToolError(e.message); }
      const project = P.cleanProject({ units: 'metric', conditions: t.conditions, items: t.items, scales: t.metresPerPoint ? { 1: { mPerPt: t.metresPerPoint, label: 'from the DXF units', source: 'detected' } } : {} });
      save({ full, env: P.envelope(project, { name: path.basename(src), size: fs.statSync(src).size, pages: 1 }) });
      return { text: `Drafted ${project.items.length} measurements in ${project.conditions.length} conditions into ${path.relative(ROOT, full)}. ${t.notes.join(' ')} Check one dimension against the drawing before using it.`, data: { file: path.relative(ROOT, full), rows: Q.summarize(project).map(rowJson), notes: t.notes } };
    },
  },
  {
    name: 'list_takeoff_files', title: 'List takeoff files',
    description: 'List the .takeoff.json files in the allowed folder, with their condition and measurement counts. Start here.',
    inputSchema: { type: 'object', properties: { subfolder: { type: 'string', description: 'Optional subfolder of the allowed folder.' } }, additionalProperties: false },
    annotations: { readOnlyHint: true, openWorldHint: false },
    run(a) {
      const dir = path.resolve(ROOT, a.subfolder || '.');
      if (dir !== ROOT && !dir.startsWith(ROOT + path.sep)) throw new ToolError('That folder is outside the allowed folder.');
      const files = fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.endsWith(SUFFIX)).sort() : [];
      const out = files.map((f) => {
        try { const p = P.cleanProject((JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')) || {}).project); return { file: path.relative(ROOT, path.join(dir, f)), units: p.units, conditions: p.conditions.length, measurements: p.items.length, pages_with_scale: Object.keys(p.scales).length }; }
        catch (e) { return { file: path.relative(ROOT, path.join(dir, f)), error: 'not a readable takeoff file' }; }
      });
      return { text: out.length ? out.map((o) => (o.error ? `${o.file}: ${o.error}` : `${o.file}: ${o.conditions} conditions, ${o.measurements} measurements, ${o.units}`)).join('\n') : `No ${SUFFIX} files in ${path.relative(ROOT, dir) || '.'}. Save one from the app (the Save button).`, data: { files: out } };
    },
  },
  {
    name: 'get_quantities', title: 'Get quantities',
    description: 'The takeoff quantities for a file: one row per condition with the measured net, any deductions, derived wall area or volume with its working, waste, priced quantity and cost. Optionally limited to one page.',
    inputSchema: { type: 'object', properties: { file: { type: 'string' }, page: { type: 'integer', minimum: 1, description: 'Only this page.' } }, required: ['file'], additionalProperties: false },
    annotations: { readOnlyHint: true, openWorldHint: false },
    run(a) {
      const { env } = load(a.file); const page = pageArg(a.page);
      const rows = Q.summarize(env.project, page);
      const text = Q.aiSummary(page ? { ...env.project, items: env.project.items.filter((i) => i.page === page) } : env.project, { name: path.basename(a.file, SUFFIX) });
      return { text, data: { units: env.project.units, page, rows: rows.map(rowJson), total_cost: round(Q.totalCost(rows), 2) } };
    },
  },
  {
    name: 'list_measurements', title: 'List measurements',
    description: 'Every measurement in a file with its condition, page, quantity and points (PDF points from the top-left of the page). Use it to trace a number in the quantities back to the drawing.',
    inputSchema: { type: 'object', properties: { file: { type: 'string' }, page: { type: 'integer', minimum: 1 }, condition: { type: 'string', description: 'Condition name or id.' } }, required: ['file'], additionalProperties: false },
    annotations: { readOnlyHint: true, openWorldHint: false },
    run(a) {
      const { env } = load(a.file); const p = env.project; const page = pageArg(a.page);
      const cond = a.condition ? findCondition(p, a.condition) : null;
      const u = Q.UNIT[p.units];
      const items = p.items.map((it, i) => ({ it, i })).filter(({ it }) => (!page || it.page === page) && (!cond || it.cond === cond.id)).map(({ it, i }) => {
        const c = p.conditions.find((x) => x.id === it.cond); const q = Q.itemQty(p, it, c);
        return { index: i + 1, id: it.id, condition: c.name, type: c.type, page: it.page, deduction: !!it.deduct, quantity: q == null ? null : round(q, 2), unit: u[c.type], source: it.src || null, points: it.pts.map((x) => [round(x[0], 1), round(x[1], 1)]) };
      });
      return { text: items.length ? items.map((m) => `#${m.index} ${m.condition} p${m.page}: ${m.quantity == null ? 'no scale' : m.quantity + ' ' + m.unit}${m.deduction ? ' (deduction)' : ''}${m.source ? ` [${m.source.type}${m.source.handle ? ' #' + m.source.handle : ''}, layer ${m.source.layer}]` : ''}`).join('\n') : 'No measurements match.', data: { measurements: items } };
    },
  },
  {
    name: 'audit_takeoff', title: 'Audit a takeoff',
    description: 'Look for things worth a second look: pages with measurements but no scale, conditions with nothing measured, deductions as large as the area, walls with no height, markers counted twice, tiny stray shapes. Heuristics, not proof: report them as questions.',
    inputSchema: { type: 'object', properties: { file: { type: 'string' } }, required: ['file'], additionalProperties: false },
    annotations: { readOnlyHint: true, openWorldHint: false },
    run(a) {
      const { env } = load(a.file); const f = Q.audit(env.project);
      return { text: f.length ? f.map((x) => `${x.level === 'warn' ? 'CHECK' : 'note'}: ${x.message}`).join('\n') : 'Nothing flagged.', data: { findings: f } };
    },
  },
  {
    name: 'export_csv', title: 'Export CSV',
    description: 'The summary CSV (one line per condition) or the detail CSV (one line per measurement), as text.',
    inputSchema: { type: 'object', properties: { file: { type: 'string' }, kind: { type: 'string', enum: ['summary', 'detail'], default: 'summary' }, page: { type: 'integer', minimum: 1 } }, required: ['file'], additionalProperties: false },
    annotations: { readOnlyHint: true, openWorldHint: false },
    run(a) {
      const { env } = load(a.file);
      return { text: a.kind === 'detail' ? Q.detailCsv(env.project) : Q.summaryCsv(env.project, pageArg(a.page)), data: null };
    },
  },
  {
    name: 'add_condition', title: 'Add or update a condition',
    description: 'Add a takeoff condition (a named thing to measure) to a file, creating the file if it does not exist. If the name already exists the condition is updated. Heights are in feet (imperial) or metres (metric); depths in inches or millimetres. The user then opens the file in the app and measures.',
    inputSchema: {
      type: 'object', required: ['file', 'name', 'type'], additionalProperties: false,
      properties: { file: { type: 'string' }, name: { type: 'string' }, type: { type: 'string', enum: ['length', 'area', 'count'] }, height: { type: 'number', minimum: 0 }, depth: { type: 'number', minimum: 0 }, waste_percent: { type: 'number', minimum: 0, maximum: 100 }, unit_cost: { type: 'number', minimum: 0 }, slope_degrees: { type: 'number', minimum: 0, maximum: 84, description: 'Area only: roof or ramp slope in degrees (6 in 12 is 26.565).' }, color: { type: 'string', description: '#rrggbb' }, units: { type: 'string', enum: ['imperial', 'metric'], description: 'Only used when the file is created.' } },
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    run(a) {
      const h = load(a.file, { units: a.units });
      const p = h.env.project;
      const cur = p.conditions.find((c) => c.name.toLowerCase() === String(a.name).toLowerCase());
      const next = P.cleanCondition({ id: cur ? cur.id : P.uid(), name: a.name, type: a.type, color: a.color || (cur ? cur.color : P.PALETTE[p.conditions.length % P.PALETTE.length]), height: a.height, depth: a.depth, waste: a.waste_percent, cost: a.unit_cost, slope: a.slope_degrees });
      if (!next) throw new ToolError('type must be length, area or count.');
      if (cur) { if (cur.type !== next.type) p.items = p.items.filter((i) => i.cond !== cur.id); Object.assign(cur, next); } else p.conditions.push(next);
      save(h);
      return { text: `${cur ? 'Updated' : 'Added'} condition "${next.name}" (${next.type}) in ${path.relative(ROOT, h.full)}.${h.isNew ? ' The file was created.' : ''}`, data: { condition: next } };
    },
  },
  {
    name: 'set_scale', title: 'Set a page scale',
    description: 'Set the drawing scale for a page. Give scale_text (like 1/8" = 1\'-0", 1" = 20\' or 1:100) or calibrate (the distance in PDF points between two points, and the real length between them). Presets assume the PDF is printed at full sheet size; calibration does not.',
    inputSchema: {
      type: 'object', required: ['file', 'page'], additionalProperties: false,
      properties: { file: { type: 'string' }, page: { type: 'integer', minimum: 1 }, scale_text: { type: 'string' }, calibrate: { type: 'object', properties: { point_distance: { type: 'number', exclusiveMinimum: 0 }, real_length: { type: 'string', description: 'e.g. 80\'-0", 12.5, 3.2m' } }, required: ['point_distance', 'real_length'], additionalProperties: false } },
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    run(a) {
      const h = load(a.file); const page = pageArg(a.page);
      let scale;
      if (a.calibrate) {
        const m = SC.parseLength(a.calibrate.real_length, h.env.project.units === 'metric' ? 'm' : 'ft');
        const mpp = SC.fromCalibration(+a.calibrate.point_distance, m);
        if (!Number.isFinite(mpp)) throw new ToolError(`Could not read the real length "${a.calibrate.real_length}". Try 80'-0", 12.5 or 3.2m.`);
        scale = { mPerPt: mpp, label: `calibrated: ${a.calibrate.real_length}`, source: 'calibrated' };
      } else if (a.scale_text) {
        const f = SC.parseScaleText(a.scale_text).scales[0];
        if (!f) throw new ToolError(`Could not read a scale from "${a.scale_text}". Try 1/8" = 1'-0", 1" = 20' or scale 1:100.`);
        scale = { mPerPt: f.mPerPt, label: f.label, source: 'preset' };
      } else throw new ToolError('Give scale_text or calibrate.');
      h.env.project.scales[page] = scale; save(h);
      return { text: `Page ${page} scale set to ${scale.label} in ${path.relative(ROOT, h.full)}.`, data: { page, scale } };
    },
  },
  {
    name: 'add_measurement', title: 'Add a measurement',
    description: 'Add a measurement to a condition. points are [x, y] in PDF points from the top-left of the page at 100% zoom (1 point = 1/72 inch of the sheet). Length needs 2 or more points, area 3 or more (a closed polygon), count one or more (each point is one). The page needs a scale (set_scale) before lengths and areas count.',
    inputSchema: {
      type: 'object', required: ['file', 'condition', 'page', 'points'], additionalProperties: false,
      properties: { file: { type: 'string' }, condition: { type: 'string', description: 'Condition name or id.' }, page: { type: 'integer', minimum: 1 }, points: { type: 'array', items: { type: 'array', items: { type: 'number' }, minItems: 2, maxItems: 2 }, minItems: 1, maxItems: 2000 }, deduction: { type: 'boolean', description: 'Area only: subtract this shape.' } },
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    run(a) {
      const h = load(a.file); const p = h.env.project; const c = findCondition(p, a.condition); const page = pageArg(a.page);
      if (!Array.isArray(a.points) || !a.points.every((q) => Array.isArray(q) && q.length === 2 && q.every(Number.isFinite))) throw new ToolError('points must be a list of [x, y] numbers.');
      if (c.type === 'length' && a.points.length < 2) throw new ToolError('A length needs at least 2 points.');
      if (c.type === 'area' && a.points.length < 3) throw new ToolError('An area needs at least 3 points.');
      if (a.deduction && c.type !== 'area') throw new ToolError('Only area conditions take deductions.');
      const add = c.type === 'count' ? a.points.map((q) => [q]) : [a.points];
      for (const pts of add) p.items.push({ id: P.uid(), cond: c.id, page, pts: pts.map((q) => [+q[0], +q[1]]), deduct: !!a.deduction });
      save(h);
      const rows = Q.summarize(p, null).find((r) => r.cond.id === c.id);
      return { text: `Added ${add.length} ${c.type === 'count' ? 'count marker' + (add.length === 1 ? '' : 's') : 'measurement'} to "${c.name}". It now totals ${Q.formatQty(rows.net, rows.unit)}.${p.scales[page] || c.type === 'count' ? '' : ` Page ${page} has no scale yet, so this is not counted until you run set_scale.`}`, data: { added: add.length, condition: c.name, net: round(rows.net, 2), unit: rows.unit } };
    },
  },
  {
    name: 'parse_scale_text', title: 'Read a scale from text',
    description: 'Find the drawing scales stated in a piece of text, such as a title block: 1/8" = 1\'-0", 1" = 20\'-0", Scale 1:100. Also reports "not to scale".',
    inputSchema: { type: 'object', properties: { text: { type: 'string' } }, required: ['text'], additionalProperties: false },
    annotations: { readOnlyHint: true, openWorldHint: false },
    run(a) {
      const r = SC.parseScaleText(a.text);
      return { text: r.scales.length ? r.scales.map((s) => `${s.label} (found ${s.count}×, ${(s.mPerPt / SC.M_PER_FT * 72).toFixed(3)} ft per paper inch)`).join('\n') + (r.notToScale ? '\nThe text also says "not to scale".' : '') : 'No scale found.' + (r.notToScale ? ' The text says "not to scale".' : ''), data: { scales: r.scales.map((s) => ({ label: s.label, feet_per_paper_inch: round((s.mPerPt / SC.M_PER_FT) * 72, 4), count: s.count })), not_to_scale: r.notToScale } };
    },
  },
  {
    name: 'convert_length', title: 'Read a dimension',
    description: "Convert a typed dimension to feet and metres: 12'-6\", 12.5', 150\", 1-1/2\", 3.2m, 450mm. A bare number is read in default_unit.",
    inputSchema: { type: 'object', properties: { text: { type: 'string' }, default_unit: { type: 'string', enum: ['ft', 'in', 'm', 'mm', 'cm'], default: 'ft' } }, required: ['text'], additionalProperties: false },
    annotations: { readOnlyHint: true, openWorldHint: false },
    run(a) {
      const m = SC.parseLength(a.text, a.default_unit || 'ft');
      if (!Number.isFinite(m)) throw new ToolError(`Could not read "${a.text}" as a dimension.`);
      return { text: `${a.text} = ${round(m / SC.M_PER_FT, 4)} ft = ${round(m, 4)} m`, data: { feet: round(m / SC.M_PER_FT, 4), metres: round(m, 4) } };
    },
  },
];

const INSTRUCTIONS = `OpenTakeoff keeps construction takeoffs in .takeoff.json files (saved from the browser app). Use list_takeoff_files to find them, get_quantities to read them and audit_takeoff to check them. Quantities are what a person measured on a drawing at a stated scale: report them with their working, say which inputs (heights, depths, waste, costs) are the estimator's assumptions, and treat audit findings as questions, not errors. Edits (add_condition, set_scale, add_measurement) change the file on disk; tell the user to reload it in the app.`;

// ── protocol ──────────────────────────────────────────────────────────────────────────────────────────────────────────
const send = (obj) => process.stdout.write(JSON.stringify(obj) + '\n');
const reply = (id, result) => send({ jsonrpc: '2.0', id, result });
const fail = (id, code, message) => send({ jsonrpc: '2.0', id, error: { code, message } });

function handle(msg) {
  const { id, method, params } = msg;
  const isRequest = id !== undefined && id !== null;
  try {
    switch (method) {
      case 'initialize': {
        const want = params && params.protocolVersion;
        return reply(id, { protocolVersion: PROTOCOLS.includes(want) ? want : PROTOCOLS[0], capabilities: { tools: { listChanged: false } }, serverInfo: { name: 'sheetmeasure', title: 'OpenTakeoff', version: pkg.version }, instructions: INSTRUCTIONS });
      }
      case 'ping': return reply(id, {});
      case 'tools/list': return reply(id, { tools: TOOLS.map(({ name, title, description, inputSchema, annotations }) => ({ name, title, description, inputSchema, annotations })) });
      case 'tools/call': {
        const tool = TOOLS.find((t) => t.name === (params && params.name));
        if (!tool) return fail(id, -32602, `Unknown tool: ${params && params.name}`);
        try {
          const r = tool.run((params && params.arguments) || {});
          const res = { content: [{ type: 'text', text: r.text }] };
          if (r.data) res.structuredContent = r.data;
          return reply(id, res);
        } catch (e) {
          if (e instanceof ToolError) return reply(id, { content: [{ type: 'text', text: e.message }], isError: true });
          throw e;
        }
      }
      default:
        if (isRequest && !String(method).startsWith('notifications/')) return fail(id, -32601, `Method not found: ${method}`);
    }
  } catch (e) {
    if (isRequest) fail(id, -32603, 'Internal error: ' + (e && e.message));
  }
}

if (require.main === module) {
  const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
  rl.on('line', (line) => {
    if (!line.trim()) return;
    let msg;
    try { msg = JSON.parse(line); } catch (e) { return fail(null, -32700, 'Parse error'); }
    if (Array.isArray(msg)) msg.forEach(handle); else handle(msg);
  });
  process.stderr.write(`sheetmeasure MCP server ready; folder ${ROOT}\n`);
}
module.exports = { TOOLS, handle, ROOT };
