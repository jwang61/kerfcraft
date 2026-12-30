/**
 * store.js — Local-first project persistence, stock presets, sample project,
 * optimization orchestration, BOM / edge-banding calculations, and JSON/CSV export.
 */

import { MM_PER_INCH, MM_PER_FOOT, computeBoardFeet } from './units.js';
import { optimizeSheetMaterial } from './optimizer-2d.js';
import { optimizeLumberMaterial } from './optimizer-1d.js';
import { createDefaultToolProfile, normalizeToolProfile, normalizeBuildPlan } from './build-planner.js';

const STORAGE_KEY = 'kerfcraft_state_v1';

export const PART_PALETTE = [
  { bg: '#E6B88A', border: '#9A5B25', text: '#3B2009' },
  { bg: '#B7D3C2', border: '#3E7B59', text: '#163524' },
  { bg: '#C6D4EB', border: '#3B649F', text: '#162944' },
  { bg: '#E7C2B8', border: '#A34A36', text: '#421A11' },
  { bg: '#D8CBE8', border: '#6A4E99', text: '#281B3E' },
  { bg: '#E9DF9F', border: '#9A821E', text: '#3B3107' },
  { bg: '#AEDAE0', border: '#2D7B86', text: '#10353A' },
  { bg: '#E5BDD2', border: '#9A4472', text: '#3F162C' },
];

export const HARDWOOD_SPECIES_PRESETS = [
  { species: 'Ash',        cost4: 23.40, cost8: 46.61 },
  { species: 'Cherry',     cost4: 17.66, cost8: 35.31 },
  { species: 'Poplar',     cost4: 13.06, cost8: 26.13 },
  { species: 'Sapele',     cost4: 24.85, cost8: 49.69 },
  { species: 'Soft Maple', cost4: 21.19, cost8: 42.38 },
  { species: 'White Oak',  cost4: 38.78, cost8: 77.56 },
];

export const STOCK_PRESETS = [
  // Shop Baltic Birch Plywood (4'×8' Full & 4'×4' Half Sheets)
  {
    category: 'plywood',
    label: '3/4" Baltic Birch Full (4×8) — $180',
    type: 'sheet',
    name: '3/4" Baltic Birch (4×8)',
    length: 96 * MM_PER_INCH,
    width: 48 * MM_PER_INCH,
    thickness: 0.75 * MM_PER_INCH,
    cost: 180,
  },
  {
    category: 'plywood',
    label: '3/4" Baltic Birch Half (4×4) — $90',
    type: 'sheet',
    name: '3/4" Baltic Birch (4×4)',
    length: 48 * MM_PER_INCH,
    width: 48 * MM_PER_INCH,
    thickness: 0.75 * MM_PER_INCH,
    cost: 90,
  },
  {
    category: 'plywood',
    label: '1/2" Baltic Birch Full (4×8) — $140',
    type: 'sheet',
    name: '1/2" Baltic Birch (4×8)',
    length: 96 * MM_PER_INCH,
    width: 48 * MM_PER_INCH,
    thickness: 0.5 * MM_PER_INCH,
    cost: 140,
  },
  {
    category: 'plywood',
    label: '1/2" Baltic Birch Half (4×4) — $70',
    type: 'sheet',
    name: '1/2" Baltic Birch (4×4)',
    length: 48 * MM_PER_INCH,
    width: 48 * MM_PER_INCH,
    thickness: 0.5 * MM_PER_INCH,
    cost: 70,
  },

  // Shop 4/4 Rough Hardwood Boards (6"–8" wide, 4' & 8' lengths; 8' presets auto-pair with 4' remainders)
  ...HARDWOOD_SPECIES_PRESETS.flatMap((h) => [
    {
      category: 'hardwood',
      boardFtLen: 8,
      species: h.species,
      label: `4/4 ${h.species} (8') — $${h.cost8.toFixed(2)}`,
      type: 'lumber',
      name: `4/4 ${h.species} (8' / 4')`,
      length: 96 * MM_PER_INCH,
      width: 7 * MM_PER_INCH, // 6"–8" rough width midpoint (editable)
      thickness: 1 * MM_PER_INCH,
      cost: h.cost8,
      altLengths: [{ length: 48 * MM_PER_INCH, cost: h.cost4 }],
    },
    {
      category: 'hardwood',
      boardFtLen: 4,
      species: h.species,
      label: `4/4 ${h.species} (4') — $${h.cost4.toFixed(2)}`,
      type: 'lumber',
      name: `4/4 ${h.species} (4')`,
      length: 48 * MM_PER_INCH,
      width: 7 * MM_PER_INCH, // 6"–8" rough width midpoint (editable)
      thickness: 1 * MM_PER_INCH,
      cost: h.cost4,
    },
  ]),

  // General Workshop Standards
  {
    category: 'standard',
    label: '4×8 Sheet (3/4" Plywood)',
    type: 'sheet',
    name: '3/4" Birch Plywood',
    length: 96 * MM_PER_INCH,
    width: 48 * MM_PER_INCH,
    thickness: 0.75 * MM_PER_INCH,
    cost: 78,
  },
  {
    category: 'standard',
    label: '4×8 Sheet (1/2" Plywood)',
    type: 'sheet',
    name: '1/2" Plywood',
    length: 96 * MM_PER_INCH,
    width: 48 * MM_PER_INCH,
    thickness: 0.5 * MM_PER_INCH,
    cost: 58,
  },
  {
    category: 'standard',
    label: '4×8 Sheet (1/4" Backer)',
    type: 'sheet',
    name: '1/4" Plywood Backer',
    length: 96 * MM_PER_INCH,
    width: 48 * MM_PER_INCH,
    thickness: 0.25 * MM_PER_INCH,
    cost: 34,
  },
  {
    category: 'standard',
    label: '5×5 Baltic Birch (18mm)',
    type: 'sheet',
    name: '18mm Baltic Birch (5×5)',
    length: 1525,
    width: 1525,
    thickness: 18,
    cost: 85,
  },
  {
    category: 'standard',
    label: '4×8 MDF (3/4")',
    type: 'sheet',
    name: '3/4" MDF',
    length: 96 * MM_PER_INCH,
    width: 48 * MM_PER_INCH,
    thickness: 0.75 * MM_PER_INCH,
    cost: 52,
  },
  {
    category: 'standard',
    label: '2×4 × 8\' SPF Lumber',
    type: 'lumber',
    name: '2×4 SPF',
    length: 96 * MM_PER_INCH,
    width: 3.5 * MM_PER_INCH,
    thickness: 1.5 * MM_PER_INCH,
    cost: 4.5,
  },
  {
    category: 'standard',
    label: '1×4 × 8\' Poplar / Pine',
    type: 'lumber',
    name: '1×4 Select Pine',
    length: 96 * MM_PER_INCH,
    width: 3.5 * MM_PER_INCH,
    thickness: 0.75 * MM_PER_INCH,
    cost: 11,
  },
  {
    category: 'standard',
    label: '1×6 × 8\' Board',
    type: 'lumber',
    name: '1×6 Select Pine',
    length: 96 * MM_PER_INCH,
    width: 5.5 * MM_PER_INCH,
    thickness: 0.75 * MM_PER_INCH,
    cost: 16,
  },
];

