/* Draws samples/sample-plan.pdf: a fictional 80 ft x 50 ft tenant fit-out at 1/8" = 1'-0" on a 24 x 18 in sheet, plus
 * samples/sample-plan.truth.json with the exact quantities it contains. The tests measure the drawing in a real browser and compare.
 *
 *   npm i --no-save playwright-core && node scripts/make-sample.js        (needs Google Chrome)
 *
 * Geometry is written in feet. One foot is 9 PDF points on this sheet (1/8 inch of paper = 9 points), so the drawing is exact.
 */
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright-core');

const OX = 30, OY = 40;           // building origin on the sheet, in feet
const W = 80, H = 50;             // building size
const PT_PER_FT = 9;
const SHEET = { w: 192, h: 144 }; // 24 in x 18 in at 8 ft per inch

// Partitions (building coordinates, feet). They run through door openings, as a takeoff measures them: gross, with openings counted separately.
const partitions = [
  [[50, 0], [50, 50]],  // between the open office / conference / break room and the bottom row
  [[0, 30], [80, 30]],  // between the top and bottom rows
  [[30, 30], [30, 50]], // reception | storage
  [[50, 20], [80, 20]], // conference | break room
];
const rooms = [
  { name: 'OPEN OFFICE', no: '101', x: 0, y: 0, w: 50, h: 30 },
  { name: 'CONFERENCE', no: '102', x: 50, y: 0, w: 30, h: 20 },
  { name: 'BREAK ROOM', no: '103', x: 50, y: 20, w: 30, h: 10 },
  { name: 'RECEPTION', no: '104', x: 0, y: 30, w: 30, h: 20 },
  { name: 'STORAGE', no: '105', x: 30, y: 30, w: 20, h: 20 },
  { name: 'RESTROOMS', no: '106', x: 50, y: 30, w: 30, h: 20 },
];
// Doors: [centre x, centre y, orientation of the wall it sits in]. Width 3 ft.
const doors = [
  [13.5, 30, 'h'], [39.5, 30, 'h'], [61.5, 30, 'h'], [50, 9.5, 'v'], [50, 23.5, 'v'], [30, 41.5, 'v'], [50, 41.5, 'v'], [10, 50, 'h'], [0, 13.5, 'v'],
];
const windows = [[15, 0, 'h'], [35, 0, 'h'], [65, 0, 'h'], [80, 10, 'v'], [80, 40, 'v'], [0, 38, 'v'], [40, 50, 'h'], [65, 50, 'h']]; // width 5 ft
const columns = [[15, 10], [35, 10], [15, 24], [35, 24], [65, 10], [65, 40]];

const f = (n) => +n.toFixed(3);
const X = (x) => f(OX + x), Y = (y) => f(OY + y);

