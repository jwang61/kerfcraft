---
name: kerfcraft-assembly
description: >-
  Guides the second half of a woodworking project — assembling milled pieces —
  by building a 1:1 Blender 3D model with true joinery and hardware via the
  Blender MCP server, programmatically verifying all dimensions and fastener
  clearances against the `.kerfcraft.json` cutlist, generating a store-ready
  hardware shopping list, and producing step-by-step shop assembly instructions.
  Use whenever the user wants a Blender assembly diagram, hardware verification,
  shopping list, or step-by-step build/assembly instructions for a KerfCraft design.
---

# KerfCraft Assembly, Hardware & Blender Verification Workflow

Use this skill for the **assembly half** of a woodworking project — turning a `.kerfcraft.json` cutlist and milled pieces into a verified 3D Blender diagram, a hardware shopping list, and a step-by-step shop assembly guide.

## User Shop & Tool Profile (Default Planning Constraints)
Tailor assembly sequences, tool choices, and `.kerfcraft.json` `buildPlan` steps to the user's two-location workflow:
- **Home:** Wood glue, clamps, fasteners/screws, cordless drill/driver, pull saw, orbital sander, vacuum. No trim router (flag router operations as blocked).
- **Public Workshop:** Full stationary tools including **table saw** (preferred over tracksaw for most long cuts), jointer/planer, miter saw, drill press, bandsaw, clamps, drills, sanders. Not router certified (do not assume workshop router access).
- **Storage & Gluing:** No on-site workshop storage; bring worked pieces home after each visit. Overnight gluing/clamping on the workshop glue rack is allowed when the next step also runs at the workshop.
- **Fragile Reference Inserts:** Leave glass, mirrors, and finish-sensitive hardware at home during workshop trips.

## 1. Load & Audit the `.kerfcraft.json` Cutlist
- Read the target `.kerfcraft.json` file in the workspace (and confirm any user updates to milled board sizes, glass/panel thickness, or defects like cupping/cracks).
- Extract from `project.stocks`, `project.parts`, `project.assembly3d`, and `notes`:
  - Exact cut lengths, widths, and thicknesses (`mm / 25.4` → fractional inches).
  - Joinery specs (dado/rabbet width, depth, offset from back, stopped-cut endpoints, butt vs. 45° miter).
  - Reference-only inserts (e.g., mirror glass, backer boards) and required expansion clearances.

## 2. Build the 1:1 Assembly + Hardware Model in Blender
- Follow the `blender` skill rules: use `blender_blender` MCP tools, **never** call `read_factory_settings()`, and if Blender is not connected, stop immediately and instruct the user to open Blender with the official Blender Lab MCP add-on enabled.
- Consult [references/blender-verification-checklist.md](./references/blender-verification-checklist.md) for exact Blender scene setup, balanced lighting (avoiding overexposure), and fastener sizing.
- Model **true geometry at 1:1 real-world scale** (`1 in = 0.0254 m`):
  - Cut actual manifold dadoes, rabbets, and stopped grooves (not flat placeholder boxes) and add subtle `~0.015"` bevels so edges catch crisp highlights.
  - Model every piece of **hardware** to true dimensions: corner braces/brackets, countersunk screws (head + full shank length), retainer clips, D-rings/cleats, and cushioning/glazing tape.
  - Build a dedicated **`Corner_Exploded_Detail`** collection (offset beside the main model) with one cap/rail lifted `~1.5"` and back hardware pulled back `~0.8"` so internal joinery, overlaps, and screw clearances are visible.

## 3. Programmatically Verify Specs Against the JSON Cutlist
- Inside `execute_blender_code`, return a structured `result` dict that checks:
  1. **Cutlist parity:** Every modeled part's `bound_box` dimensions match its `.kerfcraft.json` part entry within `0.005"` (`< 1/64"`).
  2. **Assembly geometry:** Outer bounding box, interior sightline/opening, panel overlaps, and expansion clearances match the plan.
  3. **Hardware & fastener clearances:**
     - Every screw tip clears grooves, rabbets, glass, and show faces (target `≥ 1/4"` from glass/dadoes and `≥ 1/8"` short of show faces).
     - Brackets and hangers sit completely within solid wood rims.
  4. If any check fails, flag the discrepancy and fix the design or `.kerfcraft.json` before finishing.
- Render **3 studio views** to the artifact directory (`<project>_front_3q.png`, `<project>_back_hardware.png`, `<project>_corner_exploded.png`) and open every PNG with `read_file` to verify exposure, framing, and legibility before presenting.

