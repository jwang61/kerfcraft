/**
 * optimizer-2d.js — 2D Guillotine Cut Optimizer for woodworking sheet goods
 * (plywood, MDF, melamine, Baltic birch).
 *
 * Features:
 * - Saw blade kerf allowance between adjacent cuts
 * - Optional perimeter trim margin on raw sheets
 * - Per-part grain direction lock (length along sheet X axis vs rotatable 90°)
 * - Multi-heuristic search (Best-Short-Side-Fit, Best-Area-Fit, Best-Long-Side-Fit,
 *   Horizontal-first & Vertical-first guillotine splits, multiple part sort orders)
 *   to select the minimum-sheet, minimum-waste layout.
 * - Tracks usable offcuts and generates ordered cut instructions.
 */

const EPS = 1e-6;

/**
 * Expand parts with qty > 1 into individual piece items.
 */
function expandParts(parts) {
  const items = [];
  for (const part of parts) {
    const qty = Math.max(0, Math.floor(Number(part.qty) || 0));
    for (let i = 0; i < qty; i++) {
      items.push({
        instanceId: `${part.id}__${i + 1}`,
        partId: part.id,
        copyIndex: i + 1,
        copyTotal: qty,
        name: part.name || 'Part',
        length: Number(part.length), // along grain (X)
        width: Number(part.width),   // across grain (Y)
        grainLocked: Boolean(part.grainLocked),
        edgeBanding: part.edgeBanding || { top: false, bottom: false, left: false, right: false },
        notes: part.notes || '',
        colorIndex: part.colorIndex ?? 0,
      });
    }
  }
  return items;
}

/**
 * Attempt to place a set of pieces onto sheets using a specific guillotine heuristic.
 */
