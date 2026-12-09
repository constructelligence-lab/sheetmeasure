# Contributing to Sheetmeasure

Thanks for looking. This is a small, dependency-free browser app. The goal is that a quantity on screen can be trusted and traced.

## Ways to help

- **Report a wrong number.** The most valuable issue. Include the PDF page size, the scale, what you measured, what the app said and what you expected. A redacted sheet or a screenshot helps.
- **Try it on a real sheet** and tell us where it was awkward: odd page sizes, rotated sheets, scans, scale text it missed.
- **Send a pull request.** Small and focused is easier to review. Say why in the description.

## House rules

- **Quantities must be tested.** Maths lives in `src/geometry.js`, `src/scale.js` and `src/quantities.js`, which run in Node and are covered by `npm test`. A change to a calculation needs a test with a number worked by hand.
- **The end-to-end test is the contract.** `npm run test:e2e` measures `samples/sample-plan.pdf` with real clicks and compares against `samples/sample-plan.truth.json`. Keep it green.
- **No dependencies, no CDN, no network.** The app runs offline. The only vendored library is PDF.js.
- **Honest over impressive.** If a feature is approximate or a judgment call, the interface and the README say so.
- **No confidential drawings.** Do not commit real project sheets. Redact or draw your own.
- **Licence.** By contributing you agree your work is released under the MIT licence in `LICENSE`.

## Running it

```bash
npm start            # http://localhost:5174
npm test             # unit tests, no browser needed
npm i --no-save playwright-core && npm run test:e2e   # needs Google Chrome (set CHROME=/path if it is elsewhere)
npm run sample       # regenerate the sample drawing
```

Questions are welcome as issues. See also the [code of conduct](CODE_OF_CONDUCT.md).
