# SchemaGrid UI redesign and Reset View repair

**Date:** 2026-10-23. Local development only: no Git operations, no deployment, nothing uploaded.

Screenshots: `docs/ui-redesign/`, captured from the running app with Chrome 155 at 1440×900 unless noted. `00-before-workspace-1024.png` is the pre-redesign workspace at 1024×768.

## 1. Problems found in the audit

Measured in the running app before any change (`00-before-workspace-1024.png`).

**Chrome took the space instead of the canvas.**
- Two stacked header rows.
- The ERD panel had its own header row.
- The diagram toolbar floated as a separate card.
- Zoom controls and the Mini Map shared a bottom strip.
- The SQL panel took about 40% of the height by default.
- At 1024×768 the actual canvas was roughly 440×220 px.

**Duplicates:**
- A Settings menu that only repeated Appearance and Command palette, both already in the bar.
- Two "fit" buttons, Fit diagram and Reset view, with different and confusing results.
- The table and relationship count shown three times: the second row, the ERD header ("N tables · N links"), and the SQL status bar.
- New project in the bar and Create in the Projects dialog.

**Low-frequency controls always visible:**
- the Load example select;
- Focus Mode as a text button;
- three panel toggles;
- an inspector that showed "Select a table" whenever nothing was selected.

**Visual noise on the welcome screen:**
- an eyebrow label;
- a trust row;
- a feature strip;
- numbered example cards;
- a fake window bar on the preview.

**Inconsistent controls:** button heights of 25–42 px, several border weights, and floating cards with their own shadows.

## 2. Structure before and after

| Area | Before | After |
|---|---|---|
| Global bar | Row 1: brand, "WORKSPACE" label, name, save status, 12 controls. Row 2: tabs, Focus Mode, 3 panel toggles, counts | One 52 px bar: brand / name · save status · **tabs (center)** · JSON and SQL toggles · Undo, Redo · Projects, Save, Export · Command palette, Appearance |
| Design workspace | JSON, ERD and inspector side by side; SQL open below | Canvas first. JSON open (needed to generate). SQL one click away (closed by default). Inspector **contextual**: present only while a table or relationship is selected, with a close button |
| ERD panel | Header row; floating toolbar card; bottom strip with zoom controls and the Mini Map | **Toolbar row:** Find table, Auto layout (the only accented action) with layout options, then Add table, Display, Export. **Status bar:** counts, Focus table, Fit selection, Zoom −/%/+, **Reset view**, Focus mode |
| Inspector | Every field always expanded; provenance and indexes always shown | Essentials first: name, columns with PK, nullable and unique. Column defaults behind an "Add default" link (shown inline when set). Indexes and inference details in collapsible sections |
| Welcome | Hero, eyebrow, trust row, preview with window bar, numbered examples, feature strip | Hero with one primary and one secondary action, a three-step "how it works", the preview, and plain example cards |

## 3. Elements removed

- **Mini Map**, including its three toggles (Hide/Show, Collapse, Expand). Details in section 5.
- **The second header row:** its tabs moved into the bar.
- **The duplicate Settings menu.**
- **The New project button:** Create remains in the Projects dialog and the command palette.
- **The Load example select:** moved into the Projects dialog.
- **The inspector toggle:** the inspector now follows selection.
- **The ERD header row:** title, "N tables · N links" and + Table. Add table moved into the toolbar; the count is shown once, in the status bar, without "links" wording.
- **The Fit diagram button,** merged into Reset view (section 6).
- **On the welcome screen:** the eyebrow, trust row, feature strip, example numbers and preview window bar.
- **62 dead CSS selectors,** pruned from `styles.css` and `studio.css` (Mini Map, old navigation row, settings menu, old project title, removed welcome parts).

## 4. Controls consolidated

