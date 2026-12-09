/** A point on a PDF page, in PDF points (1/72 inch of the sheet) at 100% zoom, measured from the top-left. */
export type Point = [number, number];

export namespace geometry {
  function dist(a: Point, b: Point): number;
  /** Length of a polyline. Pass `closed` to include the closing segment. */
  function polylineLength(pts: Point[], closed?: boolean): number;
  /** Polygon area by the shoelace formula; always positive. */
  function polygonArea(pts: Point[]): number;
  function centroid(pts: Point[]): Point;
  /** The point halfway along a polyline. */
  function midpointAlong(pts: Point[]): Point;
  function pointToSegment(p: Point, a: Point, b: Point): number;
  function pointInPolygon(p: Point, pts: Point[]): boolean;
  function distanceToPath(p: Point, pts: Point[], closed?: boolean): number;
  /** The edge nearest to `p`; `index` is where a new point would be inserted. */
  function nearestEdge(p: Point, pts: Point[], closed?: boolean): { index: number; dist: number };
  function snapPoint(p: Point, candidates: Point[], radius: number): { pt: Point; snapped: boolean };
  /** Constrain `p` to the nearest multiple of `stepDeg` (default 45) from `from`, keeping its length. */
  function constrain(p: Point, from: Point, stepDeg?: number): Point;
  /** An axis-aligned rectangle from two opposite corners, as a 4-point polygon. */
  function rectFromCorners(a: Point, b: Point): Point[];
}

export namespace scale {
  /** A scale: metres of real distance per PDF point. */
  interface Scale { mPerPt: number; label?: string; source?: string }
  interface Preset { label: string; mPerPt: number }
  interface DetectedScale { label: string; mPerPt: number; count: number }
  type LengthUnit = 'ft' | 'in' | 'm' | 'mm' | 'cm';

  const M_PER_FT: number;
  const M_PER_IN: number;
  const PRESETS: { group: string; items: Preset[] }[];
  /** Metres per PDF point for "1 paper inch = ftPerIn real feet". */
  function fromFeetPerInch(ftPerIn: number): number;
  /** Metres per PDF point for a ratio such as 1:100. */
  function fromRatio(ratio: number): number;
  function parseFraction(text: string): number;
  /** A typed dimension to metres: 12'-6", 12.5', 150", 1-1/2", 3.2m, 450mm. A bare number is read in `defaultUnit` (default 'ft'). NaN when unreadable. */
  function parseLength(text: string, defaultUnit?: LengthUnit): number;
  /** The scales a sheet states in its own text, most frequent first, and whether it says "not to scale". */
  function parseScaleText(text: string): { scales: DetectedScale[]; notToScale: boolean };
  function describe(scale: Scale | null | undefined): string;
  /** Metres per point from a known real distance (metres) between two picked points `pointDistance` apart. NaN if either is not positive. */
  function fromCalibration(pointDistance: number, realMetres: number): number;
}

export namespace project {
  type ConditionType = 'length' | 'area' | 'count';
  type Units = 'imperial' | 'metric';

  interface Condition {
    id: string;
    name: string;
    type: ConditionType;
    color: string;
    /** Feet (imperial) or metres (metric). Gives wall area from a length. */
    height: number | null;
    /** Inches (imperial) or millimetres (metric). Gives volume from an area. */
    depth: number | null;
    /** Percent added to the priced quantity. */
    waste: number;
    /** Cost per priced unit. */
    cost: number;
    /** Area only: roof or ramp slope in degrees. Plan area is multiplied by 1 / cos(slope). */
    slope?: number;
  }
  interface Item {
    id: string;
    cond: string;
    page: number;
    pts: Point[];
    /** Area only: subtract this shape. */
    deduct?: boolean;
  }
  interface Project {
    units: Units;
    conditions: Condition[];
    /** Per page, 1-based. */
    scales: Record<number, scale.Scale>;
    items: Item[];
  }
  interface Envelope { app: 'sheetmeasure'; version: number; savedAt: string; fingerprint: unknown; project: Project }

  const PALETTE: string[];
  function uid(): string;
  function defaultConditions(): Condition[];
  /** A condition from untrusted input, or null. */
  function cleanCondition(input: unknown): Condition | null;
  /** A project from untrusted input. Throws if it is not a project; drops malformed items inside one. */
  function cleanProject(input: unknown): Project;
  function envelope(project: Project, fingerprint?: unknown): Envelope;
  function emptyProject(units?: Units): Project;
}

export namespace quantities {
  interface Row {
    cond: project.Condition;
    /** LF or m, SF or m², EA. */
    unit: string;
    /** Number of measurements counted. */
    items: number;
    gross: number;
    deduct: number;
    net: number;
    /** Measurements on a page that has no scale; they are not counted. */
    unscaled: number;
    /** For a sloped area condition: the factor, the plan quantity and the working. `net` already includes it. */
    slope: { factor: number; planNet: number; note: string } | null;
    /** Wall area (length with a height) or volume (area with a depth), with its working. */
    derived: { qty: number; unit: string; note: string } | null;
    /** The priced quantity: derived or net, plus waste. */
    billable: { qty: number; unit: string };
    cost: number;
  }
  interface Finding { level: 'warn' | 'info'; message: string }

  const UNIT: Record<project.Units, { length: string; area: string; count: string; volume: string; base: string }>;
  /** Project length units per PDF point on a page, or null when the page has no scale. */
  function unitsPerPoint(project: project.Project, page: number): number | null;
  /** One measurement's quantity in its condition's unit, or null when its page has no scale. */
  function itemQty(project: project.Project, item: project.Item, cond: project.Condition): number | null;
  /** One row per condition; pass a page number to limit to that page. */
  function summarize(project: project.Project, page?: number | null): Row[];
  function totalCost(rows: Row[]): number;
  function summaryCsv(project: project.Project, page?: number | null): string;
  /** The same tables as rows (header first), for spreadsheets. */
  function summaryRows(project: project.Project, page?: number | null): (string | number)[][];
  function detailRows(project: project.Project): (string | number)[][];
  function slopeFactor(degrees: number): number;
  function degFromPitch(riseIn12: number): number;
  function pitchFromDeg(degrees: number): number;
  function detailCsv(project: project.Project): string;
  /** "1,235 SF"; "no scale" for null. */
  function formatQty(qty: number | null, unit: string): string;
  function csvField(value: unknown): string;
  /** Things worth a second look: missing scales, unmeasured conditions, double counts, stray shapes. Heuristics, not proof. */
  function audit(project: project.Project): Finding[];
  /** A plain-text summary with the working, for pasting into a chat or message. */
  function aiSummary(project: project.Project, meta?: { name?: string }): string;
}

declare const core: { geometry: typeof geometry; scale: typeof scale; quantities: typeof quantities; project: typeof project };
export default core;
