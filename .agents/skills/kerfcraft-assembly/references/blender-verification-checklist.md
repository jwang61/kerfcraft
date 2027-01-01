# Blender Assembly & Hardware Verification Reference

## 1. Blender Scene & Lighting Defaults (Avoid EEVEE Overexposure)
- **Units:** `1 inch = 0.0254 m` (`scene.unit_settings.system = 'IMPERIAL'`, `length_unit = 'INCHES'`).
- **Engine:** `BLENDER_EEVEE_NEXT` (fallback `BLENDER_EEVEE`), `view_transform = 'AgX'` if available.
- **Balanced studio lighting** (prevents blown-out white highlights on wood/metal):
  - `SUN` key front: `energy = 1.6–2.0`, `angle = 3°`
  - `SUN` key back: `energy = 1.4–1.8`, `angle = 3°`
  - Soft `AREA` fills (`size = 40–48"`): **`energy = 25–40 W`** (never 300+ W at close range!)
  - World background: light neutral gray `(0.84, 0.86, 0.88)`, `Strength = 0.35`.
- **Material contrast:**
  - Dark/medium hardwood `(0.28, 0.13, 0.055)` vs slightly lighter rails `(0.35, 0.17, 0.075)` so butt/miter joints read clearly.
  - Steel brackets `(0.42, 0.46, 0.52)`, `metallic = 0.85`, `roughness = 0.30`.
  - Brass/primary screws `(0.75, 0.52, 0.12)` vs back-bracket steel screws `(0.22, 0.25, 0.30)`.
  - Add a subtle `Bevel` modifier (`width = 0.015"`, `segments = 2`, `limit_method = 'ANGLE'`) to wood & brackets.
- **Framing:**
  - Portrait (`1100 × 1400`) for tall full-frame front/back views (camera distance ≈ `1.5×` max object height at `38mm` lens).
  - Landscape (`1400 × 1100`) at `55mm` lens for the exploded corner detail.

## 2. Programmatic Verification Keys (`result` dict)
Every verification script should compute and return:
- `outer_frame_in`: `{ W, D, H }` vs JSON outer target.
- `part_cutlist_check`: each part's Blender `bound_box` `(dx, dy, dz)` vs `.kerfcraft.json` `length/width/thickness` (`delta <= 0.005"`).
- `sightline_in` / `interior_in`: clear opening between walls.
- `overlap_per_edge_in` & `expansion_gap_per_edge_in` (for panels/mirrors).
- `min_screw_clearance_in`: minimum solid-wood margin between every screw shank/tip and any dado, rabbet, glass edge, or show face.
- `all_clearances_pass`: boolean summary.

## 3. Hardwood Wood-Screw Drill Bit Quick Reference

| Screw Size | Shank Dia | Clearance Hole (Through-Board) | Pilot Hole (Hardwood) | Pilot Hole (Softwood) |
|---|---:|---|---|---|
| `#6` | `0.138"` | `9/64"` | `5/64"` – `3/32"` | `1/16"` |
| `#8` | `0.164"` | `11/64"` | `7/64"` | `5/64"` |
| `#10` | `0.190"` | `3/16"` | `1/8"` | `3/32"` |

> **Screws-as-clamps rule:** Always drill a full clearance hole in the outer/cap board so threads only bite into the receiving board; otherwise the screw bridges the joint and locks any gap open.
