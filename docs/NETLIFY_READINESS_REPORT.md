# SchemaGrid Netlify readiness report

**Date:** 2026-10-24. **Scope:** release cleanup, security review, Netlify configuration and verification of the production build (`dist/`) for a manual Netlify deployment.

- Nothing was deployed, uploaded or published. No Git or GitHub operation was run.
- Before any change, the whole project except `node_modules/` was backed up next to the project folder as `SchemaGrid-backup-2026-10-24-pre-release-cleanup.tar.gz` (31.9 MB). The archive was extracted to a temporary folder and compared file by file with the project: identical.
- **Environment:** Windows 11 Home 10.0.26200, Node 24.18.1, npm 11.16.0, Playwright 1.64.0, Google Chrome 155 and Microsoft Edge (installed channels). About 3.5 GB of memory was free, so browser tests ran with one worker. Firefox and Safari (WebKit) are not installed, and Playwright's own browsers were not downloaded.

## Final decision

**READY WITH DOCUMENTED LIMITATIONS**

The production build is a complete static site that needs no server, database, credentials or environment variables. It was served exactly as Netlify serves it, with the same response headers, and passed every release check in Chrome and Edge. The limitations below are documented, none blocks a release, and none corrupts or hides data: one dependency advisory that the application no longer reaches, browsers that could not be tested here, and the per-site nature of browser storage.

## 1. Architecture: is a static deployment sufficient?

**Yes.**

- SchemaGrid is a React 18 + Vite 6 single-page application. All work (inference, layout, routing, SQL generation, exports) runs in the browser, partly in Web Workers.
- **No network calls.** The source has no `fetch`, XMLHttpRequest, WebSocket or analytics code. Monaco is bundled locally (`loader.config({ monaco })`), not loaded from its default CDN.
- **No client-side routes.** There is no router and no use of the History API; the app always lives at `/`.
- **Persistence** is browser-local: IndexedDB database `schemagrid` (projects and autosave) and `localStorage` key `schemagrid-preferences` (theme, panel sizes).
- `dist/` contains only static files: HTML, JavaScript, CSS, one font, `_headers` and a text file of license notices.

## 2. Dependencies: is any runtime server required?

**No.** Node.js is needed only to build. The 13 direct runtime dependencies are React, React DOM, `@xyflow/react`, `elkjs`, `monaco-editor`, `@monaco-editor/react`, `@radix-ui/react-dialog`, `cmdk`, `idb`, `lucide-react`, `motion`, `zod` and `zustand`. All of them are bundled into `dist/`.

**Change:** `html-to-image` was removed. It was a runtime dependency that no source file imported; only a benchmark mentions its name in a text check.

## 3. Build: did the production build pass?

**Yes.** `npm run build` runs `tsc -b`, then `vite build` (about 14 s), then `scripts/third-party-notices.mjs`. It reports no errors. As before, Vite warns that three files exceed 500 kB: the Monaco editor chunk, Monaco's JSON language chunk and the ELK worker. All three are loaded only when the workspace opens. The welcome page loads just `index.html`, one CSS file and one JavaScript file (verified in the browser).

## 4. Assets: do all assets and workers resolve?

**Yes.**

- Every file referenced by `index.html` returns 200 with the correct content type.
- The ELK layout worker, the Monaco editor and JSON workers, and the PNG export worker all start under the production Content-Security-Policy in Chrome and Edge. The tests fail on any console error, CSP violation or Monaco "could not create web worker" fallback, and none occurred.
- Every lazy-loaded panel opened during the tests.
- Asset URLs are root-relative (`/assets/...`), which matches Netlify, where a site is always served from the root of its address.

## 5. SPA routing: are redirects configured correctly?

**No redirect is needed, and none is configured.**

