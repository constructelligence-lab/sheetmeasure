/* Writes samples/sample-plan.takeoff.json: the sample plan fully measured, exactly, from samples/sample-plan.truth.json.
 * Open it in the app (Load) after opening the sample PDF, or point an MCP client at it. Run: node scripts/make-sample-project.js */
const fs = require('fs');
const path = require('path');
const P = require('../src/project.js');
const SC = require('../src/scale.js');

const dir = path.join(__dirname, '..', 'samples');
const t = JSON.parse(fs.readFileSync(path.join(dir, 'sample-plan.truth.json'), 'utf8'));
const cond = (id, name, type, color, o = {}) => ({ id, name, type, color, height: null, depth: null, waste: 0, cost: 0, ...o });
const project = {
  units: 'imperial',
  conditions: [
    cond('part', 'Interior partitions', 'length', '#ff9f0a', { height: 9, waste: 5, cost: 3.1 }),
    cond('ext', 'Exterior walls', 'length', '#0a84ff', { height: 12, waste: 5, cost: 6.4 }),
    cond('floor', 'Flooring', 'area', '#30d158', { waste: 10, cost: 4.25 }),
    cond('slab', 'Slab, 4 in', 'area', '#bf5af2', { depth: 4, cost: 165 }),
    cond('door', 'Doors', 'count', '#ff453a', { cost: 480 }),
    cond('win', 'Windows', 'count', '#64d2ff', { cost: 620 }),
    cond('col', 'Columns', 'count', '#ffd60a', { cost: 350 }),
  ],
  scales: { 1: { mPerPt: SC.fromFeetPerInch(8), label: '1/8" = 1\'-0"', source: 'detected' } },
  items: [],
};
let n = 0;
const add = (c, pts, extra) => project.items.push({ id: 'm' + String(++n).padStart(2, '0'), cond: c, page: 1, pts, deduct: false, ...extra });
t.partitions.segmentsPt.forEach((s) => add('part', s));
const b = t.building.polygonPt;
add('ext', [b[0], b[1], b[2], b[3], b[0]]);
t.rooms.forEach((r) => add('floor', r.polygonPt));
add('slab', b);
t.doors.centresPt.forEach((p) => add('door', [p]));
t.windows.centresPt.forEach((p) => add('win', [p]));
t.columns.centresPt.forEach((p) => add('col', [p]));

const env = { app: 'open-takeoff', version: 1, savedAt: '2026-12-08T00:00:00.000Z', fingerprint: null, project: P.cleanProject(project) };
fs.writeFileSync(path.join(dir, 'sample-plan.takeoff.json'), JSON.stringify(env, null, 1) + '\n');
console.log('sample-plan.takeoff.json:', env.project.items.length, 'measurements');