- **Fit diagram plus Reset view → Reset view:** one centered overview, deterministic (section 7). The palette's "Fit View" became "Reset View".
- **Appearance and Command palette:** one entry point each in the bar, plus keyboard (Ctrl/⌘ K).
- **Project actions:** the Projects dialog holds open, rename, export, delete, import, create and examples; the bar keeps Save and Export.
- **Focus mode:** a small toggle in the canvas status bar, the palette command, and Esc to exit.
- **One control language** in a final style layer, `src/refine.css`, built only on theme tokens:
  - 32 px controls, 30 px toolbar controls, 28 px status-bar controls;
  - 6, 8 and 10 px radii;
  - hairline borders;
  - no floating cards;
  - one menu surface style;
  - focus rings on every control.

## 5. Mini Map removal

Removed from code, not hidden:
- **`ErdPanel.tsx`:** the `<MiniMap>` render, the `MiniMap` import, the ResizeObserver and size state, and the three toggle buttons with their icon imports.
- **Model and store:** `MiniMapMode` and `DiagramSettings.miniMap` in `models/schema.ts`, the `miniMap` default, and the `miniMap` comparison in the store's `setDiagram`.
- **Persistence:** the `miniMap` field in the project-file schema (`persistence.ts`). Older project files that still contain `miniMap` import fine: the field is ignored and dropped. A unit test covers this.
- **CSS:** all `minimap-*` and `react-flow__minimap*` rules.
- **Tests:** the old Mini Map assertions became absence assertions (no map, no toggle). The safe-area check and the responsive containment check no longer measure a map.

Panning, trackpad, zoom, selection, dragging, Auto Layout, search, focus and keyboard edge navigation are unchanged, and all of them are covered by the browser suite.

## 6. Root cause of the wrong Reset View

The button called `flow.setViewport({ x: 20, y: 80, zoom: 1 })`, a fixed camera.
- It put the canvas origin (0, 0) near the top-left at 100% and ignored where the diagram actually was.
- Auto Layout, dragging and imports place tables anywhere in graph space, often far from the origin or at negative coordinates.
- So "Reset" showed an arbitrary region, often empty or with tables cut off.

Second problem: Fit diagram used React Flow's `fitView`. That frames only React Flow's internal node lookup (not relationship routes) and could run before the store's new positions had been measured. That is why it differed from Reset and could be off after layout.

## 7. The correction

`src/features/erd-editor/viewportFraming.ts` holds two pure functions:
- **`diagramBounds(tables, routes)`:** the union of every table rectangle and every route point (fans and detours can extend beyond the tables).
- **`centeredViewport(bounds, canvas, { padding: 48, minZoom: 0.12, maxZoom: 1 })`:**
  - `zoom = clamp(min((W − 2p) / w, (H − 2p) / h), 0.12, 1)`
  - `x = W/2 − centerX · zoom`
  - `y = H/2 − centerY · zoom`
  - rounded, so identical inputs give identical outputs;
  - an empty diagram gets `{ x: W/2, y: H/2, zoom: 1 }`.

**Inputs at click time, in `ErdPanel.tsx`:**
- the tables' current positions from the store, including a table being dragged;
- each node's measured size from React Flow's internal node, falling back to the model size;
- the current routes;
- React Flow's own measured pane size.

The pane is the canvas only: the toolbar and status bar are separate grid rows, and side panels resize it. So the result is centered in what the user actually sees.

**Camera only.** It calls `setViewport`; no table moves, no route is recomputed, no history entry is added.

**Auto Layout** frames its result the same way, directly from the laid-out positions and routes instead of React Flow's possibly stale node lookup. It keeps a readable working zoom (0.85–1.05); Reset View gives the full overview.

**No timers involved.** Repeated clicks, or a click during the animation, land on the same transform.

**Measured (`docs/ui-redesign/03`, `04`, `06`, `10`).** Offset is the drawn diagram's center (tables plus routes) against the canvas center.

| Situation | Canvas | Offset after Reset View | Whole diagram visible |
|---|---|---|---|
| After an extreme pan to 137% zoom (diagram about 1,390 px off-center) | 846×746 | 0 px, 0 px | yes |
| Second click | 846×746 | identical transform | yes |
| Inspector closed (canvas widens) | 1134×746 | 0 px, 0 px | yes |
| 100-table diagram | 846×702 | 0 px, 0 px at 15.9% | yes |
| Table positions before and after Reset View | n/a | unchanged | n/a |