- The previous `netlify.toml` contained a catch-all `/* → /index.html 200` rewrite. The app has no client-side routes, so that rule was removed.
- Without it, a missing file returns a real 404. With it, an outdated or missing JavaScript chunk would have been answered with HTML, which hides the real cause.
- Refreshing the page works, because the page is always `/`; the tests reload it repeatedly.
- Paths such as `/workspace` correctly return 404.
- `netlify.toml` now holds only the build settings (`npm run build`, publish `dist`), for a possible future Git-based deploy. A drag-and-drop deploy uses `dist/_headers`.

## 6. Browser storage: does local persistence work?

**Yes**, in the production build in Chrome and Edge:

- save, autosave and reload restore the same schema, dialect, diagram settings and project ID;
- the saved project is listed in the Projects dialog;
- the theme persists across a reload;
- a downloaded project file re-imports with identical tables and relationships.

The existing browser suite also covers storage being unavailable.

**Behavior to know** (documented in the README and the deployment guide):

- Storage belongs to one origin. Projects saved at `http://localhost:5173` do not appear on the Netlify address, and changing the Netlify site name or adding a custom domain changes the origin again.
- Publishing the site moves no projects. Project JSON export and import is the transfer path, and it was verified.

## 7. Security: are there release-blocking findings?

**No release-blocking findings remain.** One real issue was found and fixed (7.1). One dependency advisory remains in the audit output and is not reachable from the application (7.2).

### 7.1 Fixed: memory exhaustion on a crafted project import (QA-011)

**Finding.** Project files are validated with zod 3, whose `z.array()` validates every element and records an issue for each invalid one, even after a `.max()` limit has been exceeded. Measured with the real `deserializeProject` on files just under the 10 MB import limit:

| Crafted file | Before | After |
|---|---|---|
| 4.95 M invalid `snapshots` entries | 2.6 s, 1.7 GB heap | 58 ms, 64 MB |
| 3.3 M invalid `snapshots` objects | 9.1 s, 2.7 GB heap | 469 ms, 236 MB |
| 3.3 M invalid `tables` objects | 14.1 s, 3.8 GB heap | 472 ms, 236 MB |

The "before" figures would crash or freeze a browser tab on import. The remaining cost in the "after" column is `JSON.parse` itself.

**Fix.** In `src/features/project-manager/persistence.ts`, a small `list()` helper validates collections element by element. It stops at the first invalid element and checks a collection's length before looking at its elements. Error messages are unchanged, for example `schema.tables.0.id Required`.

**Tests.**
- New unit regression QA-011 in `src/tests/qaRegressions.test.ts`. It fails on the old code (6.3 s against a 3 s bound) and passes on the new code.
- Covered in the production browser test: a 9.6 MB crafted file is rejected quickly, and the interface stays responsive.

### 7.2 Dependency audit

`npm audit` reports **1 high-severity advisory and nothing else**: zod < 4.6.6, GHSA-mrhx-c7xc-m3w5 (memory exhaustion while validating oversized constrained collections).

- The only fix is zod 4.6.7, a breaking major upgrade. It would not address unconstrained arrays, which the measurements above show are just as costly.
- zod is used only in `persistence.ts`. After the fix in 7.1, no `z.array()` or array `.max()` runs on imported data.
- Decision: keep zod 3.25.76 for this release. The advisory remains visible in `npm audit` and is documented here.
- A zod 4 migration is a reasonable follow-up. It is not needed for this release.

### 7.3 Response headers (`public/_headers`, copied to `dist/_headers`)

| Header | Value |
|---|---|
| Content-Security-Policy | `default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self'; connect-src 'self'; worker-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'` |
| X-Content-Type-Options | `nosniff` |
| X-Frame-Options | `DENY` |
| Referrer-Policy | `strict-origin-when-cross-origin` |
| Permissions-Policy | `camera=(), microphone=(), geolocation=(), payment=(), usb=()` (the clipboard stays allowed for Copy SQL) |
| Cache-Control on `/assets/*` | `public, max-age=31536000, immutable` (file names are content hashes) |

**Notes on the policy:**

