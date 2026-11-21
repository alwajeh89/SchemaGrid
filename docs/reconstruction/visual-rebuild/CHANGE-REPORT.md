# SchemaGrid 2.0 visual reconstruction

The working copy already contained an earlier SchemaGrid 2.0 design. This pass used that working copy as its baseline and captured it in Chrome before changing the presentation.

## Presentation inventory

| Surface | Implementation |
| --- | --- |
| Home and projects | Replaced the side-by-side hero with a centered composition over a split JSON and ERD preview. The preview shares theme tokens with the workspace and supports keyboard selection. The browser-local project library, import, saved actions, and examples sit directly below it. |
| Workspace | Rebuilt the project header, segmented view navigation, panel controls, and resizable layout. On desktop, the JSON source, diagram, and inspector occupy separate surfaces. At widths up to 1100 px, the side panels move into independently opened Radix drawers. SQL stays in its resizable bottom dock. |
| ERD | Replaced the card typography, metadata, key indicators, selected surface, toolbar, and canvas status controls. The 304 px outer width, 43 px header, and 32 px row pitch follow the geometry contract. The final row retains the 31 px interior height plus the outer bottom border. |
| Inspector and utilities | Replaced nested field cards with a divided field list. Settings, projects, command palette, search, analysis, and comparison share monochrome controls and framing. The top export menu closes on Escape or an outside click. |
| Motion | Staggered the hero, previews, and library with Motion. Drawer entry and exit use Radix presence and CSS. Each new generation waits for the measured ready state, then reveals card overlays and a brief canvas cue. At 50 or more tables the canvas cue takes over. Reduced motion skips the ERD sequence. Zoom, dragging, and view switches have their own interaction feedback. |
| Theme and assets | System remains the default for a new preference and observes device changes. Explicit themes and panel widths retain their saved identifiers and behavior. New preferences begin at 328 px for JSON and 304 px for the inspector. The interface uses the supplied SchemaGrid mark and the bundled, licensed Geist and Geist Mono fonts. |

The preview-specific fixed dark palette, obsolete search style alias, per-card project footer decoration, and legacy provenance color alias were removed.

## Dependencies

The dependency manifest and lockfile match the local backup. Tailwind CSS 4.3.3 supplies the styling foundation, Lucide React 0.468.0 supplies icons, and Motion 14.2.0 supplies the entrance sequence. The existing Radix Dialog 1.3.1 and cmdk 1.1.1 foundation provides focus handling and command search. The local button, input, and badge components cover the controls used in this pass. shadcn/ui supports both Radix and Base UI. The existing Radix foundation fits this application, and Motion handles the required sequence with its existing animation runtime. [Tailwind compatibility](https://tailwindcss.com/docs/compatibility) · [shadcn/ui primitive guidance](https://ui.shadcn.com/docs/changelog/2026-07-base-ui-default) · [Motion LazyMotion documentation](https://motion.dev/docs/react-lazy-motion) · [GSAP timeline documentation](https://gsap.com/docs/v3/GSAP/Timeline/)

## Protected source inventory

SHA-256 comparison against the pre-edit ZIP found 86 byte-identical entries and 15 changed presentation entries. The comparison included all archived source and public assets, the HTML entry point, and both package manifests. It verified byte identity for these protected modules:

- `src/models/schema.ts`, `src/stores/useAppStore.ts`, `src/examples/`, and `src/features/schema-inference/infer.ts`
- ERD placement, initial viewport, ELK, geometry, routing and handle allocation, edge notation, and export modules, including both SVG and raster rendering
- `src/features/project-manager/persistence.ts`, SQL generation, schema editing operations, analyzer and comparison engines, and schema search indexing
- `src/components/LocalMonacoEditor.tsx`, `src/components/SchemaEditor.tsx`, `src/lib/monacoRuntime.ts`, and `src/lib/editorTheme.ts`

The files combining ERD and inspector presentation with functional handlers changed their markup. The table entrance reads the existing generation and readiness state and animates opacity on pointer-transparent layers inside each card. Two additional browser checks cover keyboard selection on the homepage and the ERD entrance lifecycle. Three existing resize scenarios now assert the new defaults plus their original keyboard and pointer deltas.

## Browser review

- [Local source backup](source-baseline.zip)
- [Baseline home](baseline/home-1440x900.png) and [baseline workspace](baseline/workspace-1440x900.png)
- [First review home](review-1/home-1440x900.png) and [first review workspace](review-1/workspace-1440x900.png)
- [Production home](production/home-1920x1080.png), [saved projects](production/saved-projects-dark.png), and [light home](production/home-light.png)
- [Production workspace](production/workspace-1440x900.png), [light inspector](production/selected-table-light.png), and [SQL dock](production/sql-dark.png)
- [Phone canvas](production/workspace-390x844.png), [JSON drawer](production/json-drawer-390x844.png), and [inspector drawer](production/inspector-drawer-390x844.png)
- [Appearance settings](production/appearance-dark.png), [project dialog](production/projects-dark.png), [command palette](production/command-palette-dark.png), and [export menu](production/export-menu-dark.png)
- [Chrome geometry, toolbar, logo, and font measurements](production/measurements.json)

The first pass surfaced an inline search regression, a forced title wrap on phones, and clipped relationship counts in the phone toolbar. The second pass restored the composed search field, reflowed the title, moved the project controls up, and added compact labeled counts. The next review caught wrapped JSON at 1024 px, a visible command label that differed from its accessible label, and native table tooltips that could obscure relationship paths. Those were corrected before recapturing the production screenshots.

The production capture covers 1920×1080, 1440×900, 1366×768, 1024×768, 768×1024, and 390×844. Run `node docs/reconstruction/visual-rebuild/capture.mjs` after `npm run build` to recapture these states with installed Chrome and the localhost-only preview.

## Verification and limits

| Check | Result |
| --- | --- |
| TypeScript, ESLint, Vite production build | Passed |
| Vitest | 227 passed, 2 skipped |
| Property and embedded-database suite | 60 passed, 5 skipped |
| Chrome Playwright regression suite | 89 passed |
| Chrome production smoke suite | 12 passed |
| Production screenshot capture | 38 screenshots, zero captured browser errors |
| Axe across views and preferences | 25 development scans with zero findings. Production accessibility and search scans passed in all four themes. |

The checks cover project creation, editing, persistence and reload, JSON generation, graph selection and drag, pan and zoom, automatic layout and Reset View, both SQL dialects, PNG and SVG downloads, keyboard navigation, and reduced motion. The production scale run exercised 5, 10, 25, 50, and 100 tables, including 197 relationships in the 100-table case. Separate fixtures exercise 20 and 40 references to one key. The camera checks verified first-frame bounds and field attachments through 108 tables, plus viewport restoration after reload. [Scale results](production-scale-chrome.json) · [100-table viewport](viewport/100-tables-1440x900-both.png) · [Repeat generation and Reset View measurements](viewport/repeat-and-reset.json) · [Axe results](../../qa/accessibility.json)

The seven skipped database tests require live PostgreSQL or MySQL containers. Docker's Linux engine was unavailable. Vite emitted its chunk-size advisory for the lazy Monaco bundles, which also appeared in the baseline build. The production smoke suite loaded Monaco and the ELK worker and verified local storage and downloads under the existing deployment headers.

During initial discovery, a read-only `git status` command ran before the brief's Git restriction was read. Backup, comparison, build, and browser verification used local files and localhost.
