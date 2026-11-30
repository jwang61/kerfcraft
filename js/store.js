/**
 * store.js — Local-first project persistence, stock presets, sample project,
 * optimization orchestration, BOM / edge-banding calculations, and JSON/CSV export.
 */

import { MM_PER_INCH, MM_PER_FOOT, computeBoardFeet } from './units.js';
import { optimizeSheetMaterial } from './optimizer-2d.js';
import { optimizeLumberMaterial } from './optimizer-1d.js';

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

export const STOCK_PRESETS = [
  {
    label: '4×8 Sheet (3/4" Plywood)',
    type: 'sheet',
    name: '3/4" Birch Plywood',
    length: 96 * MM_PER_INCH,
    width: 48 * MM_PER_INCH,
    thickness: 0.75 * MM_PER_INCH,
    cost: 78,
  },
  {
    label: '4×8 Sheet (1/2" Plywood)',
    type: 'sheet',
    name: '1/2" Plywood',
    length: 96 * MM_PER_INCH,
    width: 48 * MM_PER_INCH,
    thickness: 0.5 * MM_PER_INCH,
    cost: 58,
  },
  {
    label: '4×8 Sheet (1/4" Backer)',
    type: 'sheet',
    name: '1/4" Plywood Backer',
    length: 96 * MM_PER_INCH,
    width: 48 * MM_PER_INCH,
    thickness: 0.25 * MM_PER_INCH,
    cost: 34,
  },
  {
    label: '5×5 Baltic Birch (18mm)',
    type: 'sheet',
    name: '18mm Baltic Birch',
    length: 1525,
    width: 1525,
    thickness: 18,
    cost: 85,
  },
  {
    label: '4×8 MDF (3/4")',
    type: 'sheet',
    name: '3/4" MDF',
    length: 96 * MM_PER_INCH,
    width: 48 * MM_PER_INCH,
    thickness: 0.75 * MM_PER_INCH,
    cost: 52,
  },
  {
    label: '2×4 × 8\' SPF Lumber',
    type: 'lumber',
    name: '2×4 SPF',
    length: 96 * MM_PER_INCH,
    width: 3.5 * MM_PER_INCH,
    thickness: 1.5 * MM_PER_INCH,
    cost: 4.5,
  },
  {
    label: '1×4 × 8\' Poplar / Pine',
    type: 'lumber',
    name: '1×4 Select Pine',
    length: 96 * MM_PER_INCH,
    width: 3.5 * MM_PER_INCH,
    thickness: 0.75 * MM_PER_INCH,
    cost: 11,
  },
  {
    label: '1×6 × 8\' Board',
    type: 'lumber',
    name: '1×6 Select Pine',
    length: 96 * MM_PER_INCH,
    width: 5.5 * MM_PER_INCH,
    thickness: 0.75 * MM_PER_INCH,
    cost: 16,
  },
  {
    label: '4/4 Hardwood (6" × 8\')',
    type: 'lumber',
    name: '4/4 Walnut (6" wide)',
    length: 96 * MM_PER_INCH,
    width: 6 * MM_PER_INCH,
    thickness: 1 * MM_PER_INCH,
    cost: 48,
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
    name: String(p.name || 'Imported Project'),
    notes: String(p.notes || ''),
    createdAt: p.createdAt || new Date().toISOString(),
    updatedAt: new Date().toISOString(),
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
  }));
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
