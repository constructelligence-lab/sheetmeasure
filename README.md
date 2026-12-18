# OpenTakeoff

*Formerly Sheetmeasure. Not affiliated with [Kentucky-ai/opentakeoff](https://github.com/Kentucky-ai/opentakeoff), a separate takeoff, estimating and bidding application. The npm package and repository are still called `sheetmeasure`.*

**Guide, limits and install:** [constructelligence.co/guides/free-pdf-takeoff-tool/](https://constructelligence.co/guides/free-pdf-takeoff-tool/) · More tools: [open-source construction tools](https://constructelligence.co/guides/open-source-construction-tools/)

**Free, open-source construction takeoff in your browser.** Open a PDF plan, set the scale, measure lengths, areas and counts, and export the quantities. The PDF never leaves your machine: no server, no account, no upload.

<p align="center">
  <img src="assets/screenshots/hero.png" alt="OpenTakeoff measuring a floor plan: partitions in linear feet, rooms in square feet and doors counted, with the quantities listed on the right" width="100%">
</p>

![licence](https://img.shields.io/badge/licence-MIT-6e7781) ![dependencies](https://img.shields.io/badge/runtime%20dependencies-none-2ea043) ![network](https://img.shields.io/badge/network-none-2ea043) ![tests](https://img.shields.io/badge/tests-unit%20%2B%20end--to--end-1f6feb)

**Try it:** <https://constructelligence-lab.github.io/sheetmeasure/> (hosted on GitHub Pages), or run it yourself in one command (below). Click **Try the sample** to measure a fictional tenant fit-out whose quantities are known.

## What it does

- **Measure on a PDF plan.** Linear runs (walls, pipe, curb), areas (floors, slab, roof) with rectangles or polygons, and counts (doors, fixtures, columns).
- **Set the scale three ways.** Pick a preset (architectural, engineering, metric), use the scale the sheet states (read from its text), or click two points a known distance apart and type the distance (`80'-0"`, `12.5`, `3.2m`).
- **Conditions, like a real takeoff.** Each condition has a colour, a type, and optional **height** (wall area from length), **depth** (volume from area), **waste %** and **unit cost**. Quantities show their working: `180 LF × 9 ft high = 1,620 SF, +5% waste = 1,701 SF`.
- **Fix a measurement.** Drag it or any of its points; double-click an edge to add a point; Alt-click a point to remove it.
- **Pitched roofs and ramps.** Give an area condition a pitch (rise in 12) or a slope in degrees, and the plan area is multiplied up to the surface, with the factor shown.
- **Deductions.** Draw an opening or void in Deduct mode and it comes off the area.
- **Export.** An Excel workbook (summary and every measurement), summary CSV (one line per condition), detail CSV (one line per measurement, so every number can be traced), copy-to-Excel, a PNG of the page with the measurements on it, and a `.takeoff.json` you can save and reload.
- **Imperial and metric.** LF / SF / CY / EA, or m / m² / m³.
- **Works with AI tools.** **Copy for AI** puts the quantities, their working and a set of checks on your clipboard for Claude, ChatGPT or any chat. An included **MCP server** lets Claude Code, Claude Desktop and Cursor read, audit and edit your saved takeoffs. See [Use it with AI tools](#use-it-with-ai-tools-claude-code-and-mcp).
- **Private and offline.** Everything runs in the page. Measurements are kept in your browser's local storage and in files you save.
- **Keyboard-friendly.** `V` select, `H` or `Space` pan, `R` rectangle, `D` deduct, `S` snap, `L` labels, `Shift` locks to 45°, `Enter` finishes, `Esc` cancels, `⌘/Ctrl+Z` undo, `⌘/Ctrl+wheel` zoom.

| Start | Dark mode | AI tools |
| --- | --- | --- |
| <img src="assets/screenshots/empty.png" alt="Start screen with a drop zone for a PDF drawing" width="100%"> | <img src="assets/screenshots/dark.png" alt="OpenTakeoff in dark mode with a measured plan" width="100%"> | <img src="assets/screenshots/ai.png" alt="The AI dialog: copy a summary for an assistant, or connect Claude Code over MCP" width="100%"> |

## DXF drawings

Open an ASCII `.dxf` and you get a draft takeoff: line and polyline lengths and closed areas by layer, and block counts by name, scaled from the drawing's own units. Every row in the detail CSV names the entity it came from (type, handle, layer). The MCP tool `import_dxf` does the same without the app.

It measures model space only, including ellipses, splines with control points and arrays of blocks. Hidden and frozen layers are left out, exact duplicates are counted once, and grid, dimension, text and title-block layers are drawn but not measured (matched by layer name; the app names them). It does not measure inside blocks, and it does not read DWG, binary DXF or hatches. Check one dimension and delete the layers that are not quantities.

## One-click room area

Pick an area condition, press **One click** (F) and click inside a room. It traces the inside face of the surrounding lines on a PDF or DXF page, and the detail CSV records that the measurement came from a one-click fill. It works from the picture, not the drawing's objects, so check each outline: a doorway with no line across it lets the area spill into the next space, dashed lines are treated as solid, a space open to the sheet edge is refused, so is a click that would count an area twice, and door swings take a small bite out of the room (about 1.5% on the sample plan). Lengths and counts on PDF plans are still measured by hand.

## Find similar symbols

Pick a count condition, press **Find similar** (M) and box one door, window or fixture by clicking two opposite corners. Every copy on that page is marked, including turned and mirrored ones, and Undo removes them together. The detail CSV records them as matched symbols. It matches the drawing as printed, so a different size of the same thing is not counted (box it as well), and a symbol crossed by other lines can be missed. It searches one page at a time. Check the markers before you use the count.

## Run it

```bash
git clone https://github.com/constructelligence-lab/sheetmeasure.git
cd sheetmeasure
npm start            # serves http://localhost:5174 with a tiny built-in server (no install needed)
```

Any static server works (`python3 -m http.server`). It needs `http://`, not `file://`, so the PDF worker can load. There is no build step and nothing to install to use it.

## Use it with AI tools, Claude Code and MCP

OpenTakeoff does the measuring; an assistant is useful around it: checking a takeoff for omissions, drafting conditions, answering "does this add up?". Two ways to connect them, and nothing is sent anywhere unless you choose to.

**1. Copy for AI.** One click copies the quantities with their working, the scale, your assumptions and the app's checks as text, ready to paste into any chat.

**2. An MCP server** (`mcp/server.js`, no dependencies, no network) so Claude Code, Claude Desktop, Cursor and other [MCP](https://modelcontextprotocol.io) clients can work on your saved `.takeoff.json` files:

```bash
claude mcp add sheetmeasure -e TAKEOFF_DIR=$HOME/takeoffs -- npx -y sheetmeasure
```

Then ask: *"Audit my takeoff and tell me what to double-check before I price it,"* or *"add conditions for footings, slab and rebar to bid.takeoff.json."*

| Reads | Edits |
| --- | --- |
| `list_takeoff_files`, `get_quantities` (with working), `list_measurements`, `audit_takeoff`, `export_csv`, `parse_scale_text`, `convert_length` | `add_condition`, `set_scale`, `add_measurement` |

The server only touches `.takeoff.json` files inside one folder, never deletes anything, and every number it returns traces back to a measurement a person made. It does not read PDFs or find things on a drawing. Full setup for Claude Code, Claude Desktop and Cursor, the tool reference and example prompts: **[docs/AI.md](docs/AI.md)**. A fully measured `samples/sample-plan.takeoff.json` is included to try it on.

## Use the maths in your own app

The measurement maths (scales, dimensions, lengths, areas, quantities with waste and cost, the project model and its validation) is available as a library with TypeScript types and no dependencies: [`@constructelligence/takeoff-core`](packages/takeoff-core) (`npm install @constructelligence/takeoff-core`). It ships exactly the modules this app runs, and a test fails if the copies drift.

## Is it right?

A takeoff tool that gets the numbers wrong is worse than none, so the numbers are tested:

- **Unit tests** (`npm test`) cover the geometry, scale parsing (`1/8" = 1'-0"`, `1:100`, `12'-6"`) and every quantity rule, with answers worked by hand. They also drive the **MCP server** the way a client does (JSON-RPC over stdio): the quantities it returns, the files it writes, the audit findings, and that it refuses paths outside its folder.
- **An end-to-end test** (`npm run test:e2e`) opens a generated sample plan in Chrome, measures it with real mouse clicks, and requires the quantities to match the drawing: 180 LF of partitions, 260 LF of perimeter, 4,000 SF of floor in six rooms, a 300 SF deduction, 49.4 CY of slab, 9 doors, 8 windows and 6 columns, to within 1% (2% for the small deduction; counts are exact). It also checks calibrating on a dimension string, undo and redo, selecting and deleting, CSV export, saving and loading a project file, reloading the page, the PNG export and metric units.

Limits you should know: precision depends on zoom (at 55% zoom one pixel is about 0.2 ft at 1/8" scale, so zoom in for short runs); the scale presets assume the PDF page is the full-size sheet; it measures what you click and reads nothing from the drawing except the scale text. Check one dimension you know before trusting a sheet. [How it works](docs/HOW-IT-WORKS.md) explains the maths, the project file and the limits in full.

Tested in Chrome. Firefox and Safari should work (standard PDF.js, SVG and canvas) but are not covered by the automated tests yet.

## What is not here yet

No automatic takeoff or symbol search, no curves or arcs, no layers or revisions, and the interface is not tuned for touch. For automatic reading of drawings, estimating and bidding, use a fuller application. These are the next things to build; issues and pull requests are welcome. Ideas, roughly in order of how often estimators ask for them:

1. Arcs and curved runs
2. Count by matching a symbol you pick (template matching)
3. Work offline as an installable web app
4. Page-to-page scale templates and revision overlays

## Project layout

```
index.html          the app
src/geometry.js     lengths, areas, snapping       (Node + browser, tested)
src/scale.js        scales, length parsing         (Node + browser, tested)
src/quantities.js   quantities, cost, CSV, audit   (Node + browser, tested)
src/project.js      project model and file format  (Node + browser, tested)
src/app.js          viewer, tools, panels
mcp/server.js       MCP server for Claude Code and other clients
vendor/pdfjs/       PDF.js 3.11.174 (Apache-2.0)
samples/            sample plan + the quantities it contains
scripts/            static server, sample generators
docs/               how it works, using it with AI tools
tests/              unit and end-to-end tests
```

## Part of Constructelligence Lab

OpenTakeoff is one of the open-source construction tools from [Constructelligence Lab](https://github.com/constructelligence-lab): see also [construction-mcp](https://github.com/constructelligence-lab/construction-mcp), [construction-data-migration](https://github.com/constructelligence-lab/construction-data-migration) and [construction-agent-skills](https://github.com/constructelligence-lab/construction-agent-skills).

## Licence

MIT, see [LICENSE](LICENSE). PDF.js is included under Apache-2.0, see [NOTICE.md](NOTICE.md). Contributions are welcome: see [CONTRIBUTING.md](CONTRIBUTING.md).