function svg() {
  const o = [];
  const line = (x1, y1, x2, y2, w, c = '#111', extra = '') => o.push(`<line x1="${X(x1)}" y1="${Y(y1)}" x2="${X(x2)}" y2="${Y(y2)}" stroke="${c}" stroke-width="${w}" ${extra}/>`);
  const text = (x, y, s, size, extra = '') => o.push(`<text x="${f(x)}" y="${f(y)}" font-size="${size}" font-family="Helvetica, Arial, sans-serif" ${extra}>${s}</text>`);

  o.push(`<rect x="0" y="0" width="${SHEET.w}" height="${SHEET.h}" fill="#fff"/>`);
  o.push(`<rect x="3" y="3" width="${SHEET.w - 6}" height="${SHEET.h - 6}" fill="none" stroke="#111" stroke-width="0.25"/>`);

  // light structural grid with bubbles
  [[0, 'A'], [50, 'B'], [80, 'C']].forEach(([x, l]) => { line(x, -10, x, H + 12, 0.08, '#999', 'stroke-dasharray="1.5 0.8"'); o.push(`<circle cx="${X(x)}" cy="${Y(-12.5)}" r="2" fill="#fff" stroke="#111" stroke-width="0.15"/>`); text(X(x) - 0.75, Y(-11.8), l, 2, 'font-weight="700"'); });
  [[0, '1'], [30, '2'], [50, '3']].forEach(([y, l]) => { line(-10, y, W + 12, y, 0.08, '#999', 'stroke-dasharray="1.5 0.8"'); o.push(`<circle cx="${X(W + 14.5)}" cy="${Y(y)}" r="2" fill="#fff" stroke="#111" stroke-width="0.15"/>`); text(X(W + 14.5) - 0.6, Y(y) + 0.7, l, 2, 'font-weight="700"'); });

  // room fills (very light) so the rooms read as spaces
  rooms.forEach((r) => o.push(`<rect x="${X(r.x)}" y="${Y(r.y)}" width="${r.w}" height="${r.h}" fill="#f4f6f8"/>`));

  // walls
  partitions.forEach(([a, b]) => line(a[0], a[1], b[0], b[1], 0.5, '#222'));
  o.push(`<rect x="${X(0)}" y="${Y(0)}" width="${W}" height="${H}" fill="none" stroke="#000" stroke-width="0.9"/>`);

  // openings: a white gap over the wall, then the door leaf and swing, or the window glazing
  doors.forEach(([cx, cy, ori]) => {
    if (ori === 'h') {
      o.push(`<rect x="${X(cx - 1.5)}" y="${Y(cy - 0.6)}" width="3" height="1.2" fill="#fff"/>`);
      o.push(`<line x1="${X(cx - 1.5)}" y1="${Y(cy)}" x2="${X(cx - 1.5)}" y2="${Y(cy - 3)}" stroke="#222" stroke-width="0.15"/>`);
      o.push(`<path d="M ${X(cx - 1.5)} ${Y(cy - 3)} A 3 3 0 0 1 ${X(cx + 1.5)} ${Y(cy)}" fill="none" stroke="#666" stroke-width="0.1"/>`);
    } else {
      o.push(`<rect x="${X(cx - 0.6)}" y="${Y(cy - 1.5)}" width="1.2" height="3" fill="#fff"/>`);
      o.push(`<line x1="${X(cx)}" y1="${Y(cy - 1.5)}" x2="${X(cx + 3)}" y2="${Y(cy - 1.5)}" stroke="#222" stroke-width="0.15"/>`);
      o.push(`<path d="M ${X(cx + 3)} ${Y(cy - 1.5)} A 3 3 0 0 1 ${X(cx)} ${Y(cy + 1.5)}" fill="none" stroke="#666" stroke-width="0.1"/>`);
    }
  });
  windows.forEach(([cx, cy, ori]) => {
    if (ori === 'h') { o.push(`<rect x="${X(cx - 2.5)}" y="${Y(cy - 0.6)}" width="5" height="1.2" fill="#fff"/>`); [-0.3, 0, 0.3].forEach((d) => line(cx - 2.5, cy + d, cx + 2.5, cy + d, 0.07, '#444')); }
    else { o.push(`<rect x="${X(cx - 0.6)}" y="${Y(cy - 2.5)}" width="1.2" height="5" fill="#fff"/>`); [-0.3, 0, 0.3].forEach((d) => line(cx + d, cy - 2.5, cx + d, cy + 2.5, 0.07, '#444')); }
  });
  columns.forEach(([cx, cy]) => { o.push(`<circle cx="${X(cx)}" cy="${Y(cy)}" r="0.75" fill="#555" stroke="#000" stroke-width="0.1"/>`); });

  // room names
  rooms.forEach((r) => {
    const cx = X(r.x + r.w / 2), cy = Y(r.y + r.h / 2);
    text(cx - r.name.length * 0.52, cy, r.name, 1.7, 'font-weight="700" fill="#222"');
    text(cx - 0.9, cy + 2.4, r.no, 1.5, 'fill="#555"');
  });

  // dimension strings
  line(0, H + 6, W, H + 6, 0.12, '#222'); line(0, H + 5, 0, H + 7, 0.12); line(W, H + 5, W, H + 7, 0.12);
  text(X(W / 2) - 3.2, Y(H + 5.2), `80'-0"`, 1.8, 'fill="#222"');
  line(W + 6, 0, W + 6, H, 0.12, '#222'); line(W + 5, 0, W + 7, 0, 0.12); line(W + 5, H, W + 7, H, 0.12);
  o.push(`<text transform="translate(${X(W + 5.2)} ${Y(H / 2 + 3.2)}) rotate(-90)" font-size="1.8" font-family="Helvetica, Arial, sans-serif" fill="#222">50'-0"</text>`);

  text(X(0), Y(-17), 'FIRST FLOOR PLAN', 3, 'font-weight="700"');
  text(X(0), Y(-14.2), `SCALE: 1/8" = 1'-0"`, 1.7, 'fill="#333"');

  // scale bar (0 - 10 - 20 ft)
  const bx = X(0), by = Y(H + 14);
  o.push(`<rect x="${bx}" y="${by}" width="10" height="0.9" fill="#111"/><rect x="${bx + 10}" y="${by}" width="10" height="0.9" fill="#fff" stroke="#111" stroke-width="0.1"/>`);
  ['0', '10', '20 FT'].forEach((s, i) => text(bx + i * 10 - 0.5, by + 3, s, 1.3));

  // north arrow
  o.push(`<g transform="translate(${X(W + 28)} ${Y(-6)})"><circle r="3.2" fill="none" stroke="#111" stroke-width="0.15"/><path d="M0 -2.6 L1.2 1.6 L0 0.9 L-1.2 1.6 Z" fill="#111"/></g>`);
  text(X(W + 27.5), Y(-10.2), 'N', 1.6, 'font-weight="700"');

  // title block
  const tx = 146, ty = 103;
  o.push(`<rect x="${tx}" y="${ty}" width="43" height="38" fill="none" stroke="#111" stroke-width="0.25"/>`);
  [[0, 'SAMPLE DRAWING', 2, 700], [4, 'Fictional tenant fit-out,', 1.35, 400], [6, 'drawn to test Open Takeoff.', 1.35, 400], [10, 'PROJECT', 1.1, 400], [12.5, 'Sample Office Fit-Out', 1.8, 700], [17, 'SHEET TITLE', 1.1, 400], [19.5, 'First Floor Plan', 1.8, 700], [24, 'SCALE', 1.1, 400], [26.5, `1/8" = 1'-0"`, 1.8, 700], [30.5, 'SHEET A-101', 1.8, 700]]
    .forEach(([dy, s, size, wt]) => text(tx + 1.5, ty + 3 + dy, s, size, `font-weight="${wt}"`));
  return `<svg xmlns="http://www.w3.org/2000/svg" width="24in" height="18in" viewBox="0 0 ${SHEET.w} ${SHEET.h}">${o.join('')}</svg>`;
}