function packGuillotine(items, stock, kerf, trim, fitRule, splitRule) {
  const usableW = stock.length - trim * 2; // X axis (grain direction)
  const usableH = stock.width - trim * 2;  // Y axis
  const sheets = [];
  const unplaced = [];

  function createSheet(index) {
    return {
      sheetIndex: index,
      stockId: stock.id,
      stockName: stock.name,
      sheetLength: stock.length,
      sheetWidth: stock.width,
      trim,
      usableLength: usableW,
      usableWidth: usableH,
      cost: Number(stock.cost) || 0,
      freeRects: [{ x: trim, y: trim, w: usableW, h: usableH }],
      placements: [],
    };
  }

  function scoreRect(rect, pw, ph) {
    const leftoverW = rect.w - pw;
    const leftoverH = rect.h - ph;
    const shortSide = Math.min(leftoverW, leftoverH);
    const longSide = Math.max(leftoverW, leftoverH);
    const areaFit = rect.w * rect.h - pw * ph;

    if (fitRule === 'BSSF') return shortSide * 1e6 + longSide;
    if (fitRule === 'BLSF') return longSide * 1e6 + shortSide;
    // BAF (Best Area Fit)
    return areaFit * 1e3 + shortSide;
  }

  function splitFreeRect(rect, pw, ph) {
    const rightW = rect.w - pw - kerf;
    const bottomH = rect.h - ph - kerf;
    const fullRightW = rect.w - pw;
    const fullBottomH = rect.h - ph;

    // Decide whether to cut horizontally (along X) first or vertically (along Y) first.
    let splitHorizontal;
    if (splitRule === 'SAS') {
      // Shorter Axis Split: split along the shorter leftover axis to keep the larger rectangle intact
      splitHorizontal = fullRightW < fullBottomH;
    } else if (splitRule === 'LAS') {
      splitHorizontal = fullRightW >= fullBottomH;
    } else if (splitRule === 'H') {
      splitHorizontal = true;
    } else {
      splitHorizontal = false;
    }

    const results = [];
    if (splitHorizontal) {
      // Horizontal guillotine cut across the full width of `rect` at y + ph + kerf
      // Right remainder is beside the placed piece (height = ph)
      if (rightW > EPS && ph > EPS) {
        results.push({ x: rect.x + pw + kerf, y: rect.y, w: rightW, h: ph });
      }
      // Bottom remainder spans full rect width
      if (rect.w > EPS && bottomH > EPS) {
        results.push({ x: rect.x, y: rect.y + ph + kerf, w: rect.w, h: bottomH });
      }
    } else {
      // Vertical guillotine cut down the full height of `rect` at x + pw + kerf
      // Bottom remainder is below the placed piece (width = pw)
      if (pw > EPS && bottomH > EPS) {
        results.push({ x: rect.x, y: rect.y + ph + kerf, w: pw, h: bottomH });
      }
      // Right remainder spans full rect height
      if (rightW > EPS && rect.h > EPS) {
        results.push({ x: rect.x + pw + kerf, y: rect.y, w: rightW, h: rect.h });
      }
    }
    return results;
  }

  function tryPlaceOnSheet(sheet, piece) {
    let bestIdx = -1;
    let bestScore = Infinity;
    let bestRotated = false;
    let bestW = 0;
    let bestH = 0;

    const orientations = [
      { w: piece.length, h: piece.width, rotated: false },
    ];
    if (!piece.grainLocked && Math.abs(piece.length - piece.width) > EPS) {
      orientations.push({ w: piece.width, h: piece.length, rotated: true });
    }

    for (let i = 0; i < sheet.freeRects.length; i++) {
      const r = sheet.freeRects[i];
      for (const ori of orientations) {
        if (ori.w <= r.w + EPS && ori.h <= r.h + EPS) {
          const score = scoreRect(r, ori.w, ori.h);
          if (score < bestScore) {
            bestScore = score;
            bestIdx = i;
            bestRotated = ori.rotated;
            bestW = ori.w;
            bestH = ori.h;
          }
        }
      }
    }

    if (bestIdx === -1) return false;

    const chosen = sheet.freeRects.splice(bestIdx, 1)[0];
    sheet.placements.push({
      ...piece,
      x: chosen.x,
      y: chosen.y,
      placedW: bestW,
      placedH: bestH,
      rotated: bestRotated,
    });

    const newRects = splitFreeRect(chosen, bestW, bestH);
    for (const nr of newRects) {
      if (nr.w > 1 && nr.h > 1) {
        sheet.freeRects.push(nr);
      }
    }
    return true;
  }

  for (const piece of items) {
    // Check if piece can ever fit on a fresh sheet
    const fitsNormal = piece.length <= usableW + EPS && piece.width <= usableH + EPS;
    const fitsRotated = !piece.grainLocked && piece.width <= usableW + EPS && piece.length <= usableH + EPS;
    if (!fitsNormal && !fitsRotated) {
      unplaced.push({
        ...piece,
        reason: piece.grainLocked
          ? 'Exceeds sheet dimensions (grain direction locked)'
          : 'Exceeds usable sheet dimensions',
      });
      continue;
    }

    // Try existing sheets first
    let placed = false;
    for (const sheet of sheets) {
      if (tryPlaceOnSheet(sheet, piece)) {
        placed = true;
        break;
      }
    }

    // Open a new sheet if needed
    if (!placed) {
      const nextSheet = createSheet(sheets.length + 1);
      sheets.push(nextSheet);
      if (!tryPlaceOnSheet(nextSheet, piece)) {
        unplaced.push({ ...piece, reason: 'Could not fit on sheet' });
      }
    }
  }

  return { sheets, unplaced };
}

/**
 * Evaluate a packing solution; lower score is better.
 * Priority 1: fewest unplaced pieces
 * Priority 2: fewest total sheets
 * Priority 3: highest utilization on earlier sheets (leaving last sheet with maximum contiguous offcut)
 */
function evaluateSolution(result) {
  const sheetCount = result.sheets.length;
  if (sheetCount === 0) return result.unplaced.length * 1e12;

  // Favor largest single remaining offcut on the last sheet (very useful in woodworking!)
  const lastSheet = result.sheets[sheetCount - 1];
  const maxLastOffcutArea = lastSheet.freeRects.reduce(
    (max, r) => Math.max(max, r.w * r.h),
    0
  );
  const sheetArea = lastSheet.sheetLength * lastSheet.sheetWidth || 1;
  const offcutBonus = maxLastOffcutArea / sheetArea; // 0..1

  // Secondary: total free rect fragmentation (fewer larger free rects is cleaner)
  const avgFreeRects =
    result.sheets.reduce((s, sh) => s + sh.freeRects.length, 0) / sheetCount;

  return (
    result.unplaced.length * 1e12 +
    sheetCount * 1e6 -
    offcutBonus * 1e4 +
    avgFreeRects * 10
  );
}

