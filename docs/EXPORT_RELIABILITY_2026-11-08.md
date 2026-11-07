# SchemaGrid export and home navigation update — 2026-11-08

The welcome-page badge `Local-first · No account` was removed. The workspace logo is now a keyboard-accessible **Back to home** button. Returning home first saves the working session; **Resume project** restores the same in-memory model, and reloading restores the saved project.

## Export regression and fix

The old exporter prepared the complete vector scene on the main browser thread before starting its PNG worker. It only yielded between groups of tables, so a single table with thousands of columns could block interaction. A regression test with 20,000 columns also demonstrated that a requested cancellation could still download the file.

The new export worker prepares both SVG and PNG off the main thread. It prepares relationship visuals once, builds only SVG text or raster commands as needed, and returns the finished Blob rather than copying a large scene back to the page. The compatibility path yields inside large column lists. Cancellation terminates the active worker, and a 60-second budget bounds preparation, rendering and encoding in the worker. Failed or cancelled operations release their lock and resources so another export can start.

PNG still requires an explicit lower-resolution choice when the requested image exceeds 8,192 pixels per side, 16 million pixels or the existing working-memory budget. SVG retains every field and relationship without that pixel cap. Extremely long exports can be cancelled or stopped by the time limit; no claim is made that arbitrarily large files can be exported within finite browser memory.

## Measured browser regression checks

- A 20,000-column SVG contained all 20,000 fields and was 12,070,395 bytes.
- A representative baseline run blocked the browser heartbeat for 157.4 ms; a worker run measured 19.5 ms. These timings are machine-dependent; the regression test allows at most 200 ms between heartbeat ticks.
- The same 20,000-column source offered a safe PNG resolution and produced a decodable PNG within the existing pixel limits.
- Cancelling during SVG preparation and PNG rendering downloaded no partial file. Cancellation completed within the one-second assertion, and retry succeeded.
- Unit checks cover worker failure, an unresponsive worker, resource cleanup, single-table cancellation, and building only the requested representation.

## Generated cases

`npm run test:property` completed 53 seeded properties with **16,128 generated cases, zero failures**. These cover inference, SQL generation, live PostgreSQL, editing, persistence, analysis/comparison, import/export, UI state, and diagram geometry/routing. The environment-dependent MySQL/container tests remain skipped.

Additional checks passed: `npm test` (215 passed, 2 environment-dependent tests skipped), `npm run lint`, `npm run build`, the complete Playwright suite (67 passed), and `npm run test:production` (9 passed). The production checks apply the same Content-Security-Policy as Netlify and include worker cleanup, all four themes, accessibility, navigation, saved data, exports, and phone/tablet/laptop layouts.