- Scripts and workers are limited to the site itself: no `unsafe-eval` and no `unsafe-inline` scripts. The full application ran under this policy with no violation.
- `style-src 'unsafe-inline'` is required, because Monaco and React Flow insert style elements at run time.
- `img-src data:` is needed for the inline favicon.
- `index.html` keeps Netlify's default revalidating cache, so a new deploy is picked up on the next load.

**How it was tested locally.** `vite preview` ignores `_headers`. The new `scripts/preview-dist.mjs` (`npm run preview`) serves `dist/` the way Netlify does: it applies `dist/_headers`, uses Netlify's default Cache-Control, returns a real 404 for missing files, and never serves `_headers` itself. All production tests run through it.

### 7.4 Input handling and other checks

| Check | Result |
|---|---|
| HTML injection | No `dangerouslySetInnerHTML`, `innerHTML`, `eval` or `new Function` in the source. Table and column names such as `<img src=x onerror=…>` and `"><script>…` render as text: the canvas creates no element from them, and the SVG export escapes them (validated by parsing; no script, event-handler attribute, `foreignObject` or `javascript:` URL). |
| Prototype pollution | `__proto__` and `constructor` keys in JSON input and project files stay plain data (existing property tests, plus a production browser test). |
| Size and depth limits | JSON input about 5 MB, project files 10 MB, nesting 32 levels; PNG preflight limits pixels and memory. |
| Malformed imports | Invalid JSON, wrong formats and broken references are rejected with a message, and the workspace keeps working. |
| Secrets | No API keys, tokens, credentials or `.env` files in the source tree or in `dist/`. The only "password" is `audit`, used for disposable local MySQL test containers. |
| Personal paths | None in `dist/`. Absolute paths that contained the Windows user name were removed from `docs/` (a backup path and coverage-summary keys, which are now project-relative). |
| Network | The production tests block every request to another origin and record it: none was made, so user JSON is never sent anywhere. |
| Source maps | None generated, none in `dist/`. |
| Licenses | Third-party license banners are preserved in the bundle. `dist/THIRD-PARTY-NOTICES.txt` is new: it lists the 60 bundled production packages with version, license, source address and full license text. It includes elkjs (EPL-2.0), whose source address the license asks distributors to provide. |

## 8. Performance: are normal workflows responsive?

**Yes.** Measured on the production build through the interface (one worker; this machine varies by about ±25% from run to run). The times include Playwright's own interaction overhead.

<<SCALE_TABLE>>

**Observations:**

- No main-thread freeze. When measured separately, dragging a table in a 100-table diagram produced no task longer than 80 ms, and panning produced no long tasks.
- A 1.1 MB nested JSON document (3,000 records) was parsed and inferred in about half a second.

**Fixed: a notification covered the canvas controls.** The first production run measured about 4.5 s for "pan and zoom" at 50 and 100 tables.

- **Cause.** Dropping a table where it could not be placed showed the notification "No nearby placement was available…". The notification was fixed to the bottom-right corner, directly over Zoom in, Zoom out and Reset view, and stayed there for about 3.6 s. A real user's click there would have hit the notification instead.
- **Choice of position.** Candidate positions were measured at 1440, 1280, 1024, 768 and 390 px wide.
- **Fix.** Notifications now sit at the bottom center, above the canvas status bar (`src/styles.css`, `src/studio.css`). Phones keep the bottom edge, and Focus Mode keeps its own offset.
- **Result.** Zoom in now responds in about 0.1–0.15 s after such a drop. The production test asserts that no notification covers Zoom in, Zoom out or Reset view after a drop.

## 9. Exports: do all supported exports work?

**Yes,** each one validated independently of the application:

| Output | Validation |
|---|---|
| PostgreSQL `.sql` | Executed on a real PostgreSQL engine (PGlite, PostgreSQL compiled to WebAssembly). The edited journey schema created 5 tables and 4 foreign keys. The 1.1 MB nested document created every inferred table and foreign key, including a 76-character column name that has to be shortened to PostgreSQL's 63-character limit. |
| MySQL `.sql` | Every statement parsed with `node-sql-parser` in MySQL mode, and the foreign-key count matches. No live MySQL server was available in this session; live MySQL 8.4 runs are recorded in `docs/RELEASE_READINESS.md`. |
| Project JSON | Valid JSON; save, reload and re-import give identical tables and relationships. |
| SVG | Valid XML in the browser's parser. The number of tables, relationship paths and relationship symbols matches the schema exactly, from 5 tables up to 100 tables with 197 relationships. No unsafe markup. Plausible dimensions. |
| PNG | Correct PNG signature, decoded by the browser, plausible dimensions, and more than 1% non-background pixels. Diagrams beyond the safe size (100 tables) take the offered lower-resolution path. |
| Repeated exports | SVG and PNG were exported twice in a row in the journey, and every diagram in the scale test was exported. The earlier smoke test also confirms that each PNG worker is terminated and each image URL released. |

## 10. Tests: what passed, failed or was skipped

All results are from the final code and the final `dist/`.

<<TEST_TABLE>>

**Not run in this session:**

- **The generated property tiers** (`npm run test:property`, about 16,000 cases), plus coverage and mutation testing. Their last full runs (2026-10-23, 0 failures) are in `docs/RELEASE_READINESS.md`. Since then, the only logic change is the import validator, which is covered by the unit, QA-011 and production tests.
- **Live MySQL and the container-gated suite.** Docker is not running.
- **Firefox and WebKit.** Not installed.

## 11. File cleanup

**Removed** (all included in the backup archive):

- **Assistant and agent tool state** (local data from AI-assistant tooling, unrelated to the application): `.swarm/` (memory databases), `.claude-flow/`, `agentdb.rvf`, `agentdb.rvf.lock`, `ruvector.db`, and `.claude/` (a preview launch configuration).
- **Superseded development reports** (each one said it was historical or superseded): `ENDPOINT-ALLOCATION-REPAIR.md`, `ERD-ENGINE-2.md`, `EXPORT-PERFORMANCE-AUDIT.md`, `HIGH-DEGREE-ROUTING-AUDIT.md`, `OVERLAP-REPAIR-AUDIT.md`, `PREMIUM-UI-AUDIT.md`, `RELATIONSHIP-ROUTING-AUDIT.md`, `SMART-RELATIONSHIP-BUNDLING.md` (it describes connection bundling, which was later removed), `UI-ERD-AUDIT.md`, and the duplicate progress log `QA_PROGRESS.md`.
- **Screenshot sets belonging to those reports**, 157 screenshots and 10 metric files in total: `docs/endpoint-allocation/`, `erd-engine-2/`, `high-degree-after/`, `high-degree-before/`, `routing-after/`, `routing-before/` and `smart-bundling/`.
- **Thirteen obsolete benchmark records** in `docs/benchmarks/`, including a run taken on battery power.
- **Generated outputs:** the old `dist/`, `qa-results/` (including a coverage HTML copy of removed Mini Map code) and `test-results/`.
- **Dead configuration:** `tailwind.config.js` (Tailwind 4 does not read it, and none of its tokens were used).
- **Three unused CSS rules:** `.severity-summary` and two `.diagram-tool-group` rules.
- **The unused dependency** `html-to-image`.

**Kept:**

- all source code, every test (no test was removed or weakened), fixtures, the benchmark, the runtime database test and the QA scripts;
- `LICENSE`;
- the current engineering records: `QUALITY_ASSURANCE_REPORT.md`, `RELEASE_READINESS.md`, `UI-REDESIGN.md` and `FULLY-VISIBLE-RELATIONSHIPS.md`, with their screenshots and evidence (`docs/qa/`, and the benchmark records they cite).

There was no `CLAUDE.md` or `AGENTS.md` in the project.

**Changed:**