## 8. Related fixes found during verification

- **QA-010, a symbol vanishing without a report.** A manual move left two connected tables 49 px apart, and one cardinality symbol was silently not drawn: its route stub was too short.
  - `inspectGeometry` now reports an endpoint whose stub cannot hold its symbol as missing clearance (`symbolRoomMissing`, using the same rule that draws the symbol).
  - So the move raises the usual Move conflict with Fix Automatically, which restores every symbol.
  - Geometry after Auto Layout is unchanged: the geometry tier passes, and layout timings are identical (commerce 199 vs 202 ms).
- **Connection handles were half clipped** by the column list's rounded-corner clipping, so the outer half could not be grabbed. They now sit just inside the row edge.
- **Export progress** moved to its own full-width row; it used to sit under the new status bar.
- **The 768 px canvas was 24 px wider than the screen.** The toolbar can now shrink. Button labels follow the diagram's own width (a container query) instead of disappearing below 1360 px.
- **Inline SVG favicon.** It removes the console 404 for `/favicon.ico` and works offline.
- **On-demand panels no longer blank the workspace.** The inspector (on selection), SQL (on toggle) and JSON panels each have their own Suspense boundary and preload with the workspace (see section 13).

## 9. Screenshots

**Workspaces:**
- `01-welcome.png`
- `02-workspace-after-generation.png`
- `05-inspector-open.png`
- `06-inspector-closed-reset.png`
- `07-sql-open.png`
- `08-command-palette.png`
- `09-appearance.png`

**Reset View evidence:** `03-after-extreme-pan.png` → `04-after-reset-view.png`, and `10-large-reset-view.png` (100 tables).

**Themes:** `theme-graphite-pro.png`, `theme-midnight-blue.png`, `theme-light-studio.png`, `theme-developer-studio.png`.

**Widths:** `width-390.png`, `width-768.png`, `width-1024.png`, `width-1920.png`.

## 10. Responsive results

| Width | Page overflow | Top bar | Notes |
|---|---|---|---|
| 390 | 0 px | 3 rows: name / actions / tabs (135 px) | Tab icons hidden; canvas first, then JSON, then inspector |
| 768 | 0 px | 2 rows: actions / tabs (91 px) | Toolbar fits its column (it was 24 px too wide before the fix) |
| 1024 | 0 px | 1 row (52 px) | Auto layout keeps its label |
| 1440 | 0 px | 1 row | Reference layout |
| 1920 | 0 px | 1 row | |

No top-bar control falls off-screen at any width. The browser suite also checks five widths in all four themes.

## 11. Accessibility

- **axe-core 4.14.0 (WCAG 2.1 A/AA):** 25 scans (the welcome page, then Design, Explain, Analyze, Compare, the Appearance dialog and the Command palette in each of the four themes): **0 violations** (`docs/qa/accessibility.json`, from the final browser runs).
- **Every icon control has an accessible name.** Visible text is part of the name, for example "JSON" inside "Toggle JSON source".
- **Every control has a keyboard focus ring.**
- **The tabs keep arrow-key navigation.**
- **The inspector close button is a real button.**
- **No native `title` tooltips on table rows or headers.** They appear only on toolbar controls, which also have `aria-label`.
- **Reduced motion:** honored; camera moves are instant.

## 12. Performance

- **Reset View cost:** one pass over tables and route points plus `setViewport`. No layout, routing, SQL generation or history work.
- **The UI added no dependencies.** `refine.css` is 13 kB unminified, and 3.7 kB of dead CSS was pruned.
- **Auto Layout timing is unchanged.** It now frames its result directly rather than waiting two frames for `fitView`.
- **Production bundle:** `npm run build` passes. The bundle contains no QA tooling (0 matches for fast-check, PGlite, axe-core, node-sql-parser, Vitest, Playwright or `qa-results`). The only "Mini Map" strings left are inside React Flow's own library code (its default aria-label table and its MiniMap component, which the library build does not tree-shake); the app never renders it. The Monaco chunk-size warning is unchanged.

