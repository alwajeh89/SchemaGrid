# SchemaGrid

SchemaGrid turns JSON into a relational database design. It infers tables, columns, keys and relationships from sample data, shows them as an editable entity-relationship diagram, and generates PostgreSQL or MySQL DDL. It runs entirely in the browser: there is no backend, account or external service.

## Features

- **JSON inference.** Objects, nested objects, arrays of objects, arrays of primitives, nulls, missing fields, mixed types, dates and large integers. Every inferred table, column and relationship records the JSON path and rule it came from, with a confidence level and warnings for ambiguous input.
- **Entity-relationship diagram.** React Flow canvas with ELK auto layout (balanced, horizontal or vertical), Reset View, zoom, table search and focus, and Crow's Foot notation. Every relationship is drawn on its own path between its two field rows; relationships are never merged or summarized. When a key is referenced by many tables, Make Room spreads the endpoints.
- **Editing.** A contextual inspector for table and column names, types, nullability, uniqueness, primary keys, defaults, indexes and relationships, with validation and undo/redo.
- **SQL generation.** PostgreSQL and MySQL DDL with dialect-specific types, quoted and length-bounded identifiers, constraints, indexes and foreign keys. Constraints that the target database would reject are left out, with a warning in the SQL file.
- **Explain, Analyze and Compare.** Explanations for each inference, a design analyzer with previewed safe fixes, and a comparison of saved versions (tables, columns, constraints, renames).
- **Projects.** Autosave and saved projects in the browser's IndexedDB, plus import and export of project files (JSON).
- **Exports.** `.sql` files, project JSON, and the full diagram as SVG or PNG. Diagram preparation and rendering run in a background worker, with progress, cancellation and a 60-second limit. Large PNGs offer an explicit lower-resolution option.
- **Interface.** Four themes (Graphite Pro, Midnight Blue, Light Studio, Developer Studio), a command palette (Ctrl+K), keyboard-accessible controls, and layouts for desktop, tablet and phone widths. Click the SchemaGrid logo to save the working session and return home, then choose Resume project to continue.

## Technology

React 18, TypeScript (strict), Vite 6, Tailwind CSS 4, React Flow (`@xyflow/react`), ELK.js (in a Web Worker), Monaco Editor (bundled locally, with its own workers), Zustand, Zod, IndexedDB via `idb`, Radix Dialog, cmdk, Motion and Lucide icons. Tests use Vitest, Testing Library, fast-check, PGlite and Playwright.

## Requirements

Node.js 20 or newer (verified with Node 24) and npm. A current Chromium-based browser, Firefox or Safari to use the app.

## Install and run

```bash
npm install
npm run dev
```

