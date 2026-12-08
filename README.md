# Open Takeoff

**Free, open-source construction takeoff in your browser.** Open a PDF plan, set the scale, measure lengths, areas and counts, and export the quantities. The PDF never leaves your machine: no server, no account, no upload.

<p align="center">
  <img src="assets/screenshots/hero.png" alt="Open Takeoff measuring a floor plan: partitions in linear feet, rooms in square feet and doors counted, with the quantities listed on the right" width="100%">
</p>

![licence](https://img.shields.io/badge/licence-MIT-6e7781) ![dependencies](https://img.shields.io/badge/runtime%20dependencies-none-2ea043) ![network](https://img.shields.io/badge/network-none-2ea043) ![tests](https://img.shields.io/badge/tests-unit%20%2B%20end--to--end-1f6feb)

**Try it:** <https://constructelligence-lab.github.io/open-takeoff/> (hosted on GitHub Pages), or run it yourself in one command (below). Click **Try the sample** to measure a fictional tenant fit-out whose quantities are known.

## What it does

- **Measure on a PDF plan.** Linear runs (walls, pipe, curb), areas (floors, slab, roof) with rectangles or polygons, and counts (doors, fixtures, columns).
- **Set the scale three ways.** Pick a preset (architectural, engineering, metric), use the scale the sheet states (read from its text), or click two points a known distance apart and type the distance (`80'-0"`, `12.5`, `3.2m`).
- **Conditions, like a real takeoff.** Each condition has a colour, a type, and optional **height** (wall area from length), **depth** (volume from area), **waste %** and **unit cost**. Quantities show their working: `180 LF × 9 ft high = 1,620 SF, +5% waste = 1,701 SF`.
- **Deductions.** Draw an opening or void in Deduct mode and it comes off the area.
- **Export.** Summary CSV (one line per condition), detail CSV (one line per measurement, so every number can be traced), copy-to-Excel, a PNG of the page with the measurements on it, and a `.takeoff.json` you can save and reload.
- **Imperial and metric.** LF / SF / CY / EA, or m / m² / m³.
- **Private and offline.** Everything runs in the page. Measurements are kept in your browser's local storage and in files you save.
- **Keyboard-friendly.** `V` select, `H` or `Space` pan, `R` rectangle, `D` deduct, `S` snap, `L` labels, `Shift` locks to 45°, `Enter` finishes, `Esc` cancels, `⌘/Ctrl+Z` undo, `⌘/Ctrl+wheel` zoom.

| Start | Dark mode |
| --- | --- |
| <img src="assets/screenshots/empty.png" alt="Start screen with a drop zone for a PDF drawing" width="100%"> | <img src="assets/screenshots/dark.png" alt="Open Takeoff in dark mode with a measured plan" width="100%"> |

## Run it

```bash
git clone https://github.com/constructelligence-lab/open-takeoff.git
cd open-takeoff
npm start            # serves http://localhost:5174 with a tiny built-in server (no install needed)
```

Any static server works (`python3 -m http.server`). It needs `http://`, not `file://`, so the PDF worker can load. There is no build step and nothing to install to use it.

## Is it right?

A takeoff tool that gets the numbers wrong is worse than none, so the numbers are tested:

- **Unit tests** (`npm test`) cover the geometry, scale parsing (`1/8" = 1'-0"`, `1:100`, `12'-6"`) and every quantity rule, with answers worked by hand.
- **An end-to-end test** (`npm run test:e2e`) opens a generated sample plan in Chrome, measures it with real mouse clicks, and requires the quantities to match the drawing: 180 LF of partitions, 260 LF of perimeter, 4,000 SF of floor in six rooms, a 300 SF deduction, 49.4 CY of slab, 9 doors, 8 windows and 6 columns, to within 1% (2% for the small deduction; counts are exact). It also checks calibrating on a dimension string, undo and redo, selecting and deleting, CSV export, saving and loading a project file, reloading the page, the PNG export and metric units.

Limits you should know: precision depends on zoom (at 55% zoom one pixel is about 0.2 ft at 1/8" scale, so zoom in for short runs); the scale presets assume the PDF page is the full-size sheet; it measures what you click and reads nothing from the drawing except the scale text. Check one dimension you know before trusting a sheet. [How it works](docs/HOW-IT-WORKS.md) explains the maths, the project file and the limits in full.

Tested in Chrome. Firefox and Safari should work (standard PDF.js, SVG and canvas) but are not covered by the automated tests yet.

## What is not here yet

No automatic takeoff or symbol search, no curves or arcs, no slope or pitch factor, no editing a measurement's points after drawing (delete and redraw), no layers or revisions, and the interface is not tuned for touch. These are the next things to build; issues and pull requests are welcome. Ideas, roughly in order of how often estimators ask for them:

1. Edit vertices of an existing measurement
2. Slope / pitch factor for roofs and ramps
3. Arcs and curved runs
4. Count by matching a symbol you pick (template matching)
5. Export to `.xlsx`
6. Page-to-page scale templates and revision overlays

## Project layout

```
index.html          the app
src/geometry.js     lengths, areas, snapping       (Node + browser, tested)
src/scale.js        scales, length parsing         (Node + browser, tested)
src/quantities.js   quantities, cost, CSV          (Node + browser, tested)
src/app.js          viewer, tools, panels
vendor/pdfjs/       PDF.js 3.11.174 (Apache-2.0)
samples/            sample plan + the quantities it contains
scripts/            static server, sample generator
tests/              unit and end-to-end tests
```

## Part of Constructelligence Lab

Open Takeoff is one of the open-source construction tools from [Constructelligence Lab](https://github.com/constructelligence-lab): see also [construction-mcp](https://github.com/constructelligence-lab/construction-mcp), [construction-data-migration](https://github.com/constructelligence-lab/construction-data-migration) and [construction-agent-skills](https://github.com/constructelligence-lab/construction-agent-skills).

## Licence

MIT, see [LICENSE](LICENSE). PDF.js is included under Apache-2.0, see [NOTICE.md](NOTICE.md). Contributions are welcome: see [CONTRIBUTING.md](CONTRIBUTING.md).
