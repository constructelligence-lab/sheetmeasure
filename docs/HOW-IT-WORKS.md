# How Sheetmeasure measures

## Coordinates and scale

PDF.js renders each page at a known size in **PDF points** (1 point = 1/72 inch of paper). Every measurement is stored as points on the page at 100% zoom, so zooming, resizing the window or switching units never changes a stored measurement.

A **scale** converts points to real distance. It is stored per page as `mPerPt`, metres of real distance per PDF point:

| Scale | mPerPt |
| --- | --- |
| `1/8" = 1'-0"` (8 ft per paper inch) | `8 × 0.3048 ÷ 72` = 0.03387 |
| `1" = 20'` | `20 × 0.3048 ÷ 72` = 0.08467 |
| `1:100` | `100 × 0.0254 ÷ 72` = 0.03528 |
| calibrated | `known real distance ÷ distance between the two picked points` |

The presets assume the PDF page is the full-size sheet. A 24 × 18 in sheet shrunk onto a letter page is half-size and the preset will be wrong by that factor; calibrate on a dimension you know instead. The scale card shows the sheet size so the mismatch is easy to spot.

## Reading the scale from the sheet

On opening a page, the app reads its text layer and looks for stated scales such as `1/8" = 1'-0"`, `1" = 20'`, `1-1/2" = 1'-0"` and `Scale 1:100`.

- Exactly one distinct scale found: it is applied and labelled *detected*.
- Several found (a plan and details at different scales): they are offered as chips, never guessed.
- "Not to scale" found: a warning is shown.
- Scanned sheets have no text layer, so nothing is detected: set the scale by hand.

A metric ratio is accepted only after the word "scale" and only from the usual list (1:10 … 1:1000), so a time such as `1:30` is not read as a scale.

## Quantities

| Condition | Measured | Optional extra | Result |
| --- | --- | --- | --- |
| Length | sum of segment lengths (LF or m) | height | wall area = length × height |
| Area | shoelace area of the polygon (SF or m²) | depth | volume = net area × depth (CY or m³) |
| Count | number of markers (EA) | | |

- **Slope** (area conditions): surface area = plan area ÷ cos(slope). A 6 in 12 pitch is 26.565°, a factor of 1.118. It applies to the shapes and their deductions.
- **Deductions** are area shapes drawn in Deduct mode. Net area = gross − deductions, never below zero.
- **Waste** is a percentage added to the quantity that is priced (wall area, volume, or the plain quantity).
- **Cost** = priced quantity × unit cost. It is only shown when you enter a unit cost.
- Partitions are measured **gross**: a run is measured straight through a door opening. Count the doors separately, or deduct openings, as your estimating practice requires.

Imperial height is in feet and depth in inches; metric height is in metres and depth in millimetres. Switching units converts both.

## Accuracy

Clicks land on screen pixels, so precision depends on zoom: at 55% zoom one pixel is about 0.2 ft on a 1/8" scale. Zoom in for short runs. The end-to-end test measures a drawing with known quantities by clicking at fit-to-width zoom and requires results within 1%.

## Project file

`Save` writes `<name>.takeoff.json`:

```json
{
  "app": "sheetmeasure",
  "version": 1,
  "savedAt": "2026-12-08T10:00:00.000Z",
  "fingerprint": { "name": "plan.pdf", "size": 123456, "pages": 3 },
  "project": {
    "units": "imperial",
    "conditions": [{ "id": "a1", "name": "Interior partitions", "type": "length", "color": "#ff9f0a", "height": 9, "depth": null, "waste": 5, "cost": 0 }],
    "scales": { "1": { "mPerPt": 0.03386666, "label": "1/8\" = 1'-0\"", "source": "detected" } },
    "items": [{ "id": "k9", "cond": "a1", "page": 1, "pts": [[360, 360], [1080, 360]], "deduct": false }]
  }
}
```

`pts` are PDF points from the top-left of the page. The file holds measurements only, never the PDF. Measurements are also kept in the browser's local storage, keyed by file name, size and page count.

## What it does not do (yet)

No automatic takeoff or symbol search: it measures what you click. (An assistant can check and edit saved takeoffs over MCP, see [AI.md](AI.md), but it does not find things on a drawing.) No curves or arcs (use short segments), no layers or revisions, and the interface is not tuned for touch screens. See the README's roadmap.
