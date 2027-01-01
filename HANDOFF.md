# KerfCraft — Machine Migration & Project Handoff

**Date:** 2026-12-31  
**Repository:** `git@github.com:jwang61/kerfcraft.git` (`main`)

---

## 1. Project Overview

KerfCraft is a zero-build, offline-first woodworking cutlist optimizer, 3D assembly viewer, and Home-vs.-Workshop build & trip planner PWA (plain ES modules + HTML/CSS + Service Worker).

### Recent Work Summary
- **Home vs. Workshop Build & Trip Planner** (`js/build-planner.js`, `js/planner-view.js`):
  - Combined multi-project checklist grouped by project, custom "bring" items, and shopping list aggregation.
  - Removed `bits`, `consumables`, and `tools` categories from shopping lists (`normalizeHardwareItem` drops legacy entries).
  - Fixed `Ready at Home` (`computeCombinedBuildPlan`) to exclude home steps gated behind unfinished workshop prerequisites while surfacing chained home-only steps once prerequisites are complete.
  - Added verified `buildPlan` steps and hardware lists to `couch-side-table`, `sapele-shelf`, and `mirror-frame-box-dado`.
- **Workspace Skills & Repo Hygiene**:
  - Committed all 4 custom KerfCraft agent skills under `.agents/skills/`.
  - Added `.gitignore` to keep generated PDFs (`*.pdf`) and 3D model binaries (`exports/`) out of Git.

---

## 2. New Machine Setup

1. **Clone the repository**
   ```bash
   git clone git@github.com:jwang61/kerfcraft.git
   cd kerfcraft
   ```
2. **Verify locally (requires only `python3`)**
   ```bash
   python3 serve.py
   ```
   - App: `http://localhost:8080`
   - Automated test suite: `http://localhost:8080/test.html`
3. **Copy gitignored binary artifacts from the old Mac (optional, ~11.4 MB)**
   Transfer via AirDrop, `rsync`, USB, or Google Drive into the repo root:
   - `couch_side_table_build_guide.pdf` (4.9 MB)
   - `sapele-shelf-build-guide.pdf` (3.2 MB)
   - `mirror-frame-assembly-guide.pdf` (2.3 MB)
   - `exports/couch_side_table.blend` & `exports/couch_side_table.glb`
   - `exports/sofa_console_table.blend` & `exports/sofa_console_table.glb`
4. **Optional — 3D Modeling & Assembly Verification Workflow**
   - Install **Blender** and connect the **Blender Lab MCP plugin** (`blender_blender`) if continuing `kerfcraft-assembly` 3D modeling/verification on the new machine.
5. **Browser `localStorage` (`kerfcraft_state_v1`)**
   - Intentionally not migrated from the previous machine. On first load, use the app's **Sync Repo Projects** flow (powered by `projects/index.json`) to pull all tracked `.kerfcraft.json` designs into the browser.

---

## 3. Repository Structure & Maintenance Rules

| Path | Purpose |
| --- | --- |
| `index.html`, `css/styles.css`, `manifest.webmanifest` | PWA shell and styles |
| `js/app.js`, `js/store.js`, `js/units.js` | App entry point, `localStorage` persistence, presets, import/export, units (internal mm) |
| `js/optimizer-2d.js`, `js/optimizer-1d.js`, `js/diagrams.js` | Sheet-goods & dimensional lumber cut optimizers and SVG diagrams |
| `js/assembly-math.js`, `js/viewer-3d.js` | 3D assembly math and interactive viewport |
| `js/build-planner.js`, `js/planner-view.js` | Home vs. Workshop scheduling, packing, and shopping planner |
| `sw.js` | Service Worker offline cache (currently `kerfcraft-v23`) |
| `test.html` | Browser-run automated unit tests |
| `serve.py` | Zero-dependency local HTTP dev server (LAN-accessible for Android testing) |
| `projects/index.json` | Manifest read by the PWA for one-click repo project sync |
| `tools/update_projects_index.py` | Regenerates `projects/index.json` from root `*.kerfcraft.json` files |
| `.agents/skills/` | Workspace skills for design, load analysis, Blender assembly, and adversarial review |

### Key Conventions
- **After adding or editing any `*.kerfcraft.json` file:** run `python3 tools/update_projects_index.py` so `projects/index.json` stays in sync.
- **After editing frontend assets (`index.html`, `css/*`, `js/*`):** bump `CACHE_NAME` in `sw.js` so installed PWAs pick up the update.
- **Before pushing JS changes:** run `http://localhost:8080/test.html` and confirm all tests pass.

---

## 4. Workspace Agent Skills (`.agents/skills/`)

- **`kerfcraft-design`**: Draft/iterate `.kerfcraft.json` designs, cutlists, 3D assemblies, joinery math, and hardware (schema reference in `references/schema.md`).
- **`kerfcraft-load-analysis`**: Quantitative structural checks — shelf/beam sag, wall-anchor/stud cantilever leverage, fastener withdrawal/shear, and tipping stability (`references/wood-and-hardware-tables.md`).
- **`kerfcraft-assembly`**: Builds 1:1 Blender 3D models via `blender_blender` MCP, verifies dimensions/fastener clearances against `.kerfcraft.json`, and produces shopping lists + build guides (`references/blender-verification-checklist.md`).
- **`kerfcraft-adversarial-review`**: Spawns a clean-context audit subagent to catch math, clearance, load-path, wood-movement, and cross-artifact mismatches before cutting wood (`references/audit-rubric.md`).

---

## 5. Active Woodworking Projects

| File | Build Plan | Steps / Hardware | Off-Repo Artifacts |
| --- | --- | --- | --- |
| `couch-side-table.kerfcraft.json` | Verified | 10 steps / 5 hw | `couch_side_table_build_guide.pdf`, `exports/couch_side_table.{blend,glb}` |
| `mirror-frame-box-dado.kerfcraft.json` | Verified | 7 steps / 7 hw | `mirror-frame-assembly-guide.pdf` |
| `sapele-shelf.kerfcraft.json` | Verified | 7 steps / 4 hw | `sapele-shelf-build-guide.pdf` |
| `sofa-console-table-ledge.kerfcraft.json` | None yet | — | `exports/sofa_console_table.{blend,glb}` |
| `scrap-block-lamp.kerfcraft.json` | None yet | — | — |
| `roomba-j6-plywood-stool.kerfcraft.json` | None yet | — | — |
| `minimal-queen-headboard-4slat-stiles.kerfcraft.json` | None yet | — | — |
| `plywood-basket-remnant-grain-aligned.kerfcraft.json` | None yet | — | — |
| `dog-step-stool.kerfcraft.json` | None yet | — | — |
