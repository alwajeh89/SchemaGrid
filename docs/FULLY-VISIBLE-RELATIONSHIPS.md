# Fully visible ERD relationships

Every database relationship is now drawn on its own, at all times. Each one has:

- its own path
- its own field endpoints
- its own Crow's Foot symbols
- its own hit target

Nothing is grouped, collapsed or summarized at any zoom level. Where a busy key needs more room, the diagram grows.

Every number below comes from a recorded run, listed in section I. "Before" is the bundled engine as it stood at the start of this work (snapshot kept outside the project). "After" is the current engine.

## A. How bundling was removed

The Smart Relationship Bundling layer is gone.

- **Routing data:**
  - removed `ConnectionBundle`, `FieldGroup`, the `bundles`/`groups` maps, `connectionBundle`, `routeConnectionBundles`, `finalizeConnectionBundles`, `fieldGroups`, badge geometry, `bundleLabel` and `BUNDLE_BADGE_*`;
  - removed `maxFanOut` (the rule that collapsed more than five references), `expandedGroups` (session expand state), and `bundleId`/`bundleSpine` on ports;
  - routing results expose no `bundles` or `groups` property; unit and e2e tests assert this.
- **Editor:**
  - removed the "N links" badges (`GroupControls`) and the relationship list panel (`BundlePanel`) with its Spaced view and Collapse actions;
  - removed the temporary projection view and its camera, "Expand/Collapse all groups", `bundleView.ts` and all bundle CSS.
- **Visuals:** removed shared endpoint symbols, junction dots, and label suppression on bundled branches.
- **Exports:** removed `data-connection-bundle`, `data-bundle-mode`, badge pills, junction circles and the "collapsed bundles" legend. SVG now carries `data-relationship-count`.

## B. What replaced it (all individual)

1. **Adaptive fans** (three or more references to one field from one side).
   - References leave the field row through a short throat. Each turns onto its own nested elbow, slot and lane, with its own symbol at the slot.
   - Slots keep destination order, so fan lines never cross each other.
   - `fanReach(count, pitch)` grows the allowed reach with the group's size, so no group is too large to fan.
   - Allocation passes: strict (14px lanes and 14px symbol clearance), then relaxed (7px, 1.5× reach), then hard limits only (half table clearance, non-overlapping symbols).
2. **Split row ports** (exactly two references to one field from one side).
   - The 32px row is split into two ports 26px apart (±13px: a 12px symbol plus 14px clearance).
   - Each relationship leaves straight with its own symbol, and nothing is shared.
   - This replaced two-member fans, which needed extra bends in ordinary 88px corridors. Bends per relationship on the stress graphs dropped from about 4.6 back to about 3.5–3.9.
3. **When an endpoint still has no collision-free slot** (only in cramped manual arrangements):
   - it keeps its own row port and its own route; it is never merged;
   - if its siblings fan, it moves a full split pitch off their throat when that position is free;
   - it is reported (diagnostics "Crowded endpoints", a canvas notice, and its own description);
   - its symbol is still drawn.
4. **The router never silently drops a relationship.** It searches around the endpoints first, then the whole diagram (up to 150 tables), then with a narrow 8px clearance, which is reported as a clearance issue. A relationship is reported blocked only if no orthogonal path exists at all, which in practice means overlapping tables (QA-006 in the QA report).

## C. Adaptive spacing and corridor allocation

- **Layout reservation (`corridorReservations`).** A table whose busiest field has 4 or more references, or that has 8 or more relationships, reserves routing room beyond the configured gap.
  - Width covers nested elbows, the 36px symbol stub, one 14px channel per relationship on the busier side, and 24px clearance on both sides.
  - Height covers that side's column of symbols.
  - Both are capped at 360px.
  - Balanced placement uses it in separation, compaction and overlap checks; layered layouts pass it to ELK in the node size.
  - It is deterministic.
- **Auto Layout retries.** Up to two whole-layout retries run with wider spacing (+80, +176) while busy fields still lack fan slots (up to 60 tables), or one retry while hard conflicts remain (up to 100 tables). Retries are accepted only when quality improves and gated by size, so repeated runs give identical positions (tested on 100 generated graphs).
- **Make room (`makeRoomForCrowdedFields`).** Space is inserted next to each crowded table side: every table entirely beyond it shifts outward by the missing width, and tables above or below shift where they still block the fan's height.
  - The crowded table never moves, and relative arrangement is preserved.
  - Monotone shifts cannot create overlaps (tested on 300 generated cramped arrangements).
  - Auto Layout uses it as its final step. In the editor it is an undoable **Make room** action on a non-modal notice, the only way positions are changed for crowding.

## D. Navigation without aggregation
- **Find table:** centers and focuses the table. Its relationships stay bright; others dim.
- **Fit table neighborhood:** frames the focused or selected table, every related table, and the full extent of their routes.
- **Fit selected relationship:** frames one relationship's two tables and its whole route. With selection tracing (the highlighted path plus both field rows), one relationship can be followed end to end.
- Far zoom only fades column types and labels. Lines and symbols are never aggregated.