## 13. Automated tests

| Check | Result |
|---|---|
| `npm run typecheck`, `npm run lint` | Pass, 0 warnings |
| Unit and integration (`npm test`) | **207 passed**, 2 skipped (container-gated). New: 6 framing tests (`viewportFraming.test.ts`) and QA-010; Mini Map unit tests replaced by a legacy-import test |
| Generated geometry property tier | 10/10 after the QA-010 change |
| Browser suite (17 → 18 specs, **61 tests**) | **61/61 on one worker** (`PW_WORKERS=1`, 4.8 min). With two workers: 60/61 (one unexplained failure, below) |
| New Reset View spec (`e2e/reset-view.spec.ts`, 10 tests) | Covers generation, extreme pan and zoom, repeated clicks, zoom out, relationship selection, inspector open and closed, JSON panel resize, browser resize, table drag, Auto Layout, theme switch, reload, 1/2/5/24/50/100 tables, Make Room, an animated camera move with a double click, and an empty diagram. Each case reads the real React Flow transform, checks the drawn diagram is centered within 2 px and fully visible, and checks that table positions, relationships and history are unchanged |
| Mini Map absence | Asserted in the workspace, themes (all widths) and Reset View specs |
| Production build and smoke (`playwright.production.config.ts`) | Build passes; smoke 2/2. It fails on any page or console error; the SQL panel is now opened explicitly |

Tests updated for the new interface, each for a stated reason:
- "Fit diagram" became "Reset view" (merged control).
- Examples load through the Projects dialog.
- SQL is opened where a test reads it (closed by default).
- The inspector is reached by selection (contextual).
- The removed Application settings menu was replaced by the Appearance button.
- Mini Map assertions became absence assertions.
- One test waits for deterministic readiness (`rendered()`) instead of a fixed 5 s count, with the measured cause in a comment.
- The 50-table test follows the product's Move conflict flow when it appears (QA-010).

No assertion was weakened, and no test was skipped.

**Two-worker runs: findings.** Early two-worker runs failed in bulk (42–47 of 55) with "Loading workspace tools…" on screen. The cause was a real defect in this redesign:
- the inspector and SQL panel now mount on demand, inside the workspace's single Suspense boundary;
- so the first selection or the first SQL toggle blanked the whole workspace until that panel's code arrived.
- Fixed by giving each on-demand panel its own boundary and preloading their code with the workspace.
- Two-worker runs then reached 53/55, and later 60/61.

The remaining failures were:
- Chrome failing to capture a full-page 100-table screenshot with 0.79 GB free (environmental);
- one 2-table Reset View test whose canvas controls were missing, observed once. Its snapshot was overwritten by the next run, and it did not reproduce in 18 targeted two-worker repeats or in the one-worker full run. It is not explained; the test now records page errors and asserts the controls are present before panning, so a recurrence will show its cause.

One full run took 3.8 h because the laptop was on battery and apparently suspended. It is not counted.

## 14. Remaining limitations and trade-offs

- **The initial camera after loading a project still centers on the selected table** at about 95%, as before, so the table being inspected is in view. It is not a full overview; Reset View gives the centered overview in one click.
- **The SQL panel is closed by default** (canvas first). It opens with the SQL toggle in the top bar or "Open SQL" in the palette, and the preference is remembered.
- **The inspector opens with the first table selected** after an example or import loads, as before. Closing it clears the selection.
- **Use one worker on this machine** (`PW_WORKERS=1`): 61/61. With two workers and 0.3–0.8 GB free, the dev server delivers lazy chunks slowly (Monaco's JSON mode measured at 5,086 ms), and one unexplained failure was seen (section 13).
- **Performance was not re-benchmarked as a whole.** The one benchmark run during this work was taken on battery power, about 2× slower everywhere including the unchanged routing engine, so it is not comparable. The changed code paths were measured directly: Reset View is one pass over tables and route points; Auto Layout with and without the QA-010 check measured 199 vs 202 ms.
- **A very tight manual arrangement** can still need Fix Automatically or Auto layout to give every symbol room. It is now always reported instead of hidden.
