# KerfCraft `.kerfcraft.json` Schema Reference

All dimensions and 3D coordinates in `.kerfcraft.json` are stored in **millimeters** (`1 inch = 25.4 mm`).

## Top-Level Structure

```json
{
  "format": "kerfcraft-project",
  "version": 1,
  "exportedAt": "2026-12-27T00:00:00.000Z",
  "project": {
    "id": "proj_<shortid>",
    "name": "Descriptive Project Name",
    "notes": "Summary of overall dims, joinery, hardware, and build notes.",
    "createdAt": "2026-12-27T00:00:00.000Z",
    "updatedAt": "2026-12-27T00:00:00.000Z",
    "settings": {
      "unit": "in-frac",
      "fractionPrecision": 16,
      "kerf": 3.175,
      "sheetTrim": 6.35,
      "lumberEndTrim": 12.7,
      "edgeBandingOveragePct": 10,
      "edgeBandingCostPerFoot": 0.35
    },
    "stocks": [],
    "parts": [],
    "assembly3d": {},
    "rulers3d": [],
    "completedCuts": {}
  }
}
```

## Stock Object (`project.stocks[]`)

| Field | Type | Notes |
|---|---|---|
| `id` | string | Unique ID, e.g. `stk_ply12_4x4` |
| `type` | `"sheet"` \| `"lumber"` | `"sheet"` uses 2D bin-packing (supports ripping narrower widths from a wide board and respects each part's `width` in 3D); `"lumber"` uses 1D linear optimizer and forces every part's 3D width to `stock.width`. If a lumber project rips narrower parts (e.g. `3-5/8"` ledges or `1-1/2"` lips) from an `8"` board, use `"sheet"` with `sheetTrim: 0` so 3D widths and 2D rip+crosscut nesting are exact. |
| `name` | string | Display name (for reference-only objects, include `"Reference — Do Not Cut"`) |
| `length` | number | mm (e.g., `96"` = `2438.4`, `48"` = `1219.2`) |
| `width` | number | mm (e.g., `48"` = `1219.2`, `2.5"` = `63.5`) |
| `thickness` | number | mm (`1/8"` = `3.175`, `3/16"` = `4.7625`, `1/4"` = `6.35`, `1/2"` = `12.7`, `3/4"` = `19.05`) |
| `cost` | number | USD per sheet/board (`0` for existing/reference items) |

## Part Object (`project.parts[]`)

| Field | Type | Notes |
|---|---|---|
| `id` | string | Unique ID, e.g. `pt_side` |
| `name` | string | Part label |
| `stockId` | string | Must match a `stocks[].id` |
| `length` | number | mm (along grain / primary cut length) |
| `width` | number | mm (for `lumber`, matches stock width) |
| `qty` | number | Positive integer |
| `grainLocked` | boolean | `true` locks grain orientation in 2D optimizer |
| `edgeBanding` | object | `{ "top": false, "bottom": false, "left": false, "right": false }` |
| `notes` | string | Joinery, dado/rabbet, cutout, or assembly notes |
| `colorIndex` | number | `0`–`7` (index into `PART_PALETTE` in `js/store.js`; `6` is light cyan, good for glass) |

## 3D Assembly (`project.assembly3d`)

Keys are `<part.id>__<copyIndex>` (1-indexed, e.g. `pt_side__1`, `pt_side__2`).
Values are `{ "x": <mm>, "y": <mm>, "z": <mm>, "orient": "<ORIENT_ID>" }` representing the **minimum corner** of the axis-aligned box.

Coordinate convention (from `js/assembly-math.js`):
- **X** = Width (left `0` → right `+X`)
- **Y** = Height (floor `0` → up `+Y`)
- **Z** = Depth (back `0` → front `+Z`)

### Valid Orientations (`orient`)

| `orient` | `dx` (X) | `dy` (Y) | `dz` (Z) | Typical Use |
|---|---|---|---|---|
| `L_X_W_Z` | `L` | `T` | `W` | Flat panel (top, bottom, shelf) |
| `L_Y_W_Z` | `T` | `L` | `W` | Vertical side panel (tall bookcase side) |
| `L_X_W_Y` | `L` | `W` | `T` | Front / back horizontal panel or rail |
| `L_Y_W_X` | `W` | `L` | `T` | Vertical front / back stile or mirror glass |
| `L_Z_W_Y` | `T` | `W` | `L` | Side apron, runner, or basket left/right side |
| `L_Z_W_X` | `W` | `T` | `L` | Deep flat stretcher |

## Common Fractions in Millimeters

| Inches | Decimal | mm |
|---|---:|---:|
| `1/16"` | `0.0625` | `1.5875` |
| `1/8"` | `0.125` | `3.175` |
| `3/16"` | `0.1875` | `4.7625` |
| `1/4"` | `0.25` | `6.35` |
| `5/16"` | `0.3125` | `7.9375` |
| `3/8"` | `0.375` | `9.525` |
| `7/16"` | `0.4375` | `11.1125` |
| `1/2"` | `0.5` | `12.7` |
| `3/4"` | `0.75` | `19.05` |
| `1"` | `1.0` | `25.4` |

## Build & Trip Plan (`project.buildPlan`, optional)

Powers KerfCraft's **Build Plan** tab for scheduling tasks across **Home** and the **Public Workshop**, gating steps on tool ownership/certification (e.g., `router`), splitting workshop overnight glue-ups, and generating per-visit packing/transport manifests.

```json
"buildPlan": {
  "version": 1,
  "stockOrigin": { "stk_id": "home | workshop" },
  "hardware": [
    {
      "id": "hw_braces",
      "name": "Everbilt 2\" inside corner L-braces",
      "qty": "4× (1 pack of 4)",
      "category": "hardware",
      "note": "Swap included screws for #8 × 3/4\" so tips clear show faces.",
      "checked": false
    }
  ],
  "packedItems": {},
  "steps": [
    {
      "id": "step_ts_cuts",
      "title": "Table Saw Cuts — Main Board",
      "phase": "cutting",
      "locationPref": "workshop",
      "requiredTools": ["table_saw"],
      "dependsOn": [],
      "partIds": ["pt_top", "pt_leg"],
      "carryItems": ["Tape measure", "Push sticks"],
      "overnightCure": false,
      "createsAssembly": "",
      "notes": "Use table saw (not tracksaw) for rip and crosscut passes.",
      "done": false
    }
  ]
}
```

- **Valid `phase` values:** `"prep" | "milling" | "cutting" | "joinery" | "sanding" | "glueup" | "assembly" | "finish" | "install"`
- **Valid `locationPref` values:** `"auto" | "home" | "workshop"`
- **Valid `requiredTools` IDs:** `"glue_clamps" | "fasteners" | "drill" | "pull_saw" | "orbital_sander" | "hand_finish" | "router" | "table_saw" | "jointer_planer" | "miter_saw" | "drill_press" | "bandsaw"`
- **`router` gating:** Satisfied at Home when `toolProfile.home.trim_router === true`, or at Workshop when `toolProfile.workshop.router === true`.
- **`overnightCure`:** When `true` on a Workshop step and overnight gluing is enabled, dependent steps are pushed to the next session and `createsAssembly` is placed in `leaveOvernight` instead of `bringHomeAfter`.
