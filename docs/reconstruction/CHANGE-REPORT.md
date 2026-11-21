# SchemaGrid 2.0 reconstruction

## Presentation inventory

The single-page app opens to the homepage or the recovered local workspace. The workspace contains Design, Explain, Analyze and Compare views. JSON source, table and relationship inspection, SQL output, projects, export menus, search, appearance and the command palette retain their existing workflows.

| Surface | Reconstruction |
| --- | --- |
| Homepage | New responsive hero, interactive commerce ERD preview and project library. Saved rows share project actions with the workspace dialog. |
| Workspace | Project header and view bar, independently collapsible and resizable side panels, docked SQL and modal JSON and inspector drawers at widths of 1100 px and below. |
| ERD | New table surfaces, field typography, selection, controls and canvas grid. Table boxes measure 304 px wide and use the same 44 px header allowance and 32 px row pitch as the layout engine. |
| Dialogs and menus | Shared monochrome surfaces and focus states. The project library uses the existing Radix dialog foundation and the command palette retains cmdk. |
| Appearance | System mode resolves to Graphite Pro or Light Studio and observes device changes. Existing saved theme identifiers and panel preferences still load. |
| Assets and motion | Official brand asset cropped for the header and favicon. Local Geist Sans and Geist Mono 1.9.2 use the bundled SIL Open Font License. Motion animates presentation surfaces and respects reduced motion. |

The new stylesheets are `styles.css`, `workspace.css`, `home.css`, `canvas.css` and `panels.css`. The previous `studio.css`, `refine.css` and `premium.css` were retired. No package dependencies were added. React Flow 12.12.0, ELK 0.10.2, Monaco 0.57.0, Radix Dialog 1.3.1, Motion 14.2.0, Tailwind 4.3.3 and Lucide 0.468.0 are the installed versions.

## First visible ERD viewport

The baseline example first displayed at 95%, centered on the selected table. The new generation lifecycle opens a fresh React Flow viewport, waits for final layout and checks each committed node position and measurement. It uses the measured node bounds, existing route points and the dimensions of the React Flow pane to calculate a centered camera with 0.16 padding and a 100% cap. The pane stays concealed until the camera is applied. Table content then fades in for smaller diagrams. Diagrams of 50 or more tables appear together to limit animation work.

Pane resizing, selection and ordinary editing leave the manual camera in place. The saved-project path reads its stored viewport on mount. Reset View still uses its existing whole-diagram calculation. The camera retains the existing 12% manual zoom floor. A graph wider or taller than the canvas can accommodate at 12% will show a centered partial overview.

## Protected source inventory

Compared 28 protected source files against the source archive using SHA-256. All digests matched. The inventory covers schema models, examples, inference, ELK and node geometry, port allocation, relationship notation and routing, search algorithms, diagram export, persistence, SQL generation, schema editing operations, analysis and comparison algorithms, and Monaco loading/editor wrappers. The app store uses a transient generation counter for camera readiness. Saved project and diagram schemas retain their existing formats.

## Browser evidence

- [Baseline screenshots](before/) and [local source backup](before/source-before.zip)
- [First visual review](review/) and [production interface screenshots](after/interface/)
- [First-settled viewport screenshots and measurements](after/viewport/)

The browser matrix generates schemas through the JSON editor or the Generate Schema command. It samples animation frames to check the first visible camera, centering, table and path bounds, settled zoom and attachment to field handles. The interface review covers 1920×1080, 1440×900, 1366×768, 1024×768, 768×1024 and 390×844.

| Generated tables | Scenario | Initial zoom |
| --- | --- | --- |
| 1 | Both panels open | 100% |
| 2 | Both panels open, light theme | 100% |
| 5 | Phone, long identifier and 41 columns in one table | 26.1% |
| 10 | Wide chain with JSON open | 23.8% |
| 10 | Tall chain on tablet | 25.5% |
| 25 | Disconnected groups, light theme | 25.2% |
| 50 | Both panels open at 1920×1080 | 31.0% |
| 100 | Both panels open at 1440×900 | 17.6% |
| 108 | Both panels collapsed at 1366×768 | 13.3% |

Every scenario kept all table and route bounds inside the measured pane from the first visible frame and showed one visible camera transform. The additional run restored a manually zoomed and panned camera after reload and checked repeat generation and Reset View. [Repeat and reset measurements](after/viewport/repeat-and-reset.json)

## Verification and limitations

- TypeScript, ESLint and the local production build passed.
- Vitest reported 227 passed and 2 skipped. The property suite reported 60 passed and 5 skipped.
- Chrome reported 87 passed in the full Playwright suite, including the ten initial-viewport tests. The local production build passed all 12 Chrome smoke tests.
- The browser accessibility report contains 25 axe scans. [Accessibility results](../qa/accessibility.json)
- The seven skipped tests require live PostgreSQL or MySQL Docker containers. Docker was unavailable during verification. Embedded PostgreSQL and MySQL generation and parser checks ran in the applicable suites.
- Vite emitted its chunk-size advisory for the lazy Monaco bundles. The local production browser checks loaded both editors, the ELK worker, the logo and both Geist fonts.

A read-only `git status` ran during initial workspace discovery before the brief was read. The source backup and protected-file comparison used the local ZIP archive. The production build was run and served locally.