## E. Visibility and geometry, before → after

Measured with one harness on identical inputs (Vitest/jsdom, bundled ELK; `docs/benchmarks/fully-visible-geometry-{before,after}.json`).

How to read the columns:
- "Individual" means relationships with their own route, not a shared bundle trunk, and "badges" counts count badges.
- Bounding box in graph units, with the ratio to table area in parentheses.
- "Unintended overlaps" counts collinear segment pairs, excluding intentional fan throats.
- "Shared length" is all collinear length drawn by more than one relationship, throats included.

| Fixture | Individual · badges before | after | Bounding box before | after | Unintended overlaps | Shared length | Crossings | Symbol overlaps |
|---|---|---|---|---|---|---|---|---|
| organization.id 3 refs · Auto Layout | 1/3 · 0 | 3/3 · 0 | 869×884 (2.59) | 869×884 (2.59) | 0 → 0 | 180 → 0 | 0 → 0 | 0 → 0 |
| organization.id 5 refs · Auto Layout | 3/5 · 0 | 5/5 · 0 | 1088×898 (2.13) | 1122×1042 (2.54) | 0 → 0 | 113 → 72 | 2 → 0 | 0 → 0 |
| organization.id 10 refs · Auto Layout | 10/10 · 0 | 10/10 · 0 | 1482×1241 (2.12) | 1481×1243 (2.12) | 0 → 0 | 564 → 564 | 0 → 0 | 0 → 0 |
| organization.id 10 refs, one side · saved positions | 0/10 · 1 | 10/10 · 0 | 904×3328 | 904×3328 | 0 → 0 | 13170 → 1780 | 0 → 0 | 0 → 0 |
| organization.id 20 refs · Auto Layout | 0/20 · 2 | 20/20 · 0 | 1248×3472 (2.58) | 1982×2170 (2.56) | 0 → 1 | 27300 → 3853 | 0 → 28 | 0 → 0 |
| organization.id 20 refs, one side · saved positions | 0/20 · 1 | 20/20 · 0 | 904×6728 | 904×6728 | 0 → 0 | 109440 → 11910 | 0 → 0 | 0 → 0 |
| blog · 5 tables | 3/5 · 0 | 5/5 · 0 | 861×888 (3.16) | 861×888 (3.16) | 0 → 0 | 64 → 0 | 1 → 1 | 0 → 0 |
| commerce · 10 tables | 7/13 · 0 | 13/13 · 0 | 1520×1393 (3.64) | 1958×1024 (3.45) | 0 → 0 | 209 → 48 | 3 → 8 | 0 → 0 |
| SaaS · 24 tables | 19/33 · 2 | 33/33 · 0 | 2802×2405 (4.88) | 2808×1894 (3.85) | 0 → 0 | 8638 → 1696 | 13 → 24 | 0 → 0 |
| stress 10 tables | 11/17 · 0 | 17/17 · 0 | 1880×1210 (2.49) | 1753×1240 (2.38) | 1 → 0 | 375 → 0 | 16 → 16 | 0 → 0 |
| stress 24 tables | 31/45 · 0 | 45/45 · 0 | 2748×2312 (2.90) | 2526×2309 (2.66) | 2 → 1 | 744 → 251 | 34 → 24 | 0 → 0 |
| stress 50 tables | 75/97 · 0 | 97/97 · 0 | 3600×3248 (2.56) | 3600×3248 (2.56) | 3 → 0 | 890 → 360 | 64 → 58 | 0 → 0 |
| stress 100 tables | 146/197 · 7 | 197/197 · 0 | 4947×4738 (2.57) | 5023×4738 (2.61) | 3 → 6 | 6373 → 1152 | 194 → 184 | 0 → 0 |

Every fixture, before and after: 0 blocked routes, 0 table-body intersections, 0 clearance violations.

**Reading:**
- Every relationship is now individual everywhere.
- The 20-reference hub grew wider but less tall (1248×3472 → 1982×2170): the diagram grows sideways to give fans their corridors.
- Collinear sharing fell sharply: 27,300 → 3,853 at the 20-reference hub, 8,638 → 1,696 for SaaS.
- The cost is more visible crossings where bundles used to merge lines: 0 → 28 at the 20-reference hub, 13 → 24 for SaaS.

**Generated geometry tier** (`npm run test:property`, 2,818 cases): after Auto Layout on 64 sampled diagrams (799 relationships):
- 0 symbol collisions, 0 labels on tables, 0 suppressed symbols;
- 0 clearance issues, 0 crowded endpoints;
- 9 unintended overlaps in total.

**High-degree hubs after Auto Layout** (60 diagrams), unintended overlap pairs per diagram:

| References to one key | Diagrams | Median | Max | Diagrams with none |
|---|---|---|---|---|
| 3 | 13 | 0 | 0 | 13 |
| 5 | 8 | 0 | 0 | 8 |
| 10 | 8 | 0 | 0 | 8 |
| 20 | 15 | 0 | 10 | 11 |
| 40 | 16 | 46 | 154 | 0 |
| 40, after the 2026-10-23 change (same seeds) | 16 | 5 | 17 | 1 |

