# SchemaGrid release readiness

**Date:** 2026-10-23. **Scope:** final stabilization and verification of the whole application, local development only.
- No Git operations were run, and nothing was pushed, published, uploaded or deployed.
- A local backup was taken before any change, as a dated `.tar.gz` next to the project folder.

Every number below comes from a run executed during this stabilization, unless it is marked **carried over** from `docs/QUALITY_ASSURANCE_REPORT.md`.

**Update (later on 2026-10-23): UI redesign and Reset View repair.** Details are in `docs/UI-REDESIGN.md`.
- **Removed:** the Mini Map, including its saved setting.
- **Reset View** now centers the actual diagram, deterministically.
- **New defect fixed:** QA-010, a symbol vanishing without being reported.
- **Current counts:**
  - unit tests: 207 passed, 2 skipped;
  - browser suite: 18 specs, 61 tests; 61/61 with `PW_WORKERS=1`;
  - accessibility: 0 axe violations;
  - production build and smoke: 2/2.

**Raw evidence:**
- `docs/qa/property-summary.json`, `docs/qa/geometry-metrics.jsonl` (with `geometry-metrics-before-hub.jsonl` for comparison);
- `docs/qa/mysql-live.json`, `docs/qa/accessibility.json`, `docs/qa/browser-results.json`, `docs/qa/mutation.json`, `docs/qa/coverage-summary.json` (with `coverage-summary-2026-10-22.json` for comparison);
- `docs/benchmarks/release-1.json` to `release-3.json` and `release-medians.json`.

**Environment:**
- Windows 11 Home 10.0.26200, Intel Core Ultra 5 125H, 15.5 GB RAM; only 0.5–2.5 GB was free during runs.
- Node 24.18.1. Google Chrome 155 via Playwright 1.64.0 (`PW_CHANNEL=chrome`).
- Databases:
  - PostgreSQL 18.6 via PGlite (in memory).
  - PostgreSQL 17.11 and MySQL 8.4.11 in isolated, disposable Docker containers, from images already present locally (1 GB memory limit, no volumes, no published ports). The containers were removed and Docker stopped afterwards.
  - A local PostgreSQL service on port 5432 belongs to the machine's owner and was never connected to.

## A. Release decision

**READY WITH LIMITATIONS.**

- **All required checks pass on the final code:** typecheck, lint, unit, all 53 generated property families (16,128 cases), live PostgreSQL and live MySQL execution, two consecutive full browser runs (51/51 each), 0 accessibility violations, production build, a bundle free of QA tooling, and production smoke.
- **Coverage and mutation testing were re-run on the final code.** Statement coverage is 91.94%. Of 24 targeted mutations, 23 are killed; the one survivor is shown to be equivalent. One test gap was found and closed.
- **One new defect was found and fixed.** QA-009 is a self-referencing column that MySQL rejects. It was found only by running real MySQL. No known defect remains open.
- **The browser suite is reproducible.** The one real race in a test was fixed by waiting until the canvas matches the stored diagram, not by adding delays or longer timeouts.
- **40-reference congestion is substantially reduced** with no diagram made worse (section E). Every relationship is still drawn on its own, and no "N links" grouping exists.
- **The limitations in section F are real but bounded.** None hides, merges or corrupts a relationship or data. The main ones:
  - some shared corridor segments remain at 40+ references, on a larger canvas;
  - Auto Layout is slower for diagrams that have a key referenced 24+ times;
  - the machine is sensitive to memory pressure.

## B. Test results