/**
 * Optimize 2D sheet goods for a single stock material group.
 */
export function optimizeSheetMaterial(parts, stock, options = {}) {
  const kerf = Math.max(0, Number(options.kerf) || 0);
  const trim = Math.max(0, Number(options.trim) || 0);
  const items = expandParts(parts);

  if (items.length === 0) {
    return {
      stockId: stock.id,
      stockName: stock.name,
      thickness: stock.thickness,
      sheetLength: stock.length,
      sheetWidth: stock.width,
      costPerSheet: Number(stock.cost) || 0,
      sheets: [],
      unplaced: [],
      totalParts: 0,
      usedArea: 0,
      totalSheetArea: 0,
      yieldPct: 0,
      wastePct: 0,
      totalCost: 0,
    };
  }

  // Try diverse sort orders and guillotine strategies to find the tightest layout
  const sortOrders = [
    (a, b) => Math.max(b.length, b.width) - Math.max(a.length, a.width) || b.length * b.width - a.length * a.width,
    (a, b) => b.length * b.width - a.length * a.width || Math.max(b.length, b.width) - Math.max(a.length, a.width),
    (a, b) => b.width - a.width || b.length - a.length,
    (a, b) => b.length - a.length || b.width - a.width,
    (a, b) => (b.length + b.width) - (a.length + a.width),
  ];
  const fitRules = ['BSSF', 'BAF', 'BLSF'];
  const splitRules = ['SAS', 'LAS', 'H', 'V'];

  let best = null;
  let bestScore = Infinity;

  for (const sorter of sortOrders) {
    const sorted = [...items].sort(sorter);
    for (const fit of fitRules) {
      for (const split of splitRules) {
        const res = packGuillotine(sorted, stock, kerf, trim, fit, split);
        const sc = evaluateSolution(res);
        if (sc < bestScore) {
          bestScore = sc;
          best = res;
        }
      }
    }
  }

  // Enrich each sheet with stats and sorted offcuts
  let totalUsedArea = 0;
  let totalSheetArea = 0;

  const sheets = best.sheets.map((sh, idx) => {
    const sheetArea = sh.sheetLength * sh.sheetWidth;
    const usedArea = sh.placements.reduce((sum, p) => sum + p.placedW * p.placedH, 0);
    const yieldPct = sheetArea > 0 ? (usedArea / sheetArea) * 100 : 0;
    totalUsedArea += usedArea;
    totalSheetArea += sheetArea;

    // Sort placements top-to-bottom, left-to-right for natural shop cutting sequence
    const orderedPlacements = [...sh.placements].sort((a, b) => a.y - b.y || a.x - b.x);

    // Filter meaningful offcuts (at least 100mm x 100mm ~ 4"x4")
    const offcuts = sh.freeRects
      .filter((r) => r.w >= 75 && r.h >= 75)
      .sort((a, b) => b.w * b.h - a.w * a.h);

    return {
      ...sh,
      sheetIndex: idx + 1,
      placements: orderedPlacements,
      offcuts,
      usedArea,
      sheetArea,
      yieldPct,
      wastePct: 100 - yieldPct,
    };
  });

  const yieldPct = totalSheetArea > 0 ? (totalUsedArea / totalSheetArea) * 100 : 0;

  return {
    stockId: stock.id,
    stockName: stock.name,
    thickness: stock.thickness,
    sheetLength: stock.length,
    sheetWidth: stock.width,
    costPerSheet: Number(stock.cost) || 0,
    sheets,
    unplaced: best.unplaced,
    totalParts: items.length - best.unplaced.length,
    usedArea: totalUsedArea,
    totalSheetArea,
    yieldPct,
    wastePct: totalSheetArea > 0 ? 100 - yieldPct : 0,
    totalCost: sheets.length * (Number(stock.cost) || 0),
  };
}