export function uid(prefix = 'id') {
  return `${prefix}_${Math.random().toString(36).slice(2, 8)}${Date.now().toString(36).slice(-4)}`;
}

export function createSampleProject() {
  const sPly34 = uid('stk');
  const sPly14 = uid('stk');
  const sFace = uid('stk');
  const sCleat = uid('stk');

  const ptSide = uid('pt');
  const ptTopBot = uid('pt');
  const ptShelf = uid('pt');
  const ptKick = uid('pt');
  const ptBack = uid('pt');
  const ptStile = uid('pt');
  const ptRail = uid('pt');
  const ptPlinth = uid('pt');
  const ptCleat = uid('pt');

  const I = MM_PER_INCH;
  // Pre-assembled 3D bookcase layout: 36" W (X) × 60" H (Y) × 12" D (Z)
  // Back sits at Z = 0..0.25", carcass at Z = 0..11.25", face frame at Z = 11.25..12"
  const assembly3d = {
    [`${ptSide}__1`]:   { x: 0,         y: 0,         z: 0,         orient: 'L_Y_W_Z' },
    [`${ptSide}__2`]:   { x: 35.25 * I, y: 0,         z: 0,         orient: 'L_Y_W_Z' },
    [`${ptTopBot}__1`]: { x: 0.75 * I,  y: 59.25 * I, z: 0,         orient: 'L_X_W_Z' },
    [`${ptTopBot}__2`]: { x: 0.75 * I,  y: 3.25 * I,  z: 0,         orient: 'L_X_W_Z' },
    [`${ptShelf}__1`]:  { x: 0.8125 * I, y: 15 * I,   z: 0.25 * I,  orient: 'L_X_W_Z' },
    [`${ptShelf}__2`]:  { x: 0.8125 * I, y: 26 * I,   z: 0.25 * I,  orient: 'L_X_W_Z' },
    [`${ptShelf}__3`]:  { x: 0.8125 * I, y: 37 * I,   z: 0.25 * I,  orient: 'L_X_W_Z' },
    [`${ptShelf}__4`]:  { x: 0.8125 * I, y: 48 * I,   z: 0.25 * I,  orient: 'L_X_W_Z' },
    [`${ptKick}__1`]:   { x: 0.75 * I,  y: 0,         z: 8.75 * I,  orient: 'L_X_W_Y' },
    [`${ptBack}__1`]:   { x: 0.5 * I,   y: 3.25 * I,  z: -0.25 * I, orient: 'L_Y_W_X' },
    [`${ptStile}__1`]:  { x: 0,         y: 0,         z: 11.25 * I, orient: 'L_Y_W_X' },
    [`${ptStile}__2`]:  { x: 34.5 * I,  y: 0,         z: 11.25 * I, orient: 'L_Y_W_X' },
    [`${ptRail}__1`]:   { x: 1.5 * I,   y: 58.5 * I,  z: 11.25 * I, orient: 'L_X_W_Y' },
    [`${ptRail}__2`]:   { x: 1.5 * I,   y: 26 * I,    z: 11.25 * I, orient: 'L_X_W_Y' },
    [`${ptRail}__3`]:   { x: 1.5 * I,   y: 3.25 * I,  z: 11.25 * I, orient: 'L_X_W_Y' },
    [`${ptPlinth}__1`]: { x: 0.75 * I,  y: 0,         z: 1.5 * I,   orient: 'L_X_W_Z' },
    [`${ptPlinth}__2`]: { x: 0.75 * I,  y: 0,         z: 5.25 * I,  orient: 'L_X_W_Z' },
    [`${ptCleat}__1`]:  { x: 2 * I,     y: 54 * I,    z: -1.75 * I, orient: 'L_X_W_Y' },
    [`${ptCleat}__2`]:  { x: 2 * I,     y: 46 * I,    z: -1.75 * I, orient: 'L_X_W_Y' },
  };

  return {
    id: uid('proj'),
    name: 'Shop Bookcase Cabinet',
    notes: '36" wide × 60" tall × 12" deep shop bookcase with face frame and French cleat mount.',
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    settings: {
      unit: 'in-frac',
      fractionPrecision: 16,
      kerf: 0.125 * MM_PER_INCH, // 1/8" table saw blade
      sheetTrim: 0.25 * MM_PER_INCH, // 1/4" edge cleanup
      lumberEndTrim: 0.5 * MM_PER_INCH, // 1/2" end square-up
      edgeBandingOveragePct: 10,
      edgeBandingCostPerFoot: 0.35,
    },
    stocks: [
      {
        id: sPly34,
        type: 'sheet',
        name: '3/4" Birch Plywood',
        length: 96 * MM_PER_INCH,
        width: 48 * MM_PER_INCH,
        thickness: 0.75 * MM_PER_INCH,
        cost: 78,
      },
      {
        id: sPly14,
        type: 'sheet',
        name: '1/4" Plywood Back',
        length: 96 * MM_PER_INCH,
        width: 48 * MM_PER_INCH,
        thickness: 0.25 * MM_PER_INCH,
        cost: 34,
      },
      {
        id: sFace,
        type: 'lumber',
        name: '1×2 Maple Face Frame',
        length: 96 * MM_PER_INCH,
        width: 1.5 * MM_PER_INCH,
        thickness: 0.75 * MM_PER_INCH,
        cost: 12.5,
      },
      {
        id: sCleat,
        type: 'lumber',
        name: '2×4 SPF Base & Cleats',
        length: 96 * MM_PER_INCH,
        width: 3.5 * MM_PER_INCH,
        thickness: 1.5 * MM_PER_INCH,
        cost: 4.5,
      },
    ],
    parts: [
      {
        id: ptSide,
        name: 'Side Panel',
        stockId: sPly34,
        length: 60 * MM_PER_INCH,
        width: 11.25 * MM_PER_INCH,
        qty: 2,
        grainLocked: true,
        edgeBanding: { top: true, bottom: false, left: false, right: false },
        notes: '11 1/4" carcass + 3/4" face frame = 12" depth',
        colorIndex: 0,
      },
      {
        id: ptTopBot,
        name: 'Top / Bottom Panel',
        stockId: sPly34,
        length: 34.5 * MM_PER_INCH,
        width: 11.25 * MM_PER_INCH,
        qty: 2,
        grainLocked: true,
        edgeBanding: { top: true, bottom: false, left: false, right: false },
        notes: 'Rabbet back edge 1/4"',
        colorIndex: 1,
      },
      {
        id: ptShelf,
        name: 'Adjustable Shelf',
        stockId: sPly34,
        length: 34.375 * MM_PER_INCH,
        width: 10.5 * MM_PER_INCH,
        qty: 4,
        grainLocked: true,
        edgeBanding: { top: true, bottom: false, left: false, right: false },
        notes: 'Recessed 3/4" behind face frame',
        colorIndex: 2,
      },
      {
        id: ptKick,
        name: 'Toe Kick',
        stockId: sPly34,
        length: 34.5 * MM_PER_INCH,
        width: 3.25 * MM_PER_INCH,
        qty: 1,
        grainLocked: false,
        edgeBanding: { top: false, bottom: false, left: false, right: false },
        notes: 'Recess 2.5" from front',
        colorIndex: 3,
      },
      {
        id: ptBack,
        name: 'Cabinet Back Panel',
        stockId: sPly14,
        length: 56.5 * MM_PER_INCH,
        width: 35 * MM_PER_INCH,
        qty: 1,
        grainLocked: true,
        edgeBanding: { top: false, bottom: false, left: false, right: false },
        notes: 'Fits into 1/4" rear rabbet',
        colorIndex: 4,
      },
      {
        id: ptStile,
        name: 'Face Frame Stile',
        stockId: sFace,
        length: 60 * MM_PER_INCH,
        width: 1.5 * MM_PER_INCH,
        qty: 2,
        grainLocked: true,
        edgeBanding: { top: false, bottom: false, left: false, right: false },
        notes: 'Pocket screw to rails',
        colorIndex: 5,
      },
      {
        id: ptRail,
        name: 'Face Frame Rail',
        stockId: sFace,
        length: 33 * MM_PER_INCH,
        width: 1.5 * MM_PER_INCH,
        qty: 3,
        grainLocked: true,
        edgeBanding: { top: false, bottom: false, left: false, right: false },
        notes: 'Top, middle, and bottom',
        colorIndex: 6,
      },
      {
        id: ptPlinth,
        name: 'Base Plinth Runner',
        stockId: sCleat,
        length: 34.5 * MM_PER_INCH,
        width: 3.5 * MM_PER_INCH,
        qty: 2,
        grainLocked: true,
        edgeBanding: { top: false, bottom: false, left: false, right: false },
        notes: 'Leveling base frame',
        colorIndex: 7,
      },
      {
        id: ptCleat,
        name: 'Wall French Cleat',
        stockId: sCleat,
        length: 32 * MM_PER_INCH,
        width: 3.5 * MM_PER_INCH,
        qty: 2,
        grainLocked: true,
        edgeBanding: { top: false, bottom: false, left: false, right: false },
        notes: 'Rip at 45° bevel',
        colorIndex: 0,
      },
    ],
    assembly3d,
    rulers3d: [],
    completedCuts: {}, // map of instanceId -> true
    buildPlan: {
      version: 1,
      stockOrigin: {
        [sPly34]: 'workshop',
        [sPly14]: 'workshop',
        [sFace]: 'workshop',
        [sCleat]: 'workshop',
      },
      hardware: [
        {
          id: 'hw_sb_pins',
          name: 'Shelf pins (5mm or 1/4")',
          qty: '16× (1 pack)',
          category: 'hardware',
          note: 'Match pin diameter to drilled shelf-pin holes.',
          checked: false,
        },
        {
          id: 'hw_sb_pocket',
          name: 'Fine-thread pocket screws (1 1/4")',
          qty: '1 box (50-ct)',
          category: 'fasteners',
          note: 'For maple face frame joints (coarse thread for plywood carcass if used).',
          checked: false,
        },
        {
          id: 'hw_sb_eb',
          name: 'Iron-on birch veneer edge banding (3/4" wide)',
          qty: '1 roll (25 ft)',
          category: 'tape',
          note: 'Covers front edges of sides, top/bottom, and adjustable shelves.',
          checked: false,
        },
        {
          id: 'hw_sb_cleat',
          name: 'Structural wall screws (for French cleat)',
          qty: '1 small pack (4–6×)',
          category: 'mounting',
          note: 'Drive into wall studs where available; size anchors for loaded bookcase weight.',
          checked: false,
        },
        {
          id: 'hw_sb_bits',
          name: 'Countersink + clearance & pilot drill bits',
          qty: '1 set',
          category: 'bits',
          note: 'Clearance hole in outer piece, pilot hole in receiving piece so screws act as clamps.',
          checked: false,
        },
        {
          id: 'hw_sb_glue',
          name: 'Wood glue (Titebond II or III)',
          qty: '1 bottle (8–16 oz)',
          category: 'consumables',
          note: 'Wipe squeeze-out immediately with a damp rag.',
          checked: false,
        },
        {
          id: 'hw_sb_sand',
          name: 'Sandpaper discs (120 / 180 / 220 grit)',
          qty: '1 multi-pack',
          category: 'consumables',
          note: 'For orbital sander connected to vacuum before glue-up.',
          checked: false,
        },
        {
          id: 'hw_sb_finish',
          name: 'Wood finish (wipe-on poly / hardwax oil) + rags',
          qty: '1 can + rags',
          category: 'consumables',
          note: 'Finish before mounting hardware or installing shelves.',
          checked: false,
        },
      ],
      packedItems: {},
      steps: [
        {
          id: 'sb_prep',
          title: 'Board Prep, Grain Orientation & Reference Marks',
          phase: 'prep',
          locationPref: 'home',
          requiredTools: [],
          dependsOn: [],
          partIds: [ptSide, ptTopBot, ptShelf, ptKick, ptBack, ptStile, ptRail, ptPlinth, ptCleat],
          carryItems: [],
          overnightCure: false,
          createsAssembly: '',
          notes: 'Assumes initial cuts from Shop Mode are complete. Pair matching grain, orient best faces outward, and label inside/rear edges before cutting joinery.',
          routerFallbackNote: '',
          done: false,
        },
        {
          id: 'sb_ts_joinery',
          title: 'Table Saw Joinery — Rear Rabbet & 45° French Cleat Bevel',
          phase: 'joinery',
          locationPref: 'workshop',
          requiredTools: ['table_saw'],
          dependsOn: ['sb_prep'],
          partIds: [ptSide, ptTopBot, ptCleat],
          carryItems: ['Digital angle gauge', 'Test scrap piece', 'Painter\'s tape'],
          overnightCure: false,
          createsAssembly: '',
          notes: 'Cut 1/4" rear rabbet on side/top/bottom panels and rip the 2×4 French cleat at a 45° bevel on the table saw.',
          routerFallbackNote: '',
          done: false,
        },
        {
          id: 'sb_edge_band',
          title: 'Apply & Trim Edge Banding',
          phase: 'prep',
          locationPref: 'home',
          requiredTools: ['hand_finish'],
          dependsOn: ['sb_ts_joinery'],
          partIds: [ptSide, ptTopBot, ptShelf],
          carryItems: [],
          overnightCure: false,
          createsAssembly: '',
          notes: 'Iron on and flush-trim edge banding on front edges of carcass panels and adjustable shelves.',
          routerFallbackNote: '',
          done: false,
        },
        {
          id: 'sb_sand',
          title: 'Pre-Finish Sanding (120 → 180 → 220 Grit)',
          phase: 'sanding',
          locationPref: 'home',
          requiredTools: ['orbital_sander'],
          dependsOn: ['sb_edge_band'],
          partIds: [ptSide, ptTopBot, ptShelf, ptKick, ptBack, ptStile, ptRail, ptPlinth, ptCleat],
          carryItems: [],
          overnightCure: false,
          createsAssembly: '',
          notes: 'Sand inside carcass faces, shelves, and face frame flat before assembly with orbital sander + vacuum.',
          routerFallbackNote: '',
          done: false,
        },
        {
          id: 'sb_predrill',
          title: 'Dry-Fit Carcass & Prep Fastener Holes (Clearance + Countersink)',
          phase: 'assembly',
          locationPref: 'home',
          requiredTools: ['drill', 'glue_clamps'],
          dependsOn: ['sb_sand'],
          partIds: [ptSide, ptTopBot, ptKick, ptPlinth, ptStile, ptRail],
          carryItems: [],
          overnightCure: false,
          createsAssembly: '',
          notes: 'Dry-fit square with clamps, check diagonals, and pre-drill clearance + pilot holes and countersinks (no brad nails).',
          routerFallbackNote: '',
          done: false,
        },
        {
          id: 'sb_glue_carcass',
          title: 'Glue & Clamp Carcass Box (Overnight Cure)',
          phase: 'glueup',
          locationPref: 'auto',
          requiredTools: ['glue_clamps'],
          dependsOn: ['sb_predrill'],
          partIds: [ptSide, ptTopBot, ptKick, ptPlinth],
          carryItems: [],
          overnightCure: true,
          createsAssembly: 'Bookcase Carcass',
          notes: 'Glue sides, top, bottom, and toe kick. Check diagonals immediately, wipe squeeze-out, and cure overnight.',
          routerFallbackNote: '',
          done: false,
        },
        {
          id: 'sb_face_frame',
          title: 'Fasten Face Frame & 1/4" Back Panel',
          phase: 'assembly',
          locationPref: 'home',
          requiredTools: ['drill', 'fasteners', 'glue_clamps'],
          dependsOn: ['sb_glue_carcass'],
          partIds: [ptStile, ptRail, ptBack],
          carryItems: [],
          overnightCure: false,
          createsAssembly: '',
          notes: 'Assemble face frame flush with front of carcass using glue + screws; fasten 1/4" back panel into rear rabbet.',
          routerFallbackNote: '',
          done: false,
        },
        {
          id: 'sb_finish',
          title: 'Apply Finish & Light Sand Between Coats',
          phase: 'finish',
          locationPref: 'home',
          requiredTools: ['hand_finish'],
          dependsOn: ['sb_face_frame'],
          partIds: [ptSide, ptTopBot, ptShelf, ptStile, ptRail],
          carryItems: [],
          overnightCure: false,
          createsAssembly: '',
          notes: 'Vacuum dust thoroughly and finish carcass, face frame, and removable shelves before mounting hardware.',
          routerFallbackNote: '',
          done: false,
        },
        {
          id: 'sb_install',
          title: 'Mount Wall French Cleat & Set Adjustable Shelves',
          phase: 'install',
          locationPref: 'home',
          requiredTools: ['drill', 'fasteners'],
          dependsOn: ['sb_finish'],
          partIds: [ptCleat, ptShelf],
          carryItems: [],
          overnightCure: false,
          createsAssembly: '',
          notes: 'Mount wall French cleat into studs, hang cabinet, and drop in adjustable shelves.',
          routerFallbackNote: '',
          done: false,
        },
      ],
    },
  };
}

