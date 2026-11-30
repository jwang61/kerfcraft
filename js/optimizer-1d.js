/**
 * optimizer-1d.js — 1D Linear Cut Optimizer for dimensional lumber
 * (2x4s, 1x6s, hardwood boards, trim, moldings).
 *
 * Features:
 * - Saw blade kerf allowance between cuts
 * - Optional end-trim allowance (squaring up rough lumber ends)
 * - Supports multiple available stock board lengths per material (e.g. 8' and 10')
 * - Compares First-Fit Decreasing (FFD) & Best-Fit Decreasing (BFD) and chooses
 *   the minimum-cost / minimum-waste board plan.
 */

const EPS = 1e-6;

function expandLumberParts(parts) {
  const items = [];
  for (const part of parts) {
    const qty = Math.max(0, Math.floor(Number(part.qty) || 0));
    for (let i = 0; i < qty; i++) {
      items.push({
        instanceId: `${part.id}__${i + 1}`,
        partId: part.id,
        copyIndex: i + 1,
        copyTotal: qty,
        name: part.name || 'Board Cut',
        length: Number(part.length),
        notes: part.notes || '',
        colorIndex: part.colorIndex ?? 0,
      });
    }
  }
  return items;
}

/**
 * Pack items using a single stock board length (or multi-length stock options).
 * strategy: 'FFD' (First-Fit Decreasing) or 'BFD' (Best-Fit Decreasing)
 */
function packLinear(sortedItems, stockLengths, kerf, endTrim, strategy) {
  // Normalize stockLengths: array of { length, cost }
  const options = [...stockLengths].sort((a, b) => a.length - b.length);
  const maxStockLen = options[options.length - 1]?.length || 0;
  const maxUsable = maxStockLen - endTrim * 2;

  const boards = [];
  const unplaced = [];

  for (const item of sortedItems) {
    if (item.length > maxUsable + EPS) {
      unplaced.push({
        ...item,
        reason: 'Exceeds longest available board length',
      });
      continue;
    }

    let bestBoardIdx = -1;
    let bestRemaining = Infinity;

    for (let i = 0; i < boards.length; i++) {
      const b = boards[i];
      const needed = b.cuts.length === 0 ? item.length : item.length + kerf;
      if (needed <= b.remaining + EPS) {
        const after = b.remaining - needed;
        if (strategy === 'FFD') {
          bestBoardIdx = i;
          bestRemaining = after;
          break;
        } else if (after < bestRemaining) {
          bestRemaining = after;
          bestBoardIdx = i;
        }
      }
    }

    if (bestBoardIdx !== -1) {
      const b = boards[bestBoardIdx];
      const offset = b.cuts.length === 0 ? endTrim : b.cursor + kerf;
      b.cuts.push({
        ...item,
        start: offset,
        end: offset + item.length,
      });
      b.cursor = offset + item.length;
      b.remaining = b.stockLength - endTrim - b.cursor;
    } else {
      // Pick shortest stock option that fits this piece (or longest if multiple pieces likely follow)
      // We actually run with preferred length below so multi-length optimization works nicely.
      const chosenOpt = options.find((o) => o.length - endTrim * 2 >= item.length - EPS) || options[options.length - 1];
      const start = endTrim;
      const end = start + item.length;
      boards.push({
        boardIndex: boards.length + 1,
        stockLength: chosenOpt.length,
        cost: chosenOpt.cost,
        cursor: end,
        remaining: chosenOpt.length - endTrim - end,
        cuts: [{ ...item, start, end }],
      });
    }
  }

  // Post-pass: if a board's total used length fits comfortably on a shorter stock option, shrink it!
  for (const b of boards) {
    const usedSpan = b.cursor + endTrim;
    const shorter = options.find((o) => o.length >= usedSpan - EPS);
    if (shorter && shorter.length < b.stockLength) {
      b.stockLength = shorter.length;
      b.cost = shorter.cost;
      b.remaining = b.stockLength - endTrim - b.cursor;
    }
  }

  return { boards, unplaced };
}

/**
 * Pack prioritizing longest stock first (often yields fewer boards when multiple lengths exist),
 * then shrinking any under-utilized board down to a shorter stock option.
 */