function truth() {
  const pt = (x, y) => [f((OX + x) * PT_PER_FT), f((OY + y) * PT_PER_FT)];
  const rect = (r) => [pt(r.x, r.y), pt(r.x + r.w, r.y), pt(r.x + r.w, r.y + r.h), pt(r.x, r.y + r.h)];
  const lf = (a, b) => Math.hypot(b[0] - a[0], b[1] - a[1]);
  return {
    note: 'Quantities in the drawing, for the tests. Points are PDF points from the top-left of the sheet (1 ft = 9 pt). Partitions are gross (door openings are not deducted).',
    sheet: { widthPt: SHEET.w * PT_PER_FT, heightPt: SHEET.h * PT_PER_FT, scaleText: `1/8" = 1'-0"`, ptPerFt: PT_PER_FT },
    building: { polygonPt: rect({ x: 0, y: 0, w: W, h: H }), widthFt: W, heightFt: H, areaSF: W * H, perimeterLF: 2 * (W + H) },
    partitions: { segmentsPt: partitions.map(([a, b]) => [pt(...a), pt(...b)]), totalLF: partitions.reduce((s, [a, b]) => s + lf(a, b), 0) },
    rooms: rooms.map((r) => ({ name: r.name, no: r.no, polygonPt: rect(r), areaSF: r.w * r.h })),
    doors: { count: doors.length, centresPt: doors.map(([x, y]) => pt(x, y)) },
    windows: { count: windows.length, centresPt: windows.map(([x, y]) => pt(x, y)) },
    columns: { count: columns.length, centresPt: columns.map(([x, y]) => pt(x, y)) },
  };
}

(async () => {
  const out = path.join(__dirname, '..', 'samples');
  fs.mkdirSync(out, { recursive: true });
  const html = `<!doctype html><html><head><meta charset="utf-8"><style>@page{size:24in 18in;margin:0}html,body{margin:0;padding:0}svg{display:block}</style></head><body>${svg()}</body></html>`;
  const b = await chromium.launch({ executablePath: process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' });
  const p = await b.newPage();
  await p.setContent(html);
  await p.pdf({ path: path.join(out, 'sample-plan.pdf'), preferCSSPageSize: true, printBackground: true });
  await b.close();
  fs.writeFileSync(path.join(out, 'sample-plan.truth.json'), JSON.stringify(truth(), null, 1) + '\n');
  const t = truth();
  console.log('sample-plan.pdf written; partitions', t.partitions.totalLF, 'LF, perimeter', t.building.perimeterLF, 'LF, rooms', t.rooms.map((r) => r.areaSF).join('+'), '=', t.building.areaSF, 'SF');
})();