export function createBlankProject(name = 'Untitled Project') {
  const defaultSheetId = uid('stk');
  const defaultLumberId = uid('stk');
  return {
    id: uid('proj'),
    name,
    notes: '',
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    settings: {
      unit: 'in-frac',
      fractionPrecision: 16,
      kerf: 0.125 * MM_PER_INCH,
      sheetTrim: 0,
      lumberEndTrim: 0,
      edgeBandingOveragePct: 10,
      edgeBandingCostPerFoot: 0.35,
    },
    stocks: [
      {
        id: defaultSheetId,
        type: 'sheet',
        name: '3/4" Plywood (4×8)',
        length: 96 * MM_PER_INCH,
        width: 48 * MM_PER_INCH,
        thickness: 0.75 * MM_PER_INCH,
        cost: 70,
      },
      {
        id: defaultLumberId,
        type: 'lumber',
        name: '2×4 SPF (8\')',
        length: 96 * MM_PER_INCH,
        width: 3.5 * MM_PER_INCH,
        thickness: 1.5 * MM_PER_INCH,
        cost: 4.5,
      },
    ],
    parts: [],
    assembly3d: {},
    rulers3d: [],
    completedCuts: {},
    buildPlan: null,
  };
}

export function loadState() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && Array.isArray(parsed.projects) && parsed.projects.length > 0) {
        return {
          version: 1,
          theme: parsed.theme || 'light',
          activeProjectId: parsed.activeProjectId || parsed.projects[0].id,
          toolProfile: normalizeToolProfile(parsed.toolProfile),
          tripBullets: Array.isArray(parsed.tripBullets) ? parsed.tripBullets : [],
          shoppingItems: Array.isArray(parsed.shoppingItems) ? parsed.shoppingItems : [],
          plannerActiveProjectIds: Array.isArray(parsed.plannerActiveProjectIds) ? parsed.plannerActiveProjectIds : null,
          projects: parsed.projects,
        };
      }
    }
  } catch (err) {
    console.warn('Failed to load state from localStorage:', err);
  }
  const sample = createSampleProject();
  return {
    version: 1,
    theme: 'light',
    activeProjectId: sample.id,
    toolProfile: createDefaultToolProfile(),
    tripBullets: [],
    shoppingItems: [],
    plannerActiveProjectIds: null,
    projects: [sample],
  };
}