| Check | Command | Result |
|---|---|---|
| Typecheck | `npm run typecheck` | Passed |
| Lint | `npm run lint` | Passed, 0 warnings |
| Unit and integration | `npm test` | **200 passed, 2 skipped.** The 2 skips are the container-gated suite; its result is two rows below. 199 tests passed through the browser and production runs; one test was added afterwards for mutation M24, and product code is byte-identical to the version those runs checked. See the note on one timing failure below the table. |
| QA regression tests | part of `npm test` | 8 passed: QA-001 to QA-007 and QA-009. QA-008 is covered by the accessibility scan. |
| Generated property tiers | `npm run test:property` (QA_SCALE 1, fixed seeds) | **53 properties, 16,128 cases, 0 failed** (60 tests passed). The 5 skipped tests are the live MySQL file, which needs a container (next row). Run twice, before and after the 40-reference change; both had 0 failures. |
| Live MySQL 8.4.11 | `SCHEMAGRID_MYSQL_CONTAINER=… QA_SCALE=2`, file `sqlMysqlLive.property.test.ts` | **3 properties, 660 cases, 0 failed**, plus 2 targeted tests: the old QA-003/QA-004 DDL is rejected and the new DDL accepted, and reserved or awkward identifiers are created exactly. This run found QA-009. |
| Container-gated suite | `runtime-tests/sql-databases.test.ts` | 2 passed (PostgreSQL 17.11 and MySQL 8.4.11 containers) |
| Live PostgreSQL 18.6 (PGlite) | in the property tier | 3 properties, 800 cases, 0 failed |
| Browser end-to-end tests (17 specs, 51 tests, 2 workers) | `PW_CHANNEL=chrome npm run e2e` | **51/51 passed twice in a row on the final code** (3.1 and 3.4 min). Four consecutive full passes since the race fix. |
| Accessibility (`e2e/qa-accessibility.spec.ts`, part of the browser tests) | axe-core 4.14.0, WCAG 2.1 A/AA | 25 scans (welcome page; four themes × Design, Explain, Analyze, Compare, Appearance dialog and Command Palette): **0 violations** |
| Production build | `npm run build` | Passed. Vite warns that the Monaco editor chunk exceeds 500 kB; that chunk is lazy-loaded, as before. |
| QA tooling in the bundle | text search of `dist/` | 0 matches for fast-check, PGlite, axe-core, node-sql-parser, Vitest, Playwright, `qa-results` and the probe file names |
| Production smoke | `npx playwright test -c playwright.production.config.ts` | 2 passed against `vite preview`. The test fails on any page error or console error. |
| Benchmarks | `npx playwright test -c playwright.benchmark.config.ts` ×3 | 3/3 passed; every SVG and PNG export validated (section D) |
| Coverage (V8, logic modules) | unit plus generated tiers at QA_SCALE 0.25, run on the final code | **Statements 91.94% (2,820/3,067), branches 87.93% (1,822/2,072), functions 91.47% (590/645), lines 96.07% (1,467/1,527).** 255 passed, 9 skipped (5 gated MySQL tests, plus the 4 large-diagram cases explained below the table). |
| Mutation testing | `npm run test:mutation`, run on the final code: 24 targeted mutations (the earlier 22, plus 2 for this session's code) | **First pass: 22 killed.** M24 exposed a test gap; a test was added and M24 is now killed, so 23/24. The survivor, M20, is shown to be equivalent below, so **23/23 non-equivalent mutations are killed.** Every kill records the failing assertion, so a crash cannot pass for a kill. |

**Unit timing failure, observed once.** In one full unit run (before the final change), two wall-clock budget assertions failed: the 55-table and 100-table cases in `erdGeometry.test.ts` and `advancedRouting.test.ts`.
- Each test requires routing to finish in under 3 seconds.
- Both call `layoutSchema` directly, which this work did not change; the fixture harness confirms identical geometry for these fixtures.
- They passed in isolation, in two further full runs, and in the full run on the final code.
- This is recorded as load-sensitive, not as hidden or passing.

**Browser flakiness: root causes found.**
1. **Race in the endpoint-allocation test.** The geometry audit read the canvas before React Flow had re-rendered after Make room, and failed in one documented run.
   - Fix: a deterministic readiness helper, `rendered(page)` in `e2e/helpers/diagram.ts`. It waits until layout is finished, every relationship has a drawn path, and every table node sits at its stored position. No fixed delay or longer timeout was added.
2. **Earlier "failed to fetch dynamically imported module" and an axe scan that never returned.** The Vite logs of the stabilized runs show no dependency re-optimization and no page reload. These occurred only under two-worker load with very little free memory, and none recurred in the four full runs since.
   - Change: the `PW_WORKERS` environment variable can lower the worker count on low-memory machines; the default is unchanged at 2.

**Coverage run: four large-diagram cases excluded, with evidence.** The first full instrumented run had 4 failures, all on 100-table diagrams: the 100-table variants of three unit tests, and the "50, 100 and 200-table" generated property (failing case: a 100-table tree).
- Under V8 instrumentation, the bundled ELK layout of a 100-table diagram takes 18–25 s on this machine, against 3.4–4.0 s uninstrumented. That trips the product's real 15-second layout budget, or the 20-second test timeout.
- The pre-stabilization `layout.ts` and `geometry.ts`, restored temporarily from the local backup, fail the same way under coverage. So this is instrumentation overhead, not a regression; `src` was put back byte-identical.
- The product budget was not changed for tests. Instead, coverage was measured with exactly those 4 cases excluded. They pass in the uninstrumented unit and property tiers.
- Effect on the numbers: compared with the earlier 92.04% / 88.24%, only `geometry.ts` lost coverage (branches 85.1% → 81.7%, lines 100% → 98.75%). Its uncovered lines are the final Make Room step and the hard-conflict retry inside Auto Layout, which only the excluded 100-table test reaches. The new arrangement selection has no uncovered branch, and the QA-009 guard is covered.

**Not executed:** IndexedDB quota-exceeded simulation; only "storage unavailable" is tested.

## C. Bugs fixed

**Found and fixed during this stabilization:**

| ID | Severity | Found by | Problem | Fix | Regression test |
|---|---|---|---|---|---|
| QA-009 | Major (MySQL) | Live MySQL property "live mysql edited schemas" | A relationship from a column to that same column was emitted as `FOREIGN KEY (id) REFERENCES t (id)`. MySQL 8.4 rejects it (error 6125). PostgreSQL accepts it, but it constrains nothing. | The generator omits it with a warning. The editor rejects it, suggesting a separate column such as `parent_id`. The analyzer reports a critical `REL_SELF_COLUMN`. A real self-reference through another column is still emitted. | `qaRegressions` QA-009; live MySQL properties |
| E2E-1 | Test defect | Repeated full browser runs | The endpoint-allocation audit raced the canvas re-render after Make room. | Deterministic `rendered(page)` readiness, used by every geometry audit | 4 consecutive full passes |
| ERD-40 | Readability (not a defect) | Investigation of 40-reference hubs | Relationships to a key referenced 40 times shared corridor segments: median 46 overlap pairs per diagram. | A second arrangement that pads the surrounding tables is compared with the default one, and the better is kept (section E). | Unit test for the reservations; geometry property tier |
| MUT-24 | Test gap | Mutation M24 ("padded arrangement kept even when worse") survived | No test checked that the padded arrangement replaces the default one only when it is better. | New deterministic test in `erdEngine.test.ts`: a 40-reference star where padding wins (35 → at most 4 overlap pairs), and a cross-linked hub where the default must be kept (at most 1, against 5 padded). | M24 killed |

**Carried over** (fixed earlier; all regression tests still pass):

| ID | Summary |
|---|---|
| QA-001 | Field observed only as null: kept as a nullable column with a warning |
| QA-002 | Mixed root collection: every element preserved |
| QA-003 | Foreign key to one column of a composite primary key: rejected, flagged and never emitted |
| QA-004 | MySQL TEXT/JSON defaults emitted as expressions. **Now confirmed live:** MySQL 8.4 rejects the old form and accepts the new one. |
| QA-005 | Mixed-type identifier: not used as the key |
| QA-006 | Tightly packed grid: relationships routed instead of dropped |
| QA-007 | Translation invariance of routes |
| QA-008 | ARIA and contrast. Still intact: 0 axe violations. No native `title` tooltips on table rows or headers, enforced by `e2e/relationships.spec.ts`. Native `title` appears only on toolbar controls, which also have `aria-label`. |

## D. Performance

**Method:**
- Chrome 155 against the Vite dev server, 1 worker, 3 back-to-back runs. Values are medians in ms.
- Fixtures: `e2e/fixtures/stress`, with 8 fields per table and 17, 47, 97 and 197 relationships.
- "Earlier" is the median from the previous QA campaign (`docs/benchmarks/fully-visible-medians.json`).
- Run-to-run variance on this machine is about ±25%. Only consistent differences are treated as real.

| Operation | 10 tables | 25 tables | 50 tables | 100 tables | Earlier (10 / 25 / 50 / 100) |
|---|---|---|---|---|---|
| Initial render after import | 856 | 396 | 767 | 1,462 | 930 / 676 / 1,271 / 2,581 |
| Layout engine alone (ELK and placement) | 1,018 * | 117 | 309 | 1,288 | not measured |
| Auto Layout command, end to end † | 476 | 499 | 667 | 1,165 | 386 / 663 / 1,072 / 1,823 |
| Routing, all relationships | 36.7 | 83.5 | 124.8 | 256.6 | 28.4 / 138.2 / 233.4 / 422 |
| Drag: re-route on move | 1.4 | 0.5 | 0.5 | 0.6 | 0.9 / 0.7 / 0.9 / 0.9 |
| Drag: symbols and crossing gaps | 1.3 | 2.7 | 3.5 | 9.5 | not measured |
| Make Room on imported positions | 0.5 | 141 | 1.4 | 732 | 197 at 100 tables (Node, different input) |
| SVG export, validated | 333 | 245 | 328 | 435 | 286 / 227 / 311 / 501 |
| PNG export, decoded | 555 | 482 | 682 | 908 | 503 / 563 / 748 / 1,180 |
| Project save: serialize | 0.2 | 0.3 | 1.0 | 1.3 | not measured |
| Project load: parse and validate | 1.3 | 1.6 | 2.3 | 5.6 | not measured |
| IndexedDB save / load | 2.0 / 1.0 | 3.7 / 0.9 | 7.6 / 1.3 | 2.1 / 2.1 | not measured |

\* The first diagram measured in each run carries the cold start (engine worker and JIT): compare 117 ms at 25 tables.
† The Auto Layout command runs right after the engine-only measurement, so the engine positions come from its cache. The figure is therefore repair, routing and rendering. It was measured the same way in the earlier campaign.

**Findings:**
- **No regression for the benchmarked diagrams.** These fixtures have no key referenced 24 or more times (at most 14), so the 40-reference change never runs for them. The fixture harness confirms identical geometry.
  - At 25–100 tables, every operation is at or below the earlier medians.
  - At 10 tables, a few sub-millisecond to 100 ms differences reflect the cold start and variance.
- **The earlier "+30% Auto Layout at 100 tables" did not reproduce:** 1,165 ms, against 1,823 earlier and 1,397 for the older engine. Given the variance this is reported as parity, not as an improvement.
- **Make Room (button):**
  - 0.5–1.5 ms when nothing is crowded;
  - 141 ms at 25 tables to free 2 constrained endpoints;
  - 0.63–0.74 s at 100 tables to free 1.
  - The time is dominated by full-diagram routing passes (about 250 ms each at 100 tables). Faster would need incremental routing; the evidence does not justify that complexity for a user-invoked command, so it was not changed.
- **Dragging at 100 tables costs about 10 ms of computation per frame** (re-route plus presentation), within a 16 ms frame budget.
- **Project files are 61–617 KB.** Parsing and validating takes at most 5.6 ms; an IndexedDB save takes at most 7.6 ms and a load at most 2.1 ms.
- **Cost of the 40-reference improvement.** It applies only to diagrams of at most 60 tables with a key referenced 24 or more times, which are now arranged twice. On the 14 such probe diagrams (Node), median Auto Layout time went from about 1.9 s to about 3.5 s. This is accepted for the readability gain in section E and listed in section F.

## E. ERD geometry

**Every relationship is still individual:**
- no bundles, junctions or "N links" badges (asserted by every browser geometry audit);
- one path and two symbols per relationship, each on its own field row;
- 0 table-body intersections and 0 blocked routes in every measured set.

**40 references to one key** (the generated tier's 16 seeded diagrams, same seeds before and after):

| Metric | Before | After |
|---|---|---|
| Unintended overlap pairs: median ‡ / max / total | 46 / 154 / 790 | **5 / 17 / 103** (−87% in total) |
| Diagrams improved / unchanged / worse | n/a | **13 / 3 / 0** |
| Diagrams with no overlap | 0 | 1 |
| Symbol collisions, constrained endpoints, clearance issues | 0 / 0 / 0 | 0 / 0 / 0 |
| Diagram area, median | 16.5 Mpx | 25.3 Mpx (+54%) |
| Total route length, median | 115,633 px | 130,999 px (+13%) |

‡ Upper median of 16, the same method as the earlier report; the midpoint median is 41 → 5.

**Unchanged by construction and by measurement:**
- 3, 5, 10 and 20 references (44 diagrams);
- 64 general Auto Layout diagrams with 799 relationships (still 9 overlap pairs, 0 collisions);
- 8 large diagrams with 734 relationships;
- the realistic fixtures (blog, commerce, SaaS) and the stress fixtures at 10–100 tables. Bounding boxes and every metric are identical in the fixture harness.

**How it works** (`layout.ts`, `geometry.ts`):
- **Where the overlaps came from.** In a 40-reference star, most of them were not in the hub's fan. They were in the corridors between the surrounding ("satellite") tables, where routes to the far side of the ring pass.
- **The padded arrangement.** For a key referenced 24 or more times, an alternative arrangement gives each satellite 56 px of extra room. It runs the full pipeline: layout, repair, spacing retries and Make Room.
- **The choice.** Up to 60 tables, both finished arrangements are compared with the engine's existing quality score (conflicts, then constrained endpoints, then overlaps). The padded one is kept only if it is strictly better. When the default arrangement is already flawless, the second layout is skipped.

**Experiments rejected and reverted, with evidence:**

| Experiment | Result | Decision |
|---|---|---|
| Raise the router's repair candidates from 24 to 64 | Identical geometry on every probe diagram, and slower | Reverted |
| Satellite pads always on (threshold 16, then 24) | Big gains on most hubs, but inconsistent: one 40-reference diagram went 1 → 31, a 50-table hub 8 → 92, and 100-table hubs got worse (34 → 51, 37 → 76) with about double the area and more time (7.2–11.1 s → 14.4–14.5 s) | Not adopted as a default |
| Pads only for satellites with a single relationship | Inconsistent (hub 41: 52 → 93 total) | Reverted |
| Best of default and padded, both fully repaired (adopted) | 16 probe diagrams: 715 → 154 overlap pairs; never worse than the default; 100-table hubs unchanged | Kept |

**M20, the surviving mutant, is equivalent.** It removes the router's final "route crosses a table body" rejection.
- **Code analysis:**
  - stubs are checked against other tables and always point away from their own table;
  - fan elbows are validated against every table;
  - the A* grid excludes points inside obstacles and edges that cross the obstacles in its region;
  - compaction only removes collinear points, which cannot add area.
- **Empirical check.** The guard was replaced by a throw and the full unit suite plus the geometry and export tiers were run. The throw was never reached: unit tests 199 passed / 2 skipped; geometry and export tiers 14 passed.
- The guard is kept as a safety net. Routing code is byte-identical to the tested state (verified with `cmp` after both experiments).

## F. Remaining limitations

1. **40 or more references to one key** still leave some shared corridor segments: median 5, max 17 overlap pairs per diagram, on a canvas about 54% larger. Every relationship remains individually drawn, anchored and marked.
2. **Hubs in diagrams of more than 60 tables** (for example 99 references in a 100-table diagram) use the default arrangement only, with 34–37 overlap pairs in the probe. The padded variant made them worse and slower there, so it is not tried.
3. **Slower Auto Layout** (about +80%, about 3.5 s median in Node) for diagrams of up to 60 tables that have a key referenced 24 or more times.
4. **Make Room takes 0.6–0.7 s at 100 tables** when it has to open a corridor.
5. **Memory and load sensitivity on this machine:**
   - the browser suite dipped to 0.5 GB of free memory;
   - wall-clock budgets in two large unit tests failed once under load;
   - use `PW_WORKERS=1` when little memory is free.
6. **Live MySQL needs a Docker container**, so it is not part of the default `npm run test:property`. It reports skipped, never passed, without one.
7. **IndexedDB quota-exceeded** is not simulated.
8. **Coverage under instrumentation excludes 4 large-diagram cases.** V8 instrumentation makes ELK too slow for the 15-second layout budget at 100 tables (section B). The paths only those cases reach, the final Make Room and the hard-conflict retry in Auto Layout, are verified by the uninstrumented tests but not counted in coverage.
9. **Performance was measured on the dev server.** The production build was validated functionally (smoke, exports, console), not benchmarked.
10. **The Monaco editor chunk exceeds 500 kB** (lazy-loaded; unchanged).
11. **Automated accessibility scans cannot prove full accessibility.** Keyboard workflows are covered by the existing browser tests.

## G. Local release checklist

Everything stays on this machine. Run in Git Bash; in PowerShell set variables with `$env:NAME="value"` first.

1. **Optional backup.** Make a fresh local backup of the project folder next to it, for example as a dated `.tar.gz`, without moving or changing the original.
2. **Static checks.** `npm run typecheck`, then `npm run lint`. Both must pass with 0 warnings.
3. **Unit and integration tests.** `npm test`: expect 200 passed and 2 skipped (container-gated).
4. **Generated tiers.** `npm run test:property`, then `npm run test:report`: expect 53 properties, 16,128 cases, 0 failed.
5. **Optional live MySQL**, only if Docker is running and has about 1 GB free:
   - start a disposable container: `docker run -d --name schemagrid-qa-mysql --memory 1g -e MYSQL_ROOT_PASSWORD=audit mysql:8.4`;
   - wait until it is ready;
   - run `SCHEMAGRID_MYSQL_CONTAINER=schemagrid-qa-mysql npx vitest run -c vitest.qa.config.ts src/tests/qa/sqlMysqlLive.property.test.ts`;
   - then remove it with `docker rm -f schemagrid-qa-mysql`.
6. **Browser tests.** `PW_CHANNEL=chrome npm run e2e` (add `PW_WORKERS=1` on a low-memory machine): expect 51 passed.
7. **Production build.** `npm run build`. Confirm that `dist/` contains no QA tooling, for example by searching it for `fast-check`, `pglite` or `axe-core`.
8. **Production smoke.** `PW_CHANNEL=chrome npx playwright test -c playwright.production.config.ts`: expect 2 passed.
9. **Manual look.** `npx vite preview --host 127.0.0.1 --port 4180` and open http://127.0.0.1:4180. Import a project, run Auto Layout, drag a table, export SVG and PNG, and check that the browser console is clean.
10. **Release notes.** Record QA-009 (self-referencing columns are rejected) and the 40-reference layout change from section E, together with the limitations in section F.
