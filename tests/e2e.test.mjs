/* End-to-end: drives the real app in Chrome with real mouse clicks on the sample plan, whose quantities are known exactly
 * (samples/sample-plan.truth.json), and requires the app to agree. Needs Google Chrome and playwright-core:
 *   npm i --no-save playwright-core && npm run test:e2e
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const { chromium } = require('playwright-core');
const server = require('../scripts/serve.js');
const truth = JSON.parse(fs.readFileSync(path.join(root, 'samples', 'sample-plan.truth.json'), 'utf8'));
const SHOTS = process.env.SHOTS; // set to a folder to also write screenshots

let browser, page, base;
const within = (actual, expected, pct, what) => assert.ok(Math.abs(actual - expected) <= expected * pct, `${what}: ${actual} is not within ${pct * 100}% of ${expected}`);

test.before(async () => {
  await new Promise((r) => (server.listening ? r() : server.once('listening', r)));
  base = `http://localhost:${server.address().port}/`;
  browser = await chromium.launch({ executablePath: process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' });
  const ctx = await browser.newContext({ viewport: { width: 1600, height: 1000 }, acceptDownloads: true, colorScheme: 'light' });
  await ctx.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: base.replace(/\/$/, '') });
  page = await ctx.newPage();
  page.on('pageerror', (e) => { throw e; });
  await page.goto(base);
  await page.evaluate(() => localStorage.clear());
  await page.waitForTimeout(1700); // let the entrance animation finish
  if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'empty.png') });
  await page.click('#btn-ai');
  await page.waitForSelector('#dlg-ai[open]');
  await page.waitForTimeout(700);
  if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'ai.png') });
  await page.keyboard.press('Escape');
});
test.after(async () => { await browser?.close(); server.close(); });

const S = () => page.evaluate(() => ({ items: window.__takeoff.S.project.items.length, scale: window.__takeoff.S.project.scales[window.__takeoff.S.page], page: window.__takeoff.S.page }));
const rows = () => page.evaluate(() => Object.fromEntries(window.__takeoff.summary().map((r) => [r.cond.name, { net: r.net, gross: r.gross, deduct: r.deduct, unit: r.unit, items: r.items, derived: r.derived && r.derived.qty, billable: r.billable.qty }])));
const screen = (pt) => page.evaluate((p) => window.__takeoff.toScreen(p), pt);
const arm = (name) => page.locator('.cond', { hasText: name }).first().click();
async function click(pt, opts) { const [x, y] = await screen(pt); await page.mouse.click(x, y, opts); }

test('the sample opens and its stated scale is found', async () => {
  await page.click('#empty-sample');
  await page.waitForFunction(() => window.__takeoff.ready());
  const s = await S();
  assert.ok(s.scale, 'a scale was applied');
  assert.equal(s.scale.source, 'detected');
  assert.ok(s.scale.label.startsWith('1/8"'), s.scale.label);
  within(s.scale.mPerPt, (8 * 0.3048) / 72, 1e-6, 'scale');
  assert.match(await page.textContent('#scale-card'), /24\.0 × 18\.0 in sheet/);
});

test('partitions: four runs measure 180 LF', async () => {
  await arm('Interior partitions');
  for (const [a, b] of truth.partitions.segmentsPt) { await click(a); await click(b); await page.keyboard.press('Enter'); }
  await page.waitForSelector('#overlay .fresh-line', { state: 'attached', timeout: 3000 }); // a finished run animates in (attached: a straight line has no height to be 'visible')
  const r = (await rows())['Interior partitions'];
  assert.equal(r.items, 4);
  within(r.net, truth.partitions.totalLF, 0.01, 'partition LF');
  within(r.derived, truth.partitions.totalLF * 9, 0.01, 'wall area at 9 ft');
  within(r.billable, truth.partitions.totalLF * 9 * 1.05, 0.01, 'with 5% waste');
});

test('exterior walls: a closed run measures the perimeter, double-click finishes', async () => {
  await arm('Exterior walls');
  const b = truth.building.polygonPt;
  for (const p of [b[0], b[1], b[2], b[3]]) await click(p);
  const [x, y] = await screen(b[0]);
  await page.mouse.dblclick(x, y); // back to the start: the last point plus the first
  const r = (await rows())['Exterior walls'];
  within(r.net, truth.building.perimeterLF, 0.01, 'perimeter LF');
});

test('rooms: rectangles measure 4,000 SF, and a deduction comes off', async () => {
  await arm('Flooring');
  await page.keyboard.press('r');
  for (const room of truth.rooms) { await click(room.polygonPt[0]); await click(room.polygonPt[2]); }
  let r = (await rows())['Flooring'];
  assert.equal(r.items, 6);
  within(r.net, truth.building.areaSF, 0.01, 'floor SF');
  // deduct the break room
  await page.keyboard.press('d');
  const br = truth.rooms.find((x) => x.name === 'BREAK ROOM');
  await click(br.polygonPt[0]); await click(br.polygonPt[2]);
  r = (await rows())['Flooring'];
  within(r.deduct, br.areaSF, 0.02, 'deducted SF');
  within(r.net, truth.building.areaSF - br.areaSF, 0.01, 'net floor SF');
  await page.keyboard.press('d'); await page.keyboard.press('r');
});

test('slab: area with a depth reports cubic yards', async () => {
  await arm('Slab, 4 in');
  await page.keyboard.press('r');
  const b = truth.building.polygonPt;
  await click(b[0]); await click(b[2]);
  const r = (await rows())['Slab, 4 in'];
  within(r.net, truth.building.areaSF, 0.01, 'slab SF');
  within(r.derived, (truth.building.areaSF * (4 / 12)) / 27, 0.01, 'slab CY'); // about 49.4 CY
  await page.keyboard.press('r');
});

test('counts: doors, windows and columns are exact', async () => {
  for (const [cond, key] of [['Doors', 'doors'], ['Windows', 'windows'], ['Columns', 'columns']]) {
    await arm(cond);
    for (const p of truth[key].centresPt) await click(p);
  }
  const r = await rows();
  assert.equal(r['Doors'].net, 9); assert.equal(r['Windows'].net, 8); assert.equal(r['Columns'].net, 6);
});

test('Copy for AI puts a readable summary on the clipboard', async () => {
  await page.click('#btn-ai-copy');
  await page.waitForFunction(() => /Copied/.test(document.querySelector('#btn-ai-copy').textContent));
  const clip = await page.evaluate(() => navigator.clipboard.readText());
  assert.match(clip, /^Below is a construction takeoff I measured in OpenTakeoff/);
  assert.match(clip, /\| Interior partitions \(length\) \| 180 LF/);
  assert.match(clip, /\| Doors \(count\) \| 9 EA/);
  assert.match(clip, /## Checks/);
  await page.click('#btn-ai');
  await page.waitForSelector('#dlg-ai[open]');
  assert.match(await page.textContent('#ai-cmd'), /claude mcp add sheetmeasure/);
  await page.click('#ai-copy-json');
  const json = JSON.parse(await page.evaluate(() => navigator.clipboard.readText()));
  assert.equal(json.app, 'sheetmeasure');
  assert.equal(json.project.items.length, (await S()).items);
  await page.keyboard.press('Escape');
});

test('undo and redo walk back through the work', async () => {
  const before = (await S()).items;
  await page.keyboard.press('Escape');
  await page.keyboard.press('Control+z');
  assert.equal((await S()).items, before - 1);
  await page.keyboard.press('Control+Shift+z');
  assert.equal((await S()).items, before);
});

test('select and delete a measurement', async () => {
  await page.keyboard.press('v');
  const col = truth.columns.centresPt[0];
  await click(col);
  await page.waitForFunction(() => window.__takeoff.S.selected);
  const before = (await S()).items;
  await page.keyboard.press('Delete');
  assert.equal((await S()).items, before - 1);
  await page.keyboard.press('Control+z');
  assert.equal((await S()).items, before);
});

test('calibrating on the 80 ft dimension string gives the same scale', async () => {
  const y = truth.building.heightFt + 6; // the dimension line, 6 ft below the building
  const px = (x, yy) => [(30 + x) * 9, (40 + yy) * 9];
  await page.click('#btn-calibrate');
  await click(px(0, y)); await click(px(80, y));
  await page.fill('#k-dist', `80'-0"`);
  await page.click('#k-apply');
  const s = await S();
  assert.equal(s.scale.source, 'calibrated');
  within(s.scale.mPerPt, (8 * 0.3048) / 72, 0.01, 'calibrated scale');
  // go back to the stated scale for the rest
  await page.selectOption('#scale-preset', { label: '1/8" = 1\'-0"' });
  assert.equal((await S()).scale.source, 'preset');
});

test('summary CSV carries the numbers', async () => {
  const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#btn-csv')]);
  const file = path.join(os.tmpdir(), 'takeoff-summary.csv');
  await dl.saveAs(file);
  const csv = fs.readFileSync(file, 'utf8').replace(/^﻿/, '').split(/\r?\n/);
  assert.ok(csv[0].startsWith('Condition,Type,Items'));
  const doors = csv.find((l) => l.startsWith('Doors,'));
  assert.ok(doors && doors.split(',')[5] === '9', doors);
  const part = csv.find((l) => l.startsWith('Interior partitions'));
  within(+part.split(',')[5], 180, 0.01, 'CSV partition LF');
});

test('measurements survive a reload', async () => {
  const items = (await S()).items;
  await page.waitForTimeout(500); // autosave debounce
  await page.reload();
  await page.click('#empty-sample');
  await page.waitForFunction(() => window.__takeoff.ready());
  assert.equal((await S()).items, items);
  assert.match(await page.textContent('#status-msg'), /Restored \d+ measurements/);
});

test('Save writes a project file and Load restores it', async () => {
  const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#btn-save')]);
  const file = path.join(os.tmpdir(), 'takeoff-test.takeoff.json');
  await dl.saveAs(file);
  const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.equal(saved.app, 'sheetmeasure');
  assert.equal(saved.fingerprint.name, 'sample-plan.pdf');
  const items = (await S()).items;
  assert.equal(saved.project.items.length, items);
  // remove two measurements, then load the file back
  await page.keyboard.press('v'); await page.keyboard.press('Escape');
  await click(truth.doors.centresPt[1]); await page.keyboard.press('Delete');
  await click(truth.columns.centresPt[1]); await page.keyboard.press('Delete');
  assert.equal((await S()).items, items - 2);
  await page.setInputFiles('#file-json', file);
  await page.waitForFunction((n) => window.__takeoff.S.project.items.length === n, items);
  assert.equal((await S()).items, items);
});

test('Page PNG exports the sheet with the measurements on it', async () => {
  const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#btn-png')]);
  const file = path.join(os.tmpdir(), 'takeoff-page.png');
  await dl.saveAs(file);
  const png = fs.readFileSync(file);
  assert.equal(png.subarray(1, 4).toString(), 'PNG');
  const w = png.readUInt32BE(16), h = png.readUInt32BE(20);
  assert.ok(w > 800 && h > 600 && Math.abs(w / h - 1728 / 1296) < 0.01, `png ${w}x${h}`);
});

test('editing: drag a point, move a shape, add and remove a point, each one undo step', async () => {
  const state = () => page.evaluate(() => { const S = window.__takeoff.S; const c = S.project.conditions.find((x) => x.name === 'Interior partitions'); return S.project.items.filter((i) => i.cond === c.id)[3].pts.map((p) => p.slice()); });
  await page.keyboard.press('v'); await page.keyboard.press('Escape');
  const [a, b] = truth.partitions.segmentsPt[3]; // 30 ft run between the conference and break rooms
  const quarter = [a[0] + (b[0] - a[0]) * 0.3, a[1]];
  await click(quarter);
  const before = await state();
  // drag the end point 45 pt (5 ft) down
  await page.keyboard.press('s'); // snap off
  let [x, y] = await screen(b); const [x2, y2] = await screen([b[0], b[1] + 45]);
  await page.mouse.move(x, y); await page.mouse.down(); await page.mouse.move(x2, y2, { steps: 6 }); await page.mouse.up();
  let now = await state();
  assert.ok(Math.abs(now[1][1] - (b[1] + 45)) < 2.5, JSON.stringify(now));
  assert.deepEqual(now[0], before[0]);
  await page.keyboard.press('Control+z');
  assert.deepEqual(await state(), before);
  // move the whole run
  await click(quarter);
  [x, y] = await screen(quarter); const [x3, y3] = await screen([quarter[0], quarter[1] - 36]);
  await page.mouse.move(x, y); await page.mouse.down(); await page.mouse.move(x3, y3, { steps: 6 }); await page.mouse.up();
  now = await state();
  assert.ok(Math.abs((before[0][1] - now[0][1]) - 36) < 2.5 && Math.abs((before[1][1] - now[1][1]) - 36) < 2.5, JSON.stringify(now));
  await page.keyboard.press('Control+z');
  // double-click an edge to add a point, Alt-click it to remove it
  await click(quarter);
  [x, y] = await screen(quarter);
  await page.waitForTimeout(600);
  await page.mouse.dblclick(x, y);
  assert.equal((await state()).length, 3);
  await page.waitForTimeout(600);
  await page.keyboard.down('Alt'); await page.mouse.click(x, y); await page.keyboard.up('Alt');
  assert.deepEqual((await state()).length, 2);
  await page.keyboard.press('s');
});

test('pitch on an area condition multiplies the area, and the Excel export downloads', async () => {
  await page.locator('.cond-wrap', { hasText: 'Slab, 4 in' }).hover();
  await page.locator('[aria-label="Edit Slab, 4 in"]').click();
  await page.fill('#c-slope', '6');
  await page.click('#c-save');
  within((await rows())['Slab, 4 in'].net, truth.building.areaSF * Math.sqrt(1.25), 0.01, 'sloped SF');
  assert.match(await page.textContent('#results'), /1\.118 \(6 in 12\)/);
  const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#btn-xlsx')]);
  const file = path.join(os.tmpdir(), 'takeoff-test.xlsx');
  await dl.saveAs(file);
  assert.equal(fs.readFileSync(file).subarray(0, 2).toString(), 'PK');
  await page.keyboard.press('Control+z');
});

test('metric: switching units converts heights and reports metres', async () => {
  await page.selectOption('#units', 'metric');
  const r = await rows();
  assert.equal(r['Interior partitions'].unit, 'm');
  within(r['Interior partitions'].net, 180 * 0.3048, 0.01, 'partition metres');
  await page.selectOption('#units', 'imperial');
});

test('dark scheme renders', async () => {
  if (!SHOTS) return;
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.keyboard.press('Escape');
  await page.waitForTimeout(400);
  await page.screenshot({ path: path.join(SHOTS, 'dark.png') });
  await page.emulateMedia({ colorScheme: 'light' });
});

test('screenshot for the README: a clean takeoff', async () => {
  if (!SHOTS) return;
  await page.evaluate(() => { window.__takeoff.S.fp = null; localStorage.clear(); }); // fp null: the unload autosave must not write the old project back
  await page.reload();
  await page.click('#empty-sample');
  await page.waitForFunction(() => window.__takeoff.ready());
  await arm('Interior partitions');
  for (const [a, b] of truth.partitions.segmentsPt) { await click(a); await click(b); await page.keyboard.press('Enter'); }
  await arm('Flooring');
  await page.keyboard.press('r');
  for (const room of truth.rooms) { await click(room.polygonPt[0]); await click(room.polygonPt[2]); }
  await page.keyboard.press('r');
  await arm('Doors');
  for (const p of truth.doors.centresPt) await click(p);
  await page.keyboard.press('Escape');
  await page.mouse.move(5, 5);
  await page.waitForTimeout(300);
  await page.screenshot({ path: path.join(SHOTS, 'hero.png') });
  assert.equal((await rows())['Doors'].net, 9);
});

test('a DXF dropped into the app is drawn and measured, with the entity behind each number', async () => {
  const lines = ['0', 'SECTION', '2', 'HEADER', '9', '$INSUNITS', '70', '4', '0', 'ENDSEC', '0', 'SECTION', '2', 'ENTITIES',
    '0', 'LWPOLYLINE', '5', 'A1', '8', 'ROOMS', '90', '4', '70', '1', '10', '0', '20', '0', '10', '8000', '20', '0', '10', '8000', '20', '5000', '10', '0', '20', '5000',
    '0', 'LINE', '5', 'B2', '8', 'WALLS', '10', '0', '20', '0', '11', '8000', '21', '0', '0', 'ENDSEC', '0', 'EOF'];
  await page.setInputFiles('#file-pdf', { name: 'plan.dxf', mimeType: 'application/dxf', buffer: Buffer.from(lines.join('\n')) });
  await page.waitForFunction(() => window.__takeoff.S.fp && window.__takeoff.S.fp.name === 'plan.dxf' && window.__takeoff.S.project.items.length === 2);
  const r = await rows();
  within(r['ROOMS areas'].net, 40, 0.001, 'room area');
  within(r['WALLS runs'].net, 8, 0.001, 'wall run');
  if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'dxf.png') });
});

test('one click inside a room of the sample plan measures it', async () => {
  await page.click('#empty-sample, #btn-sample');
  await page.waitForFunction(() => window.__takeoff.ready() && window.__takeoff.S.fp.name.includes('sample'));
  await page.waitForTimeout(600);
  await page.evaluate(() => { window.__takeoff.S.project.items.length = 0; });
  const sheet = JSON.parse(fs.readFileSync(path.join(root, 'samples', 'sample-plan.truth.json'), 'utf8'));
  await arm((await page.locator('.cond').allTextContents()).find((t) => /floor|carpet|tile/i.test(t)).replace(/m²|SF|ft²/g, '').trim());
  await page.click('#t-fill');
  const out = [];
  for (const ft of [[10, 10], [65, 10], [65, 35], [20, 35], [40, 45]]) {
    const before = await S();
    await click([270 + ft[0] * sheet.sheet.ptPerFt, 360 + ft[1] * sheet.sheet.ptPerFt]);
    await page.waitForTimeout(900);
    const after = await S();
    out.push(after.items > before.items ? await page.evaluate(() => { const t = window.__takeoff.S.project; const it = t.items.at(-1); return { n: it.pts.length, src: it.src.type }; }) : await page.textContent('#status-msg'));
    if (after.items > before.items) assert.equal(out.at(-1).src, 'one-click fill');
  }
  // inside-face areas of the four rooms clicked (the sample's walls are 6 in thick); door swings take a small bite
  const got = await page.evaluate(() => { const t = window.__takeoff.S.project; const floor = window.__takeoff.summary().find((r) => r.cond.id === t.items.at(-1).cond); return { net: floor.net, items: t.items.length }; });
  assert.equal(got.items, 4, 'the click on a column adds nothing');
  within(got.net, 1460 + 575 + 575 + 380, 0.02, 'four rooms');
  if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'fill.png') });
});

test('boxing one door on the sample plan counts the others, and Undo takes them back', async () => {
  await page.click('#btn-sample');
  await page.waitForFunction(() => window.__takeoff.ready());
  await page.waitForTimeout(600);
  await page.evaluate(() => { window.__takeoff.S.project.items.length = 0; });
  const truth = JSON.parse(fs.readFileSync(path.join(root, 'samples', 'sample-plan.truth.json'), 'utf8'));
  await arm('Doors');
  await page.click('#t-find');
  // the first door: its leaf and swing sit above the wall it opens in
  const [x, y] = truth.doors.centresPt[0];
  await click([x - 16, y - 29]); await click([x + 16, y - 1]);
  await page.waitForTimeout(3000);
  const marks = await page.evaluate(() => window.__takeoff.S.project.items.map((i) => i.pts[0]));
  const near = truth.doors.centresPt.map(([cx, cy]) => marks.filter(([mx, my]) => Math.hypot(mx - cx, my - cy) < 30).length);
  assert.deepEqual(near, truth.doors.centresPt.map(() => 1), JSON.stringify([marks, await page.textContent('#status-msg')]));
  assert.equal(marks.length, truth.doors.count);
  if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'find.png') });
  await page.click('#t-undo');
  assert.equal(await page.evaluate(() => window.__takeoff.S.project.items.length), 0);
});
