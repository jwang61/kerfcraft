---
name: kerfcraft-design
description: >-
  Drafts and iterates on woodworking project designs as importable `.kerfcraft.json`
  files with optimized cut lists, 3D assemblies, joinery math, shop safety guidance,
  and off-the-shelf hardware recommendations. Use whenever the user asks to design,
  draft, resize, or modify a woodworking project (frames, boxes, baskets, cabinets,
  stools, shelves) in KerfCraft.
---

# KerfCraft Woodworking Design Workflow

Follow this workflow whenever drafting or iterating on a woodworking design in this workspace.

## 1. Analyze Constraints & Optimize Stock Yield
- Extract fixed dimensions (e.g., existing mirror/appliance size, required footprint) and flexible ranges (e.g., "height 13–16.5 in").
- Select realistic stock matching `js/store.js` presets (`1/2"` or `3/4"` Baltic birch `4×4`/`4×8`, `1/8"` hardboard, `1×3`/`1×4`/`2×4` × `8'` lumber, or `4/4` hardwoods).
  - **User's lumber stock convention:** Hardwood/solid lumber boards typically come in **`8'`–`10'` lengths rounded to the nearest foot (`8'`, `9'`, or `10'`, i.e., `96"`, `108"`, or `120"`)**. Optimize linear yield against `8'`/`9'`/`10'` purchased boards (while still respecting any per-piece milling length cap the user specifies, noting where to rough-crosscut before milling).
- **Optimize flexible dimensions for stock yield** before locking numbers:
  - Account for default KerfCraft allowances: **`1/8"` saw kerf**, **`1/4"` sheet perimeter trim** (`1/2"` total per sheet axis), and **`1/2"` lumber end trim** (`1"` total per board).
  - Example: On a `4×4` (`48" × 48"`) sheet, usable area is `47.5" × 47.5"`. Pick a height inside the user's range that keeps all parts on 1 sheet/fewer boards and explain *why* that dimension was chosen.

## 2. Work Out Joinery, Clearances & Shop Safety
- Show explicit joinery math whenever grooves, rabbets, miters, or inset panels are involved:
  - **Glass/mirror slots (dado or rabbet):** Add `1/16"` expansion clearance per edge (`1/8"` total). Typical depth is `3/8"` (leaves `5/16"` overlap) and width/thickness clearance of `1/32"`–`1/16"`.
  - **45° miters:** Always provide both **long-point to long-point** (the cut length entered in KerfCraft) and **short-point to short-point** (inside sightline).
  - **Boxes/baskets:** Prefer inset bottoms (wrapped by all 4 walls) so lifting loads act in shear on glue/fasteners and bottom plies stay hidden.
- Proactively flag **safety and buildability tradeoffs** when relevant (e.g., using a handheld router + bearing-guided slot/rabbet bit with a long narrow board clamped flat instead of a tippy on-edge or stopped table-saw dado; rabbet + retainer clips vs. closed dado for replaceable mirrors).

## 3. Generate & Validate the `.kerfcraft.json` File
- Consult [references/schema.md](./references/schema.md) for the exact JSON schema, mm conversions (`25.4 mm/in`), and 3D orientation table.
- **File naming:** Save to `<kebab-case-name>.kerfcraft.json` in the workspace root. When the user asks for a *new design* or major variant (e.g., rabbet + miter vs. dado + butt), save a new file rather than overwriting an earlier draft unless asked to edit in place.
- **3D Assembly (`assembly3d`):**
  - Place every part instance (`<partId>__1`, `<partId>__2`, ...) in millimeters so the 3D viewer shows an accurate assembled preview with zero unintended gaps or collisions.
  - Note: KerfCraft renders axis-aligned boxes; for 45° mitered frames, place stiles and rails at their full long-point lengths so the outer footprint and 1D cutlist are exact, and mention the corner box overlap in notes.
  - For existing non-wood objects (e.g., mirror glass), add a `cost: 0` reference stock/part labeled `"Reference — Do Not Cut"` so it appears seated inside the 3D assembly.
- **Validation (required before replying):**
  1. Verify bounding boxes and interior clearances arithmetically.
  2. Validate JSON syntax:
     ```bash
     python3 -m json.tool <file>.kerfcraft.json > /dev/null
     ```
  3. **Verify tight 2D sheet layouts against `js/optimizer-2d.js`:** KerfCraft's `BSSF`/`BAF`/`BLSF` guillotine heuristics can rotate `grainLocked: false` panels sideways on an empty sheet and spill onto a second sheet even when a 1-sheet strip layout exists. Lock `grainLocked: true` on the strip-defining panels (leaving only intentionally rotated parts unlocked) and verify it packs into the expected sheet count.

## 4. Hardware & Fastener Guidance (When Applicable)
- If the user asks for hardware or the design needs reinforcement/retention/mounting, search for concrete, widely available off-the-shelf parts (e.g., Home Depot Everbilt / Lowe's Hillman flat corner braces, mirror retainer/offset clips, D-rings, French cleats).
- Always check **screw length against stock thickness** (e.g., `5/8"` screws for `3/4"` stock so tips never dimple or poke through the show face) and warn against corrosive adhesives (e.g., acetic-cure silicone on mirror silvering).

## 5. Present the Design Concisely
Include in your response:
1. Clickable link to the generated `.kerfcraft.json` file.
2. **Dimensions & stock yield** (outer, interior/sightline, boards/sheets required, and why any flexible dimension was chosen).
3. **Cut list table** (part, qty, dimensions, joinery/cutout notes).
4. **ASCII cross-section** when helpful for dado/rabbet depth stacks.
5. **Short build order & hardware/fastener list**.

> **Next phase (Assembly & Verification):** Once the `.kerfcraft.json` cutlist is finalized and the user is ready for 1:1 Blender renders with hardware, programmatic cutlist/clearance verification, a store-ready shopping list, or detailed step-by-step assembly instructions, use the companion **`kerfcraft-assembly`** skill.