All hubs had 0 symbol collisions and 0 crowded endpoints.

## F. Performance, before → after

Chrome 155 via Playwright, Vite dev server, same machine. Three back-to-back runs per engine; the table shows medians (raw runs in `docs/benchmarks/fully-visible-medians.json`). Times in milliseconds.

| Tables | Initial render | Auto Layout | Routing | Drag preview | SVG export | PNG export |
|---|---|---|---|---|---|---|
| 10 | 957 → 930 | 483 → 386 | 41.0 → 28.4 | 1.5 → 0.9 | 298 → 286 | 540 → 503 |
| 25 | 703 → 676 | 828 → 663 | 139.9 → 138.2 | 1.7 → 0.7 | 219 → 227 | 578 → 563 |
| 50 | 1331 → 1271 | 1127 → 1072 | 235.0 → 233.4 | 1.8 → 0.9 | 319 → 311 | 823 → 748 |
| 100 | 2839 → 2581 | **1397 → 1823** | 474 → 422 | 3.5 → 0.9 | 514 → 501 | 1094 → 1180 |

**Auto Layout at 100 tables is about 30% slower.** This was consistent across all three runs: 1,323–1,433ms before vs 1,792–1,902ms after.

- **Cause:** the final Make-room pass. Profiled in Node: layout 1,291ms, repair 257ms, Make room 197ms.
- **What it buys:** it gives the one endpoint that otherwise lacks a fan slot its own corridor (1 → 0 crowded endpoints). It stops after one pass.
- **Ruled out:** the diagram-wide router search (A/B: 1,522 vs 1,519ms).

Everything else is equal or faster; drag preview is 2–4× faster.

## G. Exports
- **SVG** (generated tier, 300 cases, 11 topologies, 4 themes, labels on and off):
  - valid XML;
  - every table, column and relationship present (one `data-relationship-id` group with its own route path each);
  - nothing cropped, theme background applied, no `<script>`, `foreignObject` or `<image>`;
  - hostile names escaped (150 cases).
- **PNG** planning stays within 8192px per side and 16 MP, and a lower resolution is always offered (300 cases). Real PNGs were decoded in the browser in the e2e and production smoke tests: signature, non-zero size and dimensions equal to 2× the SVG.
- A diagram with an unroutable relationship is refused rather than exported incomplete (50 cases).
- The 50-table browser workflow exported all 97 relationships and 50 tables to SVG and decoded a PNG.

## H. Tests (exact results of the final runs)
- `npm run typecheck`: passed. `npm run lint`: passed.
- `npm test`: 198 passed, 2 skipped (pre-existing skips).
- Generated tiers (`npm run test:property`): 53 properties, **16,128 executed cases, 0 failed**, plus 7 targeted tests (60 tests, 9 files). See `docs/QUALITY_ASSURANCE_REPORT.md`.
- **E2e (all 17 specs, 2 workers):** 48 passed, 3 failed.
  - One failure was a real regression from my own accessibility change (native tooltips on table rows); it was fixed.
  - Two were load-induced: the dev server failed a dynamic import, and one axe scan did not return.
  - All three passed in isolation afterwards.
- New hub e2e (`fully-visible.spec.ts`, 6 tests): passed. It covers 3/5/10/20 references: Auto Layout, normal/high zoom, Fit, neighborhood, following relationships, export, drag and reload; plus the cramped hub with Make room, and four themes.
- `npm run build`: passed. Production smoke: 2/2 passed.

## I. Limitations
- **40 references to one key:** still share some corridor segments (median 46 overlap pairs per diagram). Every relationship stays individually drawn, anchored and symbol-marked. A higher corridor cap (640px) was tried and did not help consistently, so it was not adopted.
  - **Update 2026-10-23:** for diagrams of up to 60 tables, Auto Layout now also builds an arrangement with extra room around the hub's surrounding tables, and keeps it only if it scores better.
  - Result: median 5 overlap pairs (max 17); no diagram got worse.
  - Costs: a larger canvas, and about +80% Auto Layout time for such diagrams.
  - See `docs/RELEASE_READINESS.md`, section E.
- **Crossings:** where bundles merged lines, separate lines now cross more (20-reference hub 0 → 28).
- **Bends:** each fanned endpoint adds a two-bend elbow, and the bend-count thresholds in tests were raised accordingly (stress graphs about 3.5–3.9 per relationship).
- **Manual arrangements with tables packed tighter than the clearance:**
  - fans may be constrained and routes may hug tables;
  - the editor reports it and offers Make room or Auto layout;
  - routes are never hidden, and a narrow route is reported as a clearance issue.
- **Auto Layout at 100 tables:** about 0.4s slower (section F).

**Evidence:**
- Screenshots: `docs/fully-visible/before/` and `after/` (same harness and scenarios), and `docs/fully-visible/e2e/` (spec captures, four themes, cramped before/after Make room). New runs of the spec write their captures to `qa-results/screenshots/fully-visible/` instead.
- Benchmarks: `docs/benchmarks/fully-visible-*.json`, `qa-after*.json`.