function packLinearLongestFirst(sortedItems, stockLengths, kerf, endTrim, strategy) {
  const longestFirst = [...stockLengths].sort((a, b) => b.length - a.length);
  const shortestFirst = [...stockLengths].sort((a, b) => a.length - b.length);
  const maxOpt = longestFirst[0];
  const maxUsable = (maxOpt?.length || 0) - endTrim * 2;

  const boards = [];
  const unplaced = [];

  for (const item of sortedItems) {
    if (item.length > maxUsable + EPS) {
      unplaced.push({ ...item, reason: 'Exceeds longest available board length' });
      continue;
    }

    let bestBoardIdx = -1;
    let bestRemaining = Infinity;

    for (let i = 0; i < boards.length; i++) {
      const b = boards[i];
      const needed = b.cuts.length === 0 ? item.length : item.length + kerf;
      if (needed <= b.remaining + EPS) {
        const after = b.remaining - needed;
        if (strategy === 'FFD') {
          bestBoardIdx = i;
          bestRemaining = after;
          break;
        } else if (after < bestRemaining) {
          bestRemaining = after;
          bestBoardIdx = i;
        }
      }
    }

    if (bestBoardIdx !== -1) {
      const b = boards[bestBoardIdx];
      const offset = b.cuts.length === 0 ? endTrim : b.cursor + kerf;
      b.cuts.push({ ...item, start: offset, end: offset + item.length });
      b.cursor = offset + item.length;
      b.remaining = b.stockLength - endTrim - b.cursor;
    } else {
      const start = endTrim;
      const end = start + item.length;
      boards.push({
        boardIndex: boards.length + 1,
        stockLength: maxOpt.length,
        cost: maxOpt.cost,
        cursor: end,
        remaining: maxOpt.length - endTrim - end,
        cuts: [{ ...item, start, end }],
      });
    }
  }

  // Shrink boards to the shortest stock length that still holds all cuts
  for (const b of boards) {
    const usedSpan = b.cursor + endTrim;
    const shorter = shortestFirst.find((o) => o.length >= usedSpan - EPS);
    if (shorter && shorter.length < b.stockLength) {
      b.stockLength = shorter.length;
      b.cost = shorter.cost;
      b.remaining = b.stockLength - endTrim - b.cursor;
    }
  }

  return { boards, unplaced };
}

function scoreLinearSolution(res) {
  const totalLen = res.boards.reduce((s, b) => s + b.stockLength, 0);
  const totalCost = res.boards.reduce((s, b) => s + (b.cost || 0), 0);
  const maxOffcut = res.boards.reduce((m, b) => Math.max(m, b.remaining), 0);
  // Prioritize: 0 unplaced, lowest total stock length (or cost if priced), fewest boards, largest single offcut
  const costTie = totalCost > 0 ? totalCost * 100 : 0;
  return res.unplaced.length * 1e12 + totalLen * 10 + costTie + res.boards.length * 500 - maxOffcut * 0.5;
}

/**
 * Optimize 1D dimensional lumber for a single stock material.
 */
export function optimizeLumberMaterial(parts, stock, options = {}) {
  const kerf = Math.max(0, Number(options.kerf) || 0);
  const endTrim = Math.max(0, Number(options.endTrim) || 0);
  const items = expandLumberParts(parts);

  // Build available stock length options (supports primary length + optional secondary lengths)
  const stockLengths = [
    { length: Number(stock.length), cost: Number(stock.cost) || 0 },
  ];
  if (Array.isArray(stock.altLengths)) {
    for (const alt of stock.altLengths) {
      if (Number(alt.length) > 0) {
        stockLengths.push({ length: Number(alt.length), cost: Number(alt.cost) || 0 });
      }
    }
  }

  if (items.length === 0) {
    return {
      stockId: stock.id,
      stockName: stock.name,
      width: stock.width,
      thickness: stock.thickness,
      stockLength: stock.length,
      costPerBoard: Number(stock.cost) || 0,
      boards: [],
      unplaced: [],
      totalParts: 0,
      usedLength: 0,
      totalStockLength: 0,
      yieldPct: 0,
      wastePct: 0,
      totalCost: 0,
    };
  }

  const sorted = [...items].sort((a, b) => b.length - a.length);

  const candidates = [
    packLinear(sorted, stockLengths, kerf, endTrim, 'FFD'),
    packLinear(sorted, stockLengths, kerf, endTrim, 'BFD'),
    packLinearLongestFirst(sorted, stockLengths, kerf, endTrim, 'FFD'),
    packLinearLongestFirst(sorted, stockLengths, kerf, endTrim, 'BFD'),
  ];

  let best = candidates[0];
  let bestScore = scoreLinearSolution(best);
  for (let i = 1; i < candidates.length; i++) {
    const sc = scoreLinearSolution(candidates[i]);
    if (sc < bestScore) {
      bestScore = sc;
      best = candidates[i];
    }
  }

  let usedLength = 0;
  let totalStockLength = 0;
  let totalCost = 0;

  const boards = best.boards.map((b, idx) => {
    const cutsLen = b.cuts.reduce((s, c) => s + c.length, 0);
    const yieldPct = b.stockLength > 0 ? (cutsLen / b.stockLength) * 100 : 0;
    usedLength += cutsLen;
    totalStockLength += b.stockLength;
    totalCost += b.cost || 0;
    return {
      ...b,
      boardIndex: idx + 1,
      stockId: stock.id,
      stockName: stock.name,
      usedLength: cutsLen,
      offcut: Math.max(0, b.remaining),
      endTrim,
      kerf,
      yieldPct,
      wastePct: 100 - yieldPct,
    };
  });

  const yieldPct = totalStockLength > 0 ? (usedLength / totalStockLength) * 100 : 0;

  return {
    stockId: stock.id,
    stockName: stock.name,
    width: stock.width,
    thickness: stock.thickness,
    stockLength: stock.length,
    costPerBoard: Number(stock.cost) || 0,
    boards,
    unplaced: best.unplaced,
    totalParts: items.length - best.unplaced.length,
    usedLength,
    totalStockLength,
    yieldPct,
    wastePct: totalStockLength > 0 ? 100 - yieldPct : 0,
    totalCost,
  };
}
