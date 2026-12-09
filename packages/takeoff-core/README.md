# @constructelligence/takeoff-core

The measurement maths behind [Sheetmeasure](https://constructelligence.co/guides/free-pdf-takeoff-tool/), as a library: **drawing scales, typed dimensions, lengths and areas on a PDF plan, and quantities with waste and cost.** Plain functions on plain data, written in JavaScript with TypeScript types, **no dependencies**, no DOM. It runs in Node and in the browser.

If you are building an estimating tool, a plan viewer or a quantity checker, this is the part that is easy to get subtly wrong: `1/8" = 1'-0"` is 8 feet per paper inch, a PDF point is 1/72 inch, a deduction must never take a quantity below zero, and `12'-6"` is 12.5 feet.

```bash
npm install @constructelligence/takeoff-core
```

```js
import core from '@constructelligence/takeoff-core';          // or: const core = require('@constructelligence/takeoff-core')
const { scale, geometry, quantities, project } = core;         // named exports work too: import { scale } from '...'
```

## Read a dimension and a scale

```js
scale.parseLength(`12'-6"`) / scale.M_PER_FT;     // 12.5 (feet; parseLength returns metres)
scale.parseLength('3.2m');                        // 3.2
scale.parseLength('450mm');                       // 0.45
scale.parseLength('150', 'in');                   // bare numbers use the unit you give (default feet)

// The scales a sheet states in its own text, most frequent first
scale.parseScaleText(`FLOOR PLAN SCALE: 1/8" = 1'-0"   DETAIL 1" = 20'-0"`).scales;
// [{ label: '1/8" = 1\'-0"', mPerPt: 0.0338…, count: 1 }, { label: '1" = 20\'-0"', … }]

// Or calibrate from a distance you know: two picked points 720 pt apart are 80 ft apart
scale.fromCalibration(720, 80 * scale.M_PER_FT);  // metres per point
```

`parseScaleText` accepts only plausible scales (a time such as `1:30` is not read as `1:30`), and reports `notToScale: true` when the text says so.

## Measure

Points are in **PDF points** (1/72 inch of the sheet) from the top-left of the page.

```js
geometry.polylineLength([[0, 0], [3, 4], [3, 10]]);               // 11
geometry.polygonArea([[0, 0], [10, 0], [10, 5], [0, 5]]);         // 50
geometry.polygonArea([[0, 0], [10, 0], [10, 5], [5, 5], [5, 10], [0, 10]]); // 75 (an L shape)
geometry.constrain([10, 1.2], [0, 0], 45);                        // snaps the direction to 0°, 45°, 90°…
```

## Quantities with their working

A project is conditions (what you measure), a scale per page, and measurements.

```js
const p = project.emptyProject('imperial');
p.conditions = [{ id: 'w', name: 'Partitions', type: 'length', color: '#ff9f0a', height: 9, depth: null, waste: 5, cost: 3 }];
p.scales = { 1: { mPerPt: scale.fromFeetPerInch(8), label: `1/8" = 1'-0"` } };   // 1/8" = 1'-0" is 8 ft per paper inch
p.items = [{ id: 'a', cond: 'w', page: 1, pts: [[0, 0], [900, 0]] }];             // 900 pt = 12.5 in of sheet = 100 ft

const [row] = quantities.summarize(p);
row.net;               // 100          (LF)
row.derived;           // { qty: 900, unit: 'SF', note: '100 LF × 9 ft high' }   wall area from the height
row.billable.qty;      // 945          (900 SF + 5% waste)
row.cost;              // 2835         (945 × 3)

quantities.formatQty(1234.5, 'SF');   // '1,235 SF'
quantities.summaryCsv(p);             // one line per condition
quantities.detailCsv(p);              // one line per measurement, so a number traces back to the drawing
```

- **Deductions:** an area item with `deduct: true` is subtracted from its condition, and the net never goes below zero.
- **Depth:** an area condition with a `depth` (inches, or millimetres in metric) also gives volume: cubic yards, or m³.
- **No scale, no number:** a measurement on a page with no scale is flagged (`row.unscaled`) and not counted. It is never guessed.
- **Pitched areas:** set `slope` (degrees) on an area condition and the plan area is multiplied up to the surface: `quantities.degFromPitch(6)` is a 6 in 12 roof, a factor of 1.118.
- **Metric:** `project.emptyProject('metric')` reports m, m² and m³; heights are metres and depths millimetres.

## Check a takeoff

```js
quantities.audit(p);     // [{ level: 'warn' | 'info', message }, ...]
quantities.aiSummary(p); // a plain-text summary with the working, to paste into a chat
```

`audit` looks for pages with measurements but no scale, conditions with nothing measured, deductions as large as the area, walls with no height, count markers placed almost on top of each other, and stray tiny shapes. They are heuristics and questions to ask, not proof of an error.

## Read a saved takeoff safely

```js
const p = project.cleanProject(JSON.parse(fileText).project);   // throws if it is not a project; drops malformed items
```

`cleanProject` and `cleanCondition` are what Sheetmeasure and its [MCP server](https://github.com/constructelligence-lab/sheetmeasure/blob/main/docs/AI.md) use on any file they read.

## What it is not

- **It measures what you give it.** It does not read a PDF, find items on a drawing or recognise symbols. Combine it with a PDF renderer such as PDF.js for that.
- **Scale presets assume a PDF printed at full sheet size.** A drawing shrunk onto a letter page needs calibrating on a known dimension.
- **Waste, heights, depths and costs are your inputs.** The library does arithmetic on them. It supplies no industry rates.
- **Precision is the precision of your points.** On a 1/8" scale, one screen pixel at 55% zoom is about 0.2 ft.

## Tested

The package ships exactly the modules the Sheetmeasure app runs (`src/` in the repository is the source of truth, and a test fails if the copies drift). They are covered by unit tests, and the app is tested end to end in a browser against a sample plan with known quantities.

## Licence

MIT. Part of [Sheetmeasure](https://github.com/constructelligence-lab/sheetmeasure), made by [Constructelligence](https://constructelligence.co).