export function saveState(state) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch (err) {
    console.warn('Failed to persist state:', err);
  }
}

/**
 * Request persistent browser storage so Android/Chrome won't evict saved projects.
 */
export async function requestPersistentStorage() {
  try {
    if (navigator.storage && typeof navigator.storage.persist === 'function') {
      return await navigator.storage.persist();
    }
  } catch {
    // Ignore on browsers that restrict storage.persist
  }
  return false;
}

function bytesToBase64Url(bytes) {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function base64UrlToBytes(str) {
  const b64 = str.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((str.length + 3) % 4);
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/**
 * Compress a JSON payload into a URL-safe hash token (prefix "z." for deflate-raw, "p." for plain UTF-8).
 */
export async function encodeShareToken(jsonString) {
  const rawBytes = new TextEncoder().encode(jsonString);
  if (typeof CompressionStream === 'function') {
    try {
      const cs = new CompressionStream('deflate-raw');
      const writer = cs.writable.getWriter();
      writer.write(rawBytes);
      writer.close();
      const compressed = new Uint8Array(await new Response(cs.readable).arrayBuffer());
      return `z.${bytesToBase64Url(compressed)}`;
    } catch {
      // Fallback to uncompressed token
    }
  }
  return `p.${bytesToBase64Url(rawBytes)}`;
}

/**
 * Decode a URL-safe share token back into its JSON string.
 */
export async function decodeShareToken(token) {
  const trimmed = String(token || '').trim();
  if (trimmed.startsWith('z.')) {
    if (typeof DecompressionStream !== 'function') {
      throw new Error('This browser cannot decompress shared links — use JSON file import instead.');
    }
    const bytes = base64UrlToBytes(trimmed.slice(2));
    const ds = new DecompressionStream('deflate-raw');
    const writer = ds.writable.getWriter();
    writer.write(bytes);
    writer.close();
    const decompressed = new Uint8Array(await new Response(ds.readable).arrayBuffer());
    return new TextDecoder().decode(decompressed);
  }
  if (trimmed.startsWith('p.')) {
    const bytes = base64UrlToBytes(trimmed.slice(2));
    return new TextDecoder().decode(bytes);
  }
  throw new Error('Invalid share link format.');
}

/**
 * Run both 2D sheet and 1D lumber optimizers across all stock groups in a project,
 * plus compute edge banding totals and BOM summary.
 */
export function computeProjectPlan(project) {
  const sheetResults = [];
  const lumberResults = [];
  const unplacedAll = [];

  const kerf = Number(project.settings?.kerf) || 0;
  const sheetTrim = Number(project.settings?.sheetTrim) || 0;
  const lumberEndTrim = Number(project.settings?.lumberEndTrim) || 0;

  let totalSheets = 0;
  let totalBoards = 0;
  let totalSheetArea = 0;
  let totalSheetUsedArea = 0;
  let totalLumberLength = 0;
  let totalLumberUsedLength = 0;
  let totalBoardFeet = 0;
  let totalMaterialCost = 0;
  let totalCutInstances = 0;

  // Edge banding length per stock thickness (mm)
  let edgeBandingNetMm = 0;
  const edgeBandingByMaterial = {};

  for (const stock of project.stocks) {
    const stockParts = project.parts.filter((p) => p.stockId === stock.id && p.qty > 0 && p.length > 0);
    if (stock.type === 'sheet') {
      const validParts = stockParts.filter((p) => p.width > 0);
      const res = optimizeSheetMaterial(validParts, stock, { kerf, trim: sheetTrim });
      sheetResults.push(res);
      totalSheets += res.sheets.length;
      totalSheetArea += res.totalSheetArea;
      totalSheetUsedArea += res.usedArea;
      totalMaterialCost += res.totalCost;
      totalCutInstances += res.totalParts;
      for (const u of res.unplaced) unplacedAll.push({ ...u, stockName: stock.name, stockType: 'sheet' });

      // Edge banding tally for sheet parts
      for (const p of validParts) {
        const eb = p.edgeBanding || {};
        let perPieceMm = 0;
        if (eb.top) perPieceMm += Number(p.length);
        if (eb.bottom) perPieceMm += Number(p.length);
        if (eb.left) perPieceMm += Number(p.width);
        if (eb.right) perPieceMm += Number(p.width);
        const totalForPart = perPieceMm * (Math.floor(Number(p.qty)) || 0);
        if (totalForPart > 0) {
          edgeBandingNetMm += totalForPart;
          edgeBandingByMaterial[stock.name] = (edgeBandingByMaterial[stock.name] || 0) + totalForPart;
        }
      }
    } else {
      const res = optimizeLumberMaterial(stockParts, stock, { kerf, endTrim: lumberEndTrim });
      lumberResults.push(res);
      totalBoards += res.boards.length;
      totalLumberLength += res.totalStockLength;
      totalLumberUsedLength += res.usedLength;
      totalMaterialCost += res.totalCost;
      totalCutInstances += res.totalParts;
      totalBoardFeet += computeBoardFeet(
        Number(stock.thickness) || 1.5 * MM_PER_INCH,
        Number(stock.width) || 3.5 * MM_PER_INCH,
        res.totalStockLength
      );
      for (const u of res.unplaced) unplacedAll.push({ ...u, stockName: stock.name, stockType: 'lumber' });
    }
  }

  const overagePct = Number(project.settings?.edgeBandingOveragePct ?? 10);
  const edgeBandingWithOverageMm = edgeBandingNetMm * (1 + overagePct / 100);
  const ebCostPerFt = Number(project.settings?.edgeBandingCostPerFoot ?? 0.35);
  const edgeBandingCost = (edgeBandingWithOverageMm / MM_PER_FOOT) * ebCostPerFt;
  const grandTotalCost = totalMaterialCost + edgeBandingCost;

  // Combined yield metric (area-weighted for sheets if present, otherwise linear)
  const sheetYieldPct = totalSheetArea > 0 ? (totalSheetUsedArea / totalSheetArea) * 100 : null;
  const lumberYieldPct = totalLumberLength > 0 ? (totalLumberUsedLength / totalLumberLength) * 100 : null;
  let overallYieldPct = 0;
  if (sheetYieldPct !== null && lumberYieldPct !== null) {
    overallYieldPct = (sheetYieldPct + lumberYieldPct) / 2;
  } else if (sheetYieldPct !== null) {
    overallYieldPct = sheetYieldPct;
  } else if (lumberYieldPct !== null) {
    overallYieldPct = lumberYieldPct;
  }

  // Count completed cuts
  const completedMap = project.completedCuts || {};
  let completedCount = 0;
  for (const sr of sheetResults) {
    for (const sh of sr.sheets) {
      for (const p of sh.placements) {
        if (completedMap[p.instanceId]) completedCount++;
      }
    }
  }
  for (const lr of lumberResults) {
    for (const b of lr.boards) {
      for (const c of b.cuts) {
        if (completedMap[c.instanceId]) completedCount++;
      }
    }
  }

  return {
    sheetResults,
    lumberResults,
    unplacedAll,
    summary: {
      totalSheets,
      totalBoards,
      totalSheetArea,
      totalSheetUsedArea,
      totalLumberLength,
      totalLumberUsedLength,
      totalBoardFeet,
      sheetYieldPct,
      lumberYieldPct,
      overallYieldPct,
      edgeBandingNetMm,
      edgeBandingWithOverageMm,
      edgeBandingByMaterial,
      edgeBandingCost,
      totalMaterialCost,
      grandTotalCost,
      totalCutInstances,
      completedCount,
    },
  };
}

/**
 * Validate and normalize imported JSON payload (single project or full backup).
 */
export function parseImportedJson(text) {
  const data = JSON.parse(text);
  const incomingProjects = [];

  if (data && data.format === 'kerfcraft-project' && data.project) {
    incomingProjects.push(data.project);
  } else if (data && data.format === 'kerfcraft-backup' && Array.isArray(data.projects)) {
    incomingProjects.push(...data.projects);
  } else if (data && Array.isArray(data.projects)) {
    incomingProjects.push(...data.projects);
  } else if (data && Array.isArray(data.stocks) && Array.isArray(data.parts)) {
    incomingProjects.push(data);
  } else {
    throw new Error('Unrecognized KerfCraft JSON format.');
  }

  return incomingProjects.map((p) => ({
    id: uid('proj'),
    sourceId: String(p.sourceId || p.id || ''),
    name: String(p.name || 'Imported Project'),
    notes: String(p.notes || ''),
    createdAt: p.createdAt || new Date().toISOString(),
    updatedAt: p.updatedAt || new Date().toISOString(),
    settings: {
      unit: p.settings?.unit || 'in-frac',
      fractionPrecision: Number(p.settings?.fractionPrecision) || 16,
      kerf: Number(p.settings?.kerf ?? 0.125 * MM_PER_INCH),
      sheetTrim: Number(p.settings?.sheetTrim ?? 0),
      lumberEndTrim: Number(p.settings?.lumberEndTrim ?? 0),
      edgeBandingOveragePct: Number(p.settings?.edgeBandingOveragePct ?? 10),
      edgeBandingCostPerFoot: Number(p.settings?.edgeBandingCostPerFoot ?? 0.35),
    },
    stocks: Array.isArray(p.stocks) ? p.stocks : [],
    parts: Array.isArray(p.parts) ? p.parts : [],
    assembly3d: p.assembly3d && typeof p.assembly3d === 'object' ? p.assembly3d : {},
    rulers3d: Array.isArray(p.rulers3d) ? p.rulers3d : [],
    completedCuts: p.completedCuts && typeof p.completedCuts === 'object' ? p.completedCuts : {},
    buildPlan: p.buildPlan && typeof p.buildPlan === 'object' ? normalizeBuildPlan(p.buildPlan, p) : null,
  }));
}

/**
 * Find an existing local project matching an incoming project by sourceId, id, or normalized name.
 */
export function findMatchingProject(projects, incoming) {
  if (!Array.isArray(projects) || !incoming) return null;
  const incSrc = String(incoming.sourceId || incoming.id || '').trim();
  const incName = String(incoming.name || '').trim().toLowerCase();

  if (incSrc) {
    const bySrc = projects.find(
      (p) => (p.sourceId && p.sourceId === incSrc) || p.id === incSrc
    );
    if (bySrc) return bySrc;
  }
  if (incName) {
    const byName = projects.find((p) => String(p.name || '').trim().toLowerCase() === incName);
    if (byName) return byName;
  }
  return null;
}

/**
 * Merge a newer incoming project into an existing local project while preserving
 * user progress: completedCuts, step done flags, packing checks, shopping bought
 * checkmarks, stockOrigin overrides, and user-added quick bullets/shopping items.
 */
export function mergeImportedProject(existing, incoming) {
  const prevCuts = existing.completedCuts || {};
  const nextCuts = { ...(incoming.completedCuts || {}) };
  for (const [k, v] of Object.entries(prevCuts)) {
    if (v) nextCuts[k] = true;
  }

  let nextBuildPlan = incoming.buildPlan
    ? normalizeBuildPlan(structuredClone(incoming.buildPlan), incoming)
    : null;
  const prevBp = existing.buildPlan ? normalizeBuildPlan(existing.buildPlan, existing) : null;

  if (nextBuildPlan && prevBp) {
    // Preserve stockOrigin overrides for known stocks
    nextBuildPlan.stockOrigin = {
      ...nextBuildPlan.stockOrigin,
      ...prevBp.stockOrigin,
    };
    // Preserve packing checks
    nextBuildPlan.packedItems = {
      ...nextBuildPlan.packedItems,
      ...prevBp.packedItems,
    };

    // Preserve step completion by id or normalized title
    const prevDoneById = new Map();
    const prevDoneByTitle = new Map();
    for (const s of prevBp.steps) {
      if (s.done) {
        prevDoneById.set(s.id, true);
        prevDoneByTitle.set(s.title.trim().toLowerCase(), true);
      }
    }
    const incomingStepIds = new Set(nextBuildPlan.steps.map((s) => s.id));
    for (const s of nextBuildPlan.steps) {
      if (prevDoneById.has(s.id) || prevDoneByTitle.has(s.title.trim().toLowerCase())) {
        s.done = true;
      }
    }
    // Keep user-added local quick bullets that don't exist in incoming
    for (const s of prevBp.steps) {
      if (s.userAdded && !incomingStepIds.has(s.id)) {
        nextBuildPlan.steps.push(structuredClone(s));
      }
    }

    // Preserve hardware bought/on-hand checkmarks by id or normalized name
    const prevHwById = new Map();
    const prevHwByName = new Map();
    for (const h of prevBp.hardware) {
      if (h.checked) {
        prevHwById.set(h.id, true);
        prevHwByName.set(h.name.trim().toLowerCase(), true);
      }
    }
    const incomingHwIds = new Set(nextBuildPlan.hardware.map((h) => h.id));
    for (const h of nextBuildPlan.hardware) {
      if (prevHwById.has(h.id) || prevHwByName.has(h.name.trim().toLowerCase())) {
        h.checked = true;
      }
    }
    // Keep user-added local shopping items
    for (const h of prevBp.hardware) {
      if (h.userAdded && !incomingHwIds.has(h.id)) {
        nextBuildPlan.hardware.push(structuredClone(h));
      }
    }
  } else if (!nextBuildPlan && prevBp) {
    // Incoming JSON has no buildPlan yet — keep the user's local build plan!
    nextBuildPlan = structuredClone(prevBp);
  }

  return {
    ...existing,
    sourceId: String(incoming.sourceId || existing.sourceId || ''),
    name: incoming.name,
    notes: incoming.notes,
    updatedAt: incoming.updatedAt || new Date().toISOString(),
    settings: structuredClone(incoming.settings),
    stocks: structuredClone(incoming.stocks),
    parts: structuredClone(incoming.parts),
    assembly3d: structuredClone(incoming.assembly3d),
    rulers3d: structuredClone(incoming.rulers3d),
    completedCuts: nextCuts,
    buildPlan: nextBuildPlan,
  };
}

/**
 * Insert or merge an imported project into state.projects.
 */
export function upsertProjectFromImport(state, incoming, { mode = 'merge' } = {}) {
  const existing = mode === 'merge' ? findMatchingProject(state.projects, incoming) : null;
  if (existing) {
    const merged = mergeImportedProject(existing, incoming);
    const idx = state.projects.findIndex((p) => p.id === existing.id);
    if (idx >= 0) state.projects[idx] = merged;
    return { action: 'updated', project: merged };
  }
  state.projects.unshift(incoming);
  return { action: 'added', project: incoming };
}

export function buildProjectExportPayload(project) {
  return JSON.stringify(
    {
      format: 'kerfcraft-project',
      version: 1,
      exportedAt: new Date().toISOString(),
      project,
    },
    null,
    2
  );
}

export function buildAllProjectsBackupPayload(projects) {
  return JSON.stringify(
    {
      format: 'kerfcraft-backup',
      version: 1,
      exportedAt: new Date().toISOString(),
      projects,
    },
    null,
    2
  );
}

export function buildCsvExport(project, formatDimFn) {
  const stockById = new Map(project.stocks.map((s) => [s.id, s]));
  const rows = [
    ['Part Name', 'Material', 'Type', 'Length', 'Width', 'Qty', 'Grain Locked', 'Edge Banding', 'Notes'],
  ];
  for (const p of project.parts) {
    const stk = stockById.get(p.stockId);
    const eb = p.edgeBanding || {};
    const ebList = ['top', 'bottom', 'left', 'right']
      .filter((k) => eb[k])
      .map((k) => k[0].toUpperCase())
      .join('+');
    rows.push([
      p.name,
      stk ? stk.name : 'Unassigned',
      stk ? stk.type : '',
      formatDimFn(p.length),
      stk?.type === 'sheet' ? formatDimFn(p.width) : '—',
      String(p.qty),
      stk?.type === 'sheet' ? (p.grainLocked ? 'Yes' : 'No') : 'N/A',
      ebList || 'None',
      p.notes || '',
    ]);
  }
  return rows
    .map((r) => r.map((cell) => `"${String(cell).replace(/"/g, '""')}"`).join(','))
    .join('\n');
}