Vite prints the local address (by default http://localhost:5173).

## Build

```bash
npm run build      # type-checks, then writes the static site to dist/
npm run preview    # serves dist/ at http://127.0.0.1:4180 with the Netlify response headers
```

`dist/` is a complete static site: `index.html`, fingerprinted files in `dist/assets/`, `dist/_headers` (security and cache headers, copied from `public/_headers`) and `dist/THIRD-PARTY-NOTICES.txt` (the licenses of the bundled open-source packages, generated from `package-lock.json` by `scripts/third-party-notices.mjs`). No source maps are published.

## Deployment

For automatic deployments, push this repository to GitHub and import it into Netlify. Deploy the `main` branch, with `npm run build` as the build command and `dist` as the publish directory. These build settings are already in `netlify.toml`, and `.nvmrc` selects Node.js 24. Netlify builds the site when changes are pushed; dependencies, build output, local tool state and release ZIP files are excluded from Git.

SchemaGrid is a static site and needs no server, database or environment variables. Upload the contents of `dist/` to any static host. Step-by-step instructions for a manual Netlify deployment (in Arabic) are in [docs/NETLIFY_DEPLOYMENT_GUIDE.md](docs/NETLIFY_DEPLOYMENT_GUIDE.md); the verification behind them is in [docs/NETLIFY_READINESS_REPORT.md](docs/NETLIFY_READINESS_REPORT.md).

## Data and privacy

- Projects are stored in the browser's IndexedDB; theme and panel sizes are stored in `localStorage`. Existing browser storage and project files from the previous name remain supported. Nothing is sent over the network: the production tests block and record every request that leaves the site's own address, and none are made.
- Browser storage belongs to one address (origin). Projects saved at `http://localhost:5173` are not visible on a deployed site, and projects on one browser or device are not visible on another. To move a project, export it as project JSON and import it on the other side.
- Clearing site data in the browser deletes the stored projects. Export project files you want to keep.

## Tests

| Command | What it runs |
|---|---|
| `npm run typecheck` | TypeScript, no emit |
| `npm run lint` | ESLint, zero warnings allowed |
| `npm test` | Unit and integration tests (Vitest) |
| `npm run e2e` | Browser tests against the dev server (Playwright) |
| `npm run test:production` | Browser tests against the built `dist/` with the production headers; run `npm run build` first |
| `npm run test:smoke` | A fast subset of the unit tests |
| `npm run test:property` | Generated property, fuzz and metamorphic tests with fixed seeds, including live PostgreSQL through PGlite |
| `npm run test:stress` | The generated tests with three times as many cases |
| `npm run test:live` | The live PostgreSQL tier only |
| `npm run test:coverage` | V8 coverage of the logic modules |
| `npm run test:mutation` | Targeted mutation testing of the core engines |
| `npm run test:full` | Typecheck, lint, unit, generated tiers and browser tests |

Playwright uses its own Chromium by default. To use an installed browser instead, set `PW_CHANNEL=chrome` (or `msedge`). On machines with little free memory, set `PW_WORKERS=1`. Test artifacts are written to `test-results/` and `qa-results/`, which are not part of the source.

A generated test that fails prints its seed and path. Replay it with:

```bash
QA_ONLY="<property name>" QA_SEED=<seed> QA_PATH=<path> npm run test:property
```

The live MySQL tests and `runtime-tests/sql-databases.test.ts` need disposable database containers and are skipped without them. Start the containers, then set `SCHEMAGRID_POSTGRES_CONTAINER` and/or `SCHEMAGRID_MYSQL_CONTAINER` to their names; [docs/RELEASE_READINESS.md](docs/RELEASE_READINESS.md), section G, has a worked MySQL example.

## Project structure

```text
src/
  App.tsx, main.tsx     application shell and entry point
  components/           shared interface pieces (dialogs, command palette, editor wrapper)
  features/             analyzer, compare, erd-editor, explain, json-editor, project-manager,
                        schema-inference, schema-inspector, sql-generator
  lib/                  themes, downloads, Monaco setup
  models/               the canonical schema model
  stores/               workspace and preference state (Zustand)
  examples/             built-in example data
  tests/                unit and integration tests; tests/qa holds the generated tiers
e2e/                    browser tests; e2e/production tests the built site
benchmarks/             browser performance benchmark
runtime-tests/          live database test (needs containers)
scripts/                test runners and the production preview server
public/_headers         response headers for Netlify, copied into dist/
docs/                   deployment guide, readiness report, QA and design records
```

The transformation code (inference, SQL generation, analysis, comparison, layout and routing) is plain TypeScript without React, and every schema edit produces a new immutable schema value.

## How JSON becomes tables

Scalar fields become typed columns. Every object in an array is sampled, so a missing field becomes nullable and a field with mixed primitive types falls back to JSON with a warning. A stable `id` or `<entity>_id` becomes the primary key only when it is present and unique in every record; otherwise a synthetic key is added. Nested objects become one-to-one child tables, arrays of objects become one-to-many tables, and arrays of primitives become tables with `value`, `item_index` and a parent key. Arrays that mix objects and primitives are kept as JSON.

The result is one reasonable normalization, not the only correct one. Samples cannot prove business uniqueness, entity identity or many-to-many intent; warnings and alternatives point out these cases. Relationships from nesting are structurally certain. Relationships suggested by `<name>_id` naming are marked as low confidence and should be reviewed.

## Known limitations

- JSON input is limited to about 5 MB and project files to 10 MB. Nesting deeper than 32 levels is kept as JSON with a warning.
- PNG export is limited to 8,192 pixels per side and 16 megapixels; larger diagrams are offered a lower-resolution PNG. SVG export has no such limit.
- With 40 or more relationships to one key, some routes share corridor segments, although each relationship keeps its own path and symbols. Auto Layout takes longer (a few seconds) for diagrams with a key referenced 24 or more times.
- Undo keeps the 40 most recent changes; a project keeps up to 100 saved versions.
- Projects live in the browser's storage for one site address. They are subject to the browser's storage quota, are not synchronized, and are deleted with the site data. Project JSON files are the backup and transfer format.
- User-entered default expressions cannot be fully validated without the target database. Review generated DDL for the intended engine and version.
- The code editor (Monaco) is about 3 MB (0.8 MB compressed). It loads when the workspace opens, not on the welcome page.
- Automated browser tests run in Chrome and Edge. Firefox and Safari were not available for testing.

## License

MIT. See [LICENSE](LICENSE).
