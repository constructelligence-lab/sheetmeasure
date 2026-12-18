/* The MCP server, driven the way a client drives it: JSON-RPC lines over stdio, against files in a temp folder. */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const Q = require('../src/quantities.js');
const P = require('../src/project.js');
const truth = JSON.parse(fs.readFileSync(path.join(root, 'samples', 'sample-plan.truth.json'), 'utf8'));

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'takeoff-mcp-'));
fs.copyFileSync(path.join(root, 'samples', 'sample-plan.takeoff.json'), path.join(dir, 'sample.takeoff.json'));
fs.writeFileSync(path.join(dir, 'notes.txt'), 'not a takeoff');

const child = spawn('node', [path.join(root, 'mcp', 'server.js')], { cwd: dir, env: { ...process.env, TAKEOFF_DIR: dir }, stdio: ['pipe', 'pipe', 'pipe'] });
let buf = ''; const waiting = new Map(); let nextId = 1;
child.stdout.on('data', (d) => {
  buf += d;
  let i;
  while ((i = buf.indexOf('\n')) >= 0) { const line = buf.slice(0, i); buf = buf.slice(i + 1); if (!line.trim()) continue; const m = JSON.parse(line); const w = waiting.get(m.id); if (w) { waiting.delete(m.id); w(m); } }
});
const rpc = (method, params) => new Promise((res) => { const id = nextId++; waiting.set(id, res); child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n'); });
const call = async (name, args) => { const m = await rpc('tools/call', { name, arguments: args }); return m.result; };
const text = (r) => r.content[0].text;
test.after(() => { child.kill(); fs.rmSync(dir, { recursive: true, force: true }); });

test('initialize negotiates a protocol version and describes the server', async () => {
  const m = await rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '0' } });
  assert.equal(m.result.protocolVersion, '2025-06-18');
  assert.equal(m.result.serverInfo.name, 'sheetmeasure');
  assert.ok(m.result.capabilities.tools);
  assert.match(m.result.instructions, /takeoff/i);
  child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n');
  const older = await rpc('initialize', { protocolVersion: '1999-01-01' });
  assert.ok(['2025-06-18', '2025-03-26', '2024-11-05'].includes(older.result.protocolVersion));
});

test('tools/list publishes every tool with a schema and honest annotations', async () => {
  const { result } = await rpc('tools/list', {});
  const names = result.tools.map((t) => t.name);
  for (const n of ['list_takeoff_files', 'get_quantities', 'list_measurements', 'audit_takeoff', 'export_csv', 'add_condition', 'set_scale', 'add_measurement', 'parse_scale_text', 'convert_length']) assert.ok(names.includes(n), n);
  for (const t of result.tools) { assert.equal(t.inputSchema.type, 'object'); assert.ok(t.description.length > 20); }
  const ro = (n) => result.tools.find((t) => t.name === n).annotations.readOnlyHint;
  assert.equal(ro('get_quantities'), true);
  assert.equal(ro('add_measurement'), false);
});

test('list_takeoff_files finds only takeoff files', async () => {
  const r = await call('list_takeoff_files', {});
  assert.equal(r.structuredContent.files.length, 1);
  assert.equal(r.structuredContent.files[0].file, 'sample.takeoff.json');
  assert.equal(r.structuredContent.files[0].measurements, 35);
});

test('get_quantities returns the numbers in the drawing, with working', async () => {
  const r = await call('get_quantities', { file: 'sample.takeoff.json' });
  const rows = Object.fromEntries(r.structuredContent.rows.map((x) => [x.condition, x]));
  assert.equal(rows['Interior partitions'].net, 180);
  assert.equal(rows['Exterior walls'].net, 260);
  assert.equal(rows['Flooring'].net, 4000);
  assert.equal(rows['Doors'].net, 9); assert.equal(rows['Windows'].net, 8); assert.equal(rows['Columns'].net, 6);
  assert.equal(rows['Slab, 4 in'].derived.unit, 'CY');
  assert.ok(Math.abs(rows['Slab, 4 in'].derived.quantity - 49.38) < 0.01);
  assert.match(rows['Interior partitions'].derived.working, /180 LF × 9 ft high/);
  assert.ok(r.structuredContent.total_cost > 0);
  assert.match(text(r), /\| Interior partitions \(length\) \| 180 LF/);
});

test('list_measurements and export_csv trace and export', async () => {
  const r = await call('list_measurements', { file: 'sample.takeoff.json', condition: 'doors' });
  assert.equal(r.structuredContent.measurements.length, 9);
  const csv = await call('export_csv', { file: 'sample.takeoff.json', kind: 'summary' });
  assert.match(text(csv), /^Condition,Type,Items/);
  assert.match(text(await call('export_csv', { file: 'sample.takeoff.json', kind: 'detail' })), /^Item,Condition,Type,Page/);
});

test('add_condition, set_scale and add_measurement build a takeoff from nothing', async () => {
  const f = 'built.takeoff.json';
  let r = await call('add_condition', { file: f, name: 'Slab on grade', type: 'area', depth: 6, waste_percent: 5, unit_cost: 160 });
  assert.ok(!r.isError, text(r)); assert.match(text(r), /created/);
  r = await call('set_scale', { file: f, page: 1, scale_text: '1/8" = 1\'-0"' });
  assert.ok(!r.isError, text(r));
  // an 80 x 50 ft rectangle at 1/8" is 720 x 450 points
  r = await call('add_measurement', { file: f, condition: 'slab on grade', page: 1, points: [[0, 0], [720, 0], [720, 450], [0, 450]] });
  assert.ok(!r.isError, text(r));
  assert.equal(r.structuredContent.net, 4000, text(r));
  const q = await call('get_quantities', { file: f });
  const row = q.structuredContent.rows.find((x) => x.condition === 'Slab on grade');
  assert.equal(row.net, 4000);
  assert.ok(Math.abs(row.derived.quantity - (4000 * 0.5) / 27) < 0.01); // 6 in deep: 74.07 CY
  // the file on disk is a valid project the app can load
  const disk = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
  assert.equal(disk.app, 'sheetmeasure');
  assert.equal(P.cleanProject(disk.project).items.length, 1);
});