## 4. Generate the Hardware & Consumables Shopping List (If Required)
Include a concise, store-ready checklist whenever the build requires hardware, tape, or fasteners:
- Concrete off-the-shelf items (e.g., Home Depot Everbilt / Lowe's Hillman model numbers where known) with **exact quantities** and pack counts.
- **Verified fastener sizes & lengths** matching the Blender clearance check (explicitly warn if included bracket screws are too long and need swapping).
- Cushioning/glazing tape (with perimeter footage calculation), wall-mounting hardware/anchors, and shop consumables/bits (router bit size, countersink + clearance/pilot drill bit sizes, glue, finish).

## 5. Write Step-by-Step Shop Assembly Instructions & Populate `project.buildPlan`
Write terse, action-first steps — **omit obvious filler words** (e.g. "inspect", "safely", "carefully", "check that", "make sure to", "thoroughly", "properly"). Lead with the concrete operation, bit/screw size, depth, or dimension:
1. **Board prep & orientation:** How to orient cupped/bowed faces for zero glass/panel pinching, plus dry-fit alignment.
2. **Joinery cuts:** Tool setup (prefer **table saw** over tracksaw for long cuts; mark **router** steps blocked with requiredTools `["router"]`), multi-pass depths, and stopped-cut start/end lines.
3. **Fastening & clamping:** **Never recommend brad nailers or brad nails** (use wood glue + clamps, fluted dowels, or pre-drilled wood screws). Give exact clearance-hole vs. pilot-hole bit sizes (so screws act as clamps without bridging), end-grain glue pre-sizing, holding 90° square, and corner brackets.
4. **Insert installation & removable caps:** Cushioning/tape placement, leaving a dry-fit/un-glued cap rail when serviceable access is needed.
5. **Finishing & mounting:** Finish order (before installing glass/hardware) and wall-hanging placement (e.g., D-rings on vertical stiles rather than picture wire on top rails).
6. **Populate `project.buildPlan` in `.kerfcraft.json` & refresh `projects/index.json`:** Encode the verified **post-cut assembly** steps — orientation, joinery cuts (table saw bevels/dadoes, router stopped cuts, drill press), sanding, fastener hole prep, glue-ups, joint reinforcement, finishing, and insert/hardware install — without duplicating cut-list breakdowns (which live in **Shop Mode**). Populate `project.buildPlan.hardware` with structured store-ready items (`{ id, name, qty, category, note, checked }`) using only categories `hardware`, `fasteners`, `tape`, or `mounting` — omit bits, drill prep, tools, glue, sandpaper, and finish from `buildPlan.hardware`. After saving `.kerfcraft.json`, run `python3 tools/update_projects_index.py` so KerfCraft's **🔄 Sync Repo** picks up the updated plan and shopping list. Include `stockOrigin` (`"home"` vs `"workshop"`), `requiredTools`, `dependsOn`, `partIds`, `overnightCure`, and `createsAssembly` (see `kerfcraft-design/references/schema.md`). Do not add router alternative/fallback notes.

## 6. Optional: Export Build Guide to PDF
- When the user asks for a printable PDF (or shop packet), convert the markdown build guide and its embedded images/2D diagrams to styled HTML (with `@page` letter margins and `break-inside: avoid` on tables and figures) and render to `<project>_build_guide.pdf` in the workspace via headless Chrome (`--headless=new --no-pdf-header-footer --print-to-pdf=...`) or `pandoc`/`weasyprint` if installed.
- Open the generated PDF with `read_file` to verify page breaks, tables, and diagrams.

## 7. Optional: Export Verified Model for In-Room Visualization
- **Optional — skip unless the user asks for an in-room preview.** High-fidelity in-room visualization sessions are directed from **`../homeautomation`** (see its `.agents/skills/room-visualize/SKILL.md`), not from `kerfcraft`.
- When requested after Step 3 verification passes, save **only** the verified assembly collection (excluding `Corner_Exploded_Detail`, studio lights, and cameras), normalized with origin at floor-center `(0, 0, min_z = 0)` and front facing **`-Y` in Blender** (`+Z` in glTF/Three.js), to:
  - `exports/<project>.blend` — full 1:1 geometry, joinery, bevels, hardware, and wood shaders for Cycles room renders and photo composites.
  - `exports/<project>.glb` — lightweight copy for JustinHome's `/#map` interactive **Current / Proposed** toggle.

Present the 3 renders (in a markdown carousel), the verification pass/fail table, the shopping list, and the assembly steps in a clean user-facing artifact (or concise reply if only one piece was requested).
