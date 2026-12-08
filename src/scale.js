/* Drawing scale: presets, parsing "1/8" = 1'-0"" out of sheet text, parsing typed lengths. Everything is stored as metres per PDF point (mPerPt).
   A PDF point is 1/72 inch on paper, so a drawing printed to full size at 1/8" = 1'-0" has mPerPt = (8 ft / 72) = 0.03386 m. */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.TakeoffScale = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const M_PER_FT = 0.3048, M_PER_IN = 0.0254;

  /** Metres per PDF point for "1 paper inch = ftPerIn real feet". */
  const fromFeetPerInch = (ftPerIn) => (ftPerIn * M_PER_FT) / 72;
  /** Metres per PDF point for a ratio scale such as 1:100. */
  const fromRatio = (r) => (r * M_PER_IN) / 72;

  const ARCH = [
    ['1/16" = 1\'-0"', 16], ['3/32" = 1\'-0"', 32 / 3], ['1/8" = 1\'-0"', 8], ['3/16" = 1\'-0"', 16 / 3], ['1/4" = 1\'-0"', 4],
    ['3/8" = 1\'-0"', 8 / 3], ['1/2" = 1\'-0"', 2], ['3/4" = 1\'-0"', 4 / 3], ['1" = 1\'-0"', 1], ['1 1/2" = 1\'-0"', 2 / 3], ['3" = 1\'-0"', 1 / 3],
  ];
  const ENG = [10, 20, 30, 40, 50, 60, 100].map((n) => [`1" = ${n}'`, n]);
  const METRIC = [10, 20, 25, 50, 75, 100, 125, 150, 200, 250, 500, 1000];

  const PRESETS = [
    { group: 'Architectural', items: ARCH.map(([label, f]) => ({ label, mPerPt: fromFeetPerInch(f) })) },
    { group: 'Engineering', items: ENG.map(([label, f]) => ({ label, mPerPt: fromFeetPerInch(f) })) },
    { group: 'Metric', items: METRIC.map((r) => ({ label: `1:${r}`, mPerPt: fromRatio(r) })) },
  ];

  /** "1/8", "1-1/2", "1 1/2", "0.5", "3" to a number; NaN when it is not one. */
  function parseFraction(s) {
    s = String(s).trim();
    let m = s.match(/^(\d+)[\s-]+(\d+)\s*\/\s*(\d+)$/);
    if (m) return +m[1] + +m[2] / +m[3];
    m = s.match(/^(\d+)\s*\/\s*(\d+)$/);
    if (m) return +m[1] / +m[2];
    m = s.match(/^\d+(?:\.\d+)?$/);
    return m ? parseFloat(s) : NaN;
  }

  /**
   * A typed length to metres. Accepts 12'-6", 12' 6", 12.5', 150", 1-1/2", 12ft 6in, 3.2m, 450mm, 25cm.
   * A bare number is read in defaultUnit ('ft', 'in', 'm', 'mm', 'cm'). NaN when it cannot be read.
   */
  function parseLength(text, defaultUnit) {
    let s = String(text == null ? '' : text).trim().toLowerCase().replace(/[”″]/g, '"').replace(/[’′]/g, "'").replace(/,/g, '');
    if (!s) return NaN;
    const toM = { ft: M_PER_FT, in: M_PER_IN, m: 1, mm: 0.001, cm: 0.01 };
    let m = s.match(/^(-?\d+(?:\.\d+)?)\s*(mm|cm|m|meters?|metres?)$/);
    if (m) return +m[1] * toM[m[2] === 'mm' || m[2] === 'cm' ? m[2] : 'm'];
    // feet and inches: 12'-6", 12' 6 1/2", 12ft 6in, 12'
    m = s.match(/^(\d+(?:\.\d+)?)\s*(?:'|ft|feet|foot)(?:[\s-]*(\d+(?:[\s-]\d+\/\d+|\/\d+|\.\d+)?)\s*(?:"|in|inch|inches)?)?$/);
    if (m) {
      const inches = m[2] ? parseFraction(m[2]) : 0;
      if (Number.isNaN(inches)) return NaN;
      return +m[1] * M_PER_FT + inches * M_PER_IN;
    }
    // inches only: 150", 1-1/2", 30in
    m = s.match(/^(\d+(?:[\s-]\d+\/\d+|\/\d+|\.\d+)?)\s*(?:"|in|inch|inches)$/);
    if (m) { const v = parseFraction(m[1]); return Number.isNaN(v) ? NaN : v * M_PER_IN; }
    // bare number
    m = s.match(/^-?\d+(?:\.\d+)?$/);
    if (m) return parseFloat(s) * (toM[defaultUnit || 'ft'] || M_PER_FT);
    return NaN;
  }

  const FRAC = '\\d+(?:[\\s-]\\d+\\/\\d+|\\/\\d+|\\.\\d+)?';
  const IN = '(?:"|”|″|\'\'|in(?:ch(?:es)?)?\\b)';
  const FT = '(?:\'|’|′|ft\\b|feet\\b|foot\\b)';
  const RE_IMPERIAL = new RegExp(`(${FRAC})\\s*${IN}\\s*=\\s*(\\d+(?:\\.\\d+)?)\\s*${FT}(?:[\\s-]*(\\d+(?:\\.\\d+)?)\\s*${IN}?)?`, 'gi');
  const RE_METRIC = /scale\s*[:\-]?\s*(?:is\s*)?1\s*:\s*(\d{1,4})\b/gi;
  const RE_NTS = /\b(?:not\s+to\s+scale|n\.?t\.?s\.?)\b/i;

  /**
   * Find the scales a sheet states in its own text. Returns { scales, notToScale }.
   * scales: [{ label, mPerPt, count }] most frequent first. Metric ratios are accepted only after the word "scale" and from the usual list,
   * so a time such as 1:30 is not read as a scale.
   */
  function parseScaleText(text) {
    const found = new Map();
    const add = (label, mPerPt) => {
      const key = mPerPt.toFixed(9);
      const cur = found.get(key);
      if (cur) cur.count++; else found.set(key, { label, mPerPt, count: 1 });
    };
    const t = String(text || '');
    let m;
    RE_IMPERIAL.lastIndex = 0;
    while ((m = RE_IMPERIAL.exec(t))) {
      const paperIn = parseFraction(m[1]);
      const realFt = parseFloat(m[2]) + (m[3] ? parseFloat(m[3]) / 12 : 0);
      if (!(paperIn > 0) || !(realFt > 0)) continue;
      const ftPerIn = realFt / paperIn;
      if (ftPerIn < 0.2 || ftPerIn > 1000) continue;
      add(`${m[1].trim()}" = ${m[2]}'${m[3] ? '-' + m[3] + '"' : (+m[2] < 10 && Number.isInteger(+m[2]) ? '-0"' : '')}`, fromFeetPerInch(ftPerIn));
    }
    RE_METRIC.lastIndex = 0;
    while ((m = RE_METRIC.exec(t))) {
      const r = +m[1];
      if (METRIC.includes(r)) add(`1:${r}`, fromRatio(r));
    }
    return { scales: [...found.values()].sort((a, b) => b.count - a.count), notToScale: RE_NTS.test(t) };
  }

  /** Label for a scale object: its own label, else the nearest preset, else a plain ratio. */
  function describe(scale) {
    if (!scale) return 'No scale set';
    if (scale.label) return scale.label;
    return `${scale.mPerPt.toPrecision(4)} m per point`;
  }

  /** Metres per PDF point from a known distance between two picked points (given in PDF points). */
  function fromCalibration(pointDistance, realMetres) {
    return pointDistance > 0 && realMetres > 0 ? realMetres / pointDistance : NaN;
  }

  return { M_PER_FT, M_PER_IN, PRESETS, fromFeetPerInch, fromRatio, parseFraction, parseLength, parseScaleText, describe, fromCalibration };
});