- **Browser tests** that wrote screenshots into `docs/` (which recreated the deleted collections on every run) now write them to the git-ignored `qa-results/screenshots/`.
- **`.gitignore`** now covers `.env` files and local tool state.
- **`README.md`** was rewritten. It had described the removed Mini Map, connection bundling with "N links" badges, a removed document and Netlify Git import.
- `docs/` went from about 31 MB to 9.6 MB.

## 12. Bundle inspection: what is inside `dist/`?

**38 files, 7,678,549 bytes (7.3 MiB), about 2.1 MB compressed.** There are no source maps, images, fonts other than Monaco's icon font, redirect files or development files.

| Kind | Files | Size |
|---|---|---|
| Entry HTML | `index.html` (favicon inlined as a data URI) | 1.1 kB |
| Netlify headers | `_headers` | 0.9 kB |
| License notices | `THIRD-PARTY-NOTICES.txt` | 112.5 kB |
| JavaScript, initial | `assets/index-*.js` (React, the shell and the stores) | 274 kB (83 kB compressed) |
| CSS, initial | `assets/index-*.css` | 93 kB (18 kB compressed) |
| JavaScript, lazy | 26 more chunks: Monaco editor 2.97 MB, Monaco JSON mode 1.12 MB, ERD panel 235 kB, dialogs 82 kB, geometry 54 kB, motion 48 kB, and panels and icons under 15 kB each | |
| Web Workers | `elk-worker.min-*.js` 1.58 MB, `json.worker-*.js` 409 kB, `editor.worker-*.js` 277 kB, `png.worker-*.js` 1.3 kB | |
| CSS, lazy | the Monaco editor and Monaco JSON stylesheets | 120 kB and 67 kB |
| Font | `codicon-*.ttf` (Monaco icons) | 153 kB |

Unusually large files: the Monaco editor and its JSON language support, and the ELK worker. They are the stock builds of those libraries, loaded only when the workspace opens.

**Text search of `dist/`, with no match for:**

- personal paths or the user name;
- `localhost`, `127.0.0.1` or development ports;
- `/src/` paths, `sourceMappingURL` or `import.meta.env`;
- QA tooling: fast-check, PGlite, axe-core, node-sql-parser, Vitest, Playwright;
- `qa-results`, `CLAUDE.md`, `.claude`, `ruflo` or `swarm`;
- secret patterns.

**Harmless matches, explained:**

- `claude`, `openai`, `gist-secret`: names of icons in Monaco's built-in icon font (third-party glyph names).
- `password`: an HTML input type in browser utility code.
- `https://cdn.jsdelivr.net/npm/monaco-editor`: the default setting of `@monaco-editor/loader`, which the app overrides. No request is ever made to it.

## 13. Remaining risks and what is not verified

1. **The real Netlify platform was not used.** Headers, caching and 404 behavior were reproduced locally from the same `_headers` file. After deploying, the guide asks the user to confirm in DevTools that `content-security-policy` is present.
2. **Firefox and Safari were not tested.** Chrome and Edge were tested (both Chromium). The application uses only standard APIs (IndexedDB, Web Workers, OffscreenCanvas with a canvas fallback, Blob downloads). Mobile and tablet layouts were checked with emulated viewports in Chrome, not on real devices.
3. **The zod audit advisory** stays listed until a zod 4 migration (7.2).
4. **Browser storage is per origin and can be cleared by the user or the browser.** Quota-exceeded is not simulated. Project JSON export is the backup path.
5. **After a redeploy, an already open tab** can fail to load a chunk that no longer exists. It shows the recovery screen, and Reload workspace fixes it (tested).
6. **Large lazy chunks.** The first open of the workspace downloads about 2 MB compressed: Monaco, Monaco's JSON mode and its worker, and the ELK worker.
7. **Very dense diagrams.** With 40 or more references to one key, some corridor segments are shared, although every relationship is still drawn on its own path. Auto Layout takes about 1–2 s for these diagrams in the browser.
8. **Automated accessibility scans cannot prove accessibility.** axe-core found no WCAG 2.1 A/AA violations in the scanned views, and basic keyboard focus was checked.
