'use strict';
/* @constructelligence/takeoff-core: the measurement maths behind Sheetmeasure, as a library.
 * Four modules, all plain functions on plain data, no DOM and no dependencies:
 *   geometry   lengths, areas, snapping, hit testing, on [x, y] points
 *   scale      drawing scales ("1/8\" = 1'-0\""), typed dimensions ("12'-6\""), calibration
 *   quantities conditions and measurements to quantities, waste, cost, CSV, audit
 *   project    the project data model and its validation
 */
const geometry = require('./lib/geometry.js');
const scale = require('./lib/scale.js');
const quantities = require('./lib/quantities.js');
const project = require('./lib/project.js');

module.exports = { geometry, scale, quantities, project };