test('calibration sets a scale from a known distance', async () => {
  const f = 'cal.takeoff.json';
  await call('add_condition', { file: f, name: 'Wall', type: 'length' });
  const s = await call('set_scale', { file: f, page: 1, calibrate: { point_distance: 720, real_length: `80'-0"` } });
  assert.ok(!s.isError, text(s));
  await call('add_measurement', { file: f, condition: 'Wall', page: 1, points: [[0, 0], [360, 0]] });
  const q = await call('get_quantities', { file: f });
  assert.ok(Math.abs(q.structuredContent.rows.find((x) => x.condition === 'Wall').net - 40) < 1e-6);
});

test('audit_takeoff flags a missing scale, a double count and an empty condition', async () => {
  const f = 'messy.takeoff.json';
  await call('add_condition', { file: f, name: 'Doors', type: 'count' });
  await call('add_condition', { file: f, name: 'Footings', type: 'length' });
  await call('add_condition', { file: f, name: 'Paint', type: 'area' });
  await call('add_measurement', { file: f, condition: 'Doors', page: 1, points: [[100, 100], [101, 100], [300, 300]] });
  await call('add_measurement', { file: f, condition: 'Footings', page: 2, points: [[0, 0], [90, 0]] });
  const r = await call('audit_takeoff', { file: f });
  const msgs = r.structuredContent.findings.map((x) => x.message).join('\n');
  assert.match(msgs, /Page 2 has 1 length or area measurement but no scale/);
  assert.match(msgs, /possibly counted twice/);
  assert.match(msgs, /Nothing is measured for "Paint"/);
  const clean = await call('audit_takeoff', { file: 'sample.takeoff.json' });
  assert.equal(clean.structuredContent.findings.filter((x) => x.level === 'warn').length, 0);
});

test('helpers read scales and dimensions', async () => {
  const s = await call('parse_scale_text', { text: `FLOOR PLAN 1/8" = 1'-0"  SITE 1" = 20'-0"` });
  assert.equal(s.structuredContent.scales.length, 2);
  assert.equal(s.structuredContent.scales[0].feet_per_paper_inch, 8);
  const l = await call('convert_length', { text: `12'-6"` });
  assert.equal(l.structuredContent.feet, 12.5);
  assert.equal((await call('convert_length', { text: 'banana' })).isError, true);
});

test('files are confined to the folder and to .takeoff.json', async () => {
  for (const bad of ['../escape.takeoff.json', '/etc/passwd', 'notes.txt', '../../etc/hosts.takeoff.json']) {
    const r = await call('get_quantities', { file: bad });
    assert.equal(r.isError, true, bad);
  }
  const w = await call('add_condition', { file: '../outside.takeoff.json', name: 'x', type: 'count' });
  assert.equal(w.isError, true);
  assert.equal(fs.existsSync(path.join(dir, '..', 'outside.takeoff.json')), false);
  assert.equal((await call('get_quantities', { file: 'missing.takeoff.json' })).isError, true);
});

test('bad input is an error result, not a crash; unknown methods are protocol errors', async () => {
  assert.equal((await call('add_measurement', { file: 'built.takeoff.json', condition: 'Slab on grade', page: 1, points: [[0, 0], [1, 1]] })).isError, true); // area needs 3 points
  assert.equal((await call('add_measurement', { file: 'built.takeoff.json', condition: 'nope', page: 1, points: [[0, 0]] })).isError, true);
  assert.equal((await call('set_scale', { file: 'built.takeoff.json', page: 1, scale_text: 'big' })).isError, true);
  const m = await rpc('nonsense/method', {});
  assert.equal(m.error.code, -32601);
  const t = await rpc('tools/call', { name: 'no_such_tool', arguments: {} });
  assert.equal(t.error.code, -32602);
  assert.ok((await rpc('ping', {})).result);
});

test('aiSummary and audit agree with the quantities', () => {
  const p = P.cleanProject(JSON.parse(fs.readFileSync(path.join(dir, 'sample.takeoff.json'), 'utf8')).project);
  const md = Q.aiSummary(p, { name: 'sample' });
  assert.match(md, /^# Takeoff: sample/);
  assert.match(md, /Scale: page 1 1\/8" = 1'-0" \(detected\)/);
  assert.match(md, /Nothing flagged/);
  assert.equal(truth.doors.count, 9);
});

test('import_dxf drafts a takeoff that names its entities, and will not overwrite it', async () => {
  fs.writeFileSync(path.join(dir, 'plan.dxf'), ['0','SECTION','2','HEADER','9','$INSUNITS','70','6','0','ENDSEC','0','SECTION','2','ENTITIES','0','LINE','5','7F','8','WALLS','10','0','20','0','11','3','21','4','0','ENDSEC','0','EOF'].join('\n'));
  const r = await call('import_dxf', { drawing: 'plan.dxf' });
  assert.equal(r.structuredContent.rows[0].net, 5);
  assert.match(text(await call('list_measurements', { file: 'plan.takeoff.json' })), /LINE #7F, layer WALLS/);
  assert.equal((await call('import_dxf', { drawing: 'plan.dxf' })).isError, true);
  assert.equal((await call('import_dxf', { drawing: '../plan.dxf' })).isError, true);
});
