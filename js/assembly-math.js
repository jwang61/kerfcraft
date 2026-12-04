/**
 * assembly-math.js — 3D woodworking piece geometry, orientations, bounding boxes,
 * face-extrude mapping, neighbor snapping, and combined-dimension / clearance rulers.
 *
 * Coordinate convention (right-handed, mm):
 *   X = Width  (left -> right)
 *   Y = Height (floor 0 -> up)
 *   Z = Depth  (back 0 -> front)
 */

export const ORIENTATIONS = [
  { id: 'L_X_W_Z', label: 'Flat (Shelf / Top)',      x: 'L', y: 'T', z: 'W' },
  { id: 'L_Y_W_Z', label: 'Vertical Side Panel',     x: 'T', y: 'L', z: 'W' },
  { id: 'L_X_W_Y', label: 'Front / Back Horizontal', x: 'L', y: 'W', z: 'T' },
  { id: 'L_Y_W_X', label: 'Vertical Front / Back',   x: 'W', y: 'L', z: 'T' },
  { id: 'L_Z_W_Y', label: 'Side Apron / Runner',     x: 'T', y: 'W', z: 'L' },
  { id: 'L_Z_W_X', label: 'Deep Flat Stretcher',     x: 'W', y: 'T', z: 'L' },
];

export const ORIENTATION_MAP = Object.fromEntries(ORIENTATIONS.map((o) => [o.id, o]));

/**
 * Compute world-space (dx, dy, dz) in mm for a part given its orientation and stock thickness.
 */
export function getOrientedDims(part, stock, orientId = 'L_X_W_Z') {
  const o = ORIENTATION_MAP[orientId] || ORIENTATIONS[0];
  const dims = {
    L: Math.max(1, Number(part.length) || 100),
    W: Math.max(1, Number(stock?.type === 'sheet' ? part.width : (stock?.width || part.width)) || 50),
    T: Math.max(1, Number(stock?.thickness) || 19.05),
  };
  return {
    dx: dims[o.x],
    dy: dims[o.y],
    dz: dims[o.z],
    axisRole: { x: o.x, y: o.y, z: o.z },
  };
}

/**
 * Build the list of 3D boxes for every piece instance in a project.
 * Any piece missing an explicit 3D placement gets staged neatly beside the assembly.
 */
export function buildAssemblyBoxes(project) {
  const stockMap = new Map(project.stocks.map((s) => [s.id, s]));
  const placements = project.assembly3d || {};
  const boxes = [];

  // First pass: collect placed boxes to know where to stage any unplaced ones
  let maxPlacedX = 0;
  for (const part of project.parts) {
    const stk = stockMap.get(part.stockId);
    const qty = Math.max(0, Math.floor(Number(part.qty) || 0));
    for (let i = 1; i <= qty; i++) {
      const instanceId = `${part.id}__${i}`;
      const pl = placements[instanceId];
      if (pl) {
        const { dx } = getOrientedDims(part, stk, pl.orient);
        maxPlacedX = Math.max(maxPlacedX, (Number(pl.x) || 0) + dx);
      }
    }
  }

  let stageCursorX = maxPlacedX > 0 ? maxPlacedX + 180 : 0;

  for (const part of project.parts) {
    const stk = stockMap.get(part.stockId);
    const qty = Math.max(0, Math.floor(Number(part.qty) || 0));
    for (let i = 1; i <= qty; i++) {
      const instanceId = `${part.id}__${i}`;
      const pl = placements[instanceId];
      const orient = pl?.orient || (stk?.type === 'lumber' ? 'L_X_W_Y' : 'L_X_W_Z');
      const { dx, dy, dz, axisRole } = getOrientedDims(part, stk, orient);

      let x, y, z;
      if (pl && Number.isFinite(pl.x) && Number.isFinite(pl.y) && Number.isFinite(pl.z)) {
        x = pl.x;
        y = pl.y;
        z = pl.z;
      } else {
        x = stageCursorX;
        y = 0;
        z = 0;
        stageCursorX += dx + 40;
      }

      boxes.push({
        instanceId,
        partId: part.id,
        copyIndex: i,
        copyTotal: qty,
        name: part.name || 'Part',
        stockId: part.stockId,
        stockName: stk?.name || 'Stock',
        stockType: stk?.type || 'sheet',
        colorIndex: part.colorIndex ?? 0,
        orient,
        axisRole,
        x,
        y,
        z,
        dx,
        dy,
        dz,
        partLength: Number(part.length),
        partWidth: Number(stk?.type === 'sheet' ? part.width : (stk?.width || part.width)),
        thickness: Number(stk?.thickness) || 19.05,
      });
    }
  }

  return boxes;
}

/**
 * Compute axis-aligned bounding box of a list of 3D boxes.
 */
export function computeBoundingBox(boxes) {
  if (!boxes || boxes.length === 0) {
    return { minX: 0, maxX: 0, minY: 0, maxY: 0, minZ: 0, maxZ: 0, dx: 0, dy: 0, dz: 0 };
  }
  let minX = Infinity, maxX = -Infinity;
  let minY = Infinity, maxY = -Infinity;
  let minZ = Infinity, maxZ = -Infinity;
  for (const b of boxes) {
    minX = Math.min(minX, b.x);
    maxX = Math.max(maxX, b.x + b.dx);
    minY = Math.min(minY, b.y);
    maxY = Math.max(maxY, b.y + b.dy);
    minZ = Math.min(minZ, b.z);
    maxZ = Math.max(maxZ, b.z + b.dz);
  }
  return {
    minX, maxX, minY, maxY, minZ, maxZ,
    dx: maxX - minX,
    dy: maxY - minY,
    dz: maxZ - minZ,
  };
}

/**
 * Compute clear interior gaps (along X, Y, Z) between two 3D boxes,
 * useful for verifying shelf spacing, inside cabinet opening width, etc.
 */
export function computeClearanceBetween(a, b) {
  if (!a || !b) return null;

  const axisGap = (aMin, aMax, bMin, bMax) => {
    if (bMin >= aMax - 1e-4) return { gap: bMin - aMax, from: aMax, to: bMin };
    if (aMin >= bMax - 1e-4) return { gap: aMin - bMax, from: bMax, to: aMin };
    return { gap: 0, from: Math.max(aMin, bMin), to: Math.min(aMax, bMax) };
  };

  return {
    x: axisGap(a.x, a.x + a.dx, b.x, b.x + b.dx),
    y: axisGap(a.y, a.y + a.dy, b.y, b.y + b.dy),
    z: axisGap(a.z, a.z + a.dz, b.z, b.z + b.dz),
  };
}

/**
 * Given a face extrude drag along an axis ('x'|'y'|'z') and direction (+1 or -1),
 * compute the new part dimension ('L'|'W') and optional position shift (when dragging the negative face).
 * Returns null if the face corresponds to fixed stock thickness ('T') unless caller wants to move.
 */
export function applyFaceExtrude(box, axis, dir, deltaMm, minDimMm = 12) {
  const role = box.axisRole[axis]; // 'L' | 'W' | 'T'
  if (role === 'T') {
    return null; // Thickness is driven by stock material
  }
  // For lumber, width is fixed by stock profile; only length ('L') extrudes
  if (box.stockType === 'lumber' && role === 'W') {
    return null;
  }

  const currentVal = role === 'L' ? box.partLength : box.partWidth;
  const rawNew = dir > 0 ? currentVal + deltaMm : currentVal - deltaMm;
  const newVal = Math.max(minDimMm, rawNew);
  const actualDelta = newVal - currentVal;

  const shift = { x: 0, y: 0, z: 0 };
  if (dir < 0) {
    shift[axis] = -actualDelta;
  }

  return {
    role, // 'L' or 'W'
    newValue: newVal,
    posShift: shift,
  };
}

/**
 * Woodworking Stretch-Plane propagation:
 * Given a virtual cut plane perpendicular to `axis` ('x'|'y'|'z') at `planePos`,
 * shifts every piece strictly on the moving side by `deltaMm` (preserving stock thicknesses)
 * and stretches every extrudable piece straddling `planePos` by `deltaMm`.
 *
 * Mutates `project.parts` and `project.assembly3d` cleanly, ensuring multi-quantity parts
 * are never double-stretched.
 *
 * @param {object} project
 * @param {'x'|'y'|'z'} axis
 * @param {number} planePos — world-space mm coordinate along `axis`
 * @param {number} deltaMm — signed change in mm (+ expands, - shrinks)
 * @param {1|-1} movingSide — +1 moves pieces > planePos; -1 moves pieces < planePos
 * @param {object} opts — { excludePartId?: string, excludeInstanceId?: string, minDimMm?: number }
 * @returns {{ stretchedCount: number, movedCount: number }}
 */
export function applyStretchPlane(project, axis, planePos, deltaMm, movingSide = 1, opts = {}) {
  if (!project || Math.abs(deltaMm) < 1e-4) {
    return { stretchedCount: 0, movedCount: 0 };
  }

  if (!project.assembly3d || typeof project.assembly3d !== 'object') {
    project.assembly3d = {};
  }

  const minDimMm = opts.minDimMm ?? 12;
  const boxes = buildAssemblyBoxes(project);
  const partMap = new Map(project.parts.map((p) => [p.id, p]));

  // Track which (partId, role) pairs have already been stretched so qty > 1 parts only stretch once
  const stretchedPartRoles = new Set();
  if (opts.excludePartId && opts.excludeRole) {
    stretchedPartRoles.add(`${opts.excludePartId}:${opts.excludeRole}`);
  }

  const EPS = 0.5;
  let stretchedCount = 0;
  let movedCount = 0;

  // Snapshot every box's original placement into assembly3d before mutating so staged pieces stay put
  for (const b of boxes) {
    if (!project.assembly3d[b.instanceId]) {
      project.assembly3d[b.instanceId] = { x: b.x, y: b.y, z: b.z, orient: b.orient };
    }
  }

  for (const b of boxes) {
    if (opts.excludeInstanceId && b.instanceId === opts.excludeInstanceId) {
      continue;
    }

    const bMin = b[axis];
    const bMax = b[axis] + b[`d${axis}`];
    const pl = project.assembly3d[b.instanceId];

    // Case 1: Box straddles the stretch plane -> stretch if extrudable along `axis`
    if (bMin < planePos - EPS && bMax > planePos + EPS) {
      const role = b.axisRole[axis];
      const canExtrude = role === 'L' || (role === 'W' && b.stockType === 'sheet');
      if (canExtrude) {
        const key = `${b.partId}:${role}`;
        const part = partMap.get(b.partId);
        if (part && !stretchedPartRoles.has(key)) {
          const field = role === 'L' ? 'length' : 'width';
          const nextVal = Math.max(minDimMm, Number(part[field]) + deltaMm);
          part[field] = nextVal;
          stretchedPartRoles.add(key);
        }
        if (movingSide < 0) {
          pl[axis] = b[axis] - deltaMm;
        }
        stretchedCount++;
      } else if (movingSide > 0 && bMax - planePos > (bMax - bMin) / 2) {
        // Non-extrudable thin piece mostly on the moving side shifts with it
        pl[axis] = b[axis] + deltaMm;
        movedCount++;
      } else if (movingSide < 0 && planePos - bMin > (bMax - bMin) / 2) {
        pl[axis] = b[axis] - deltaMm;
        movedCount++;
      }
      continue;
    }

    // Case 2: Box is strictly on the moving side of the stretch plane -> shift flush
    if (movingSide > 0 && bMin >= planePos - EPS) {
      pl[axis] = b[axis] + deltaMm;
      movedCount++;
    } else if (movingSide < 0 && bMax <= planePos + EPS) {
      pl[axis] = b[axis] - deltaMm;
      movedCount++;
    }
  }

  return { stretchedCount, movedCount };
}

/**
 * Choose a smart woodworking stretch plane inside a resized box along `axis`
 * (placed ~80% toward the moving face so shelves stay put when raising cabinet height,
 * while parallel rails/shelves/stiles stretch and end/top/front pieces shift flush).
 */
export function computeAutoAdjustPlane(box, axis, movingSide = 1) {
  const bMin = box[axis];
  const size = box[`d${axis}`];
  // Along Z (depth), 72% keeps recessed toe-kicks shifting with the front face frame;
  // along X/Y, 82% keeps interior shelves stationary when changing height while stretching full-span parts.
  const frac = axis === 'z' ? 0.72 : 0.82;
  return movingSide > 0 ? bMin + size * frac : bMin + size * (1 - frac);
}

/**
 * Snap a dragged position coordinate against floor (0) and neighboring box faces.
 */
export function snapAxisPosition(value, size, axis, otherBoxes, thresholdMm = 18) {
  const candidates = [0]; // floor / origin line
  for (const ob of otherBoxes) {
    const oMin = ob[axis];
    const oMax = ob[axis] + ob[`d${axis}`];
    // Align my min to neighbor's min or max
    candidates.push(oMin, oMax);
    // Align my max to neighbor's min or max
    candidates.push(oMin - size, oMax - size);
  }

  let best = value;
  let bestDist = thresholdMm;
  for (const c of candidates) {
    const d = Math.abs(c - value);
    if (d < bestDist) {
      bestDist = d;
      best = c;
    }
  }
  return best;
}

/**
 * Topologically sort non-overlapping axis-aligned boxes back-to-front relative to camera position
 * for artifact-free 3D painter's algorithm rendering.
 */
export function sortBoxesBackToFront(boxes, camPos) {
  const n = boxes.length;
  if (n <= 1) return [...boxes];

  const EPS = 0.5;
  // Build precedence graph: edge i -> j means box i must be drawn BEFORE box j (i is behind j)
  const adj = Array.from({ length: n }, () => []);
  const indeg = new Int32Array(n);

  for (let i = 0; i < n; i++) {
    const a = boxes[i];
    for (let j = i + 1; j < n; j++) {
      const b = boxes[j];
      let aBehindB = false;
      let bBehindA = false;

      // Separating plane along X
      if (a.x + a.dx <= b.x + EPS) {
        if (camPos.x >= b.x - EPS) aBehindB = true;
        else if (camPos.x <= a.x + a.dx + EPS) bBehindA = true;
      } else if (b.x + b.dx <= a.x + EPS) {
        if (camPos.x >= a.x - EPS) bBehindA = true;
        else if (camPos.x <= b.x + b.dx + EPS) aBehindB = true;
      }

      // Separating plane along Y
      if (!aBehindB && !bBehindA) {
        if (a.y + a.dy <= b.y + EPS) {
          if (camPos.y >= b.y - EPS) aBehindB = true;
          else if (camPos.y <= a.y + a.dy + EPS) bBehindA = true;
        } else if (b.y + b.dy <= a.y + EPS) {
          if (camPos.y >= a.y - EPS) bBehindA = true;
          else if (camPos.y <= b.y + b.dy + EPS) aBehindB = true;
        }
      }

      // Separating plane along Z
      if (!aBehindB && !bBehindA) {
        if (a.z + a.dz <= b.z + EPS) {
          if (camPos.z >= b.z - EPS) aBehindB = true;
          else if (camPos.z <= a.z + a.dz + EPS) bBehindA = true;
        } else if (b.z + b.dz <= a.z + EPS) {
          if (camPos.z >= a.z - EPS) bBehindA = true;
          else if (camPos.z <= b.z + b.dz + EPS) aBehindB = true;
        }
      }

      if (aBehindB && !bBehindA) {
        adj[i].push(j);
        indeg[j]++;
      } else if (bBehindA && !aBehindB) {
        adj[j].push(i);
        indeg[i]++;
      }
    }
  }

  // Distance from camera to box center for tie-breaking (farther drawn first)
  const distSq = boxes.map((b) => {
    const cx = b.x + b.dx / 2 - camPos.x;
    const cy = b.y + b.dy / 2 - camPos.y;
    const cz = b.z + b.dz / 2 - camPos.z;
    return cx * cx + cy * cy + cz * cz;
  });

  // Kahn's algorithm picking farthest available node first
  const ready = [];
  for (let i = 0; i < n; i++) {
    if (indeg[i] === 0) ready.push(i);
  }

  const ordered = [];
  const visited = new Uint8Array(n);

  while (ordered.length < n) {
    if (ready.length === 0) {
      // Fallback if two user-positioned boxes physically intersect (cycle): pick farthest unvisited
      let bestIdx = -1;
      let bestD = -1;
      for (let i = 0; i < n; i++) {
        if (!visited[i] && distSq[i] > bestD) {
          bestD = distSq[i];
          bestIdx = i;
        }
      }
      if (bestIdx === -1) break;
      ready.push(bestIdx);
    }

    // Pop farthest from ready
    let maxPos = 0;
    for (let k = 1; k < ready.length; k++) {
      if (distSq[ready[k]] > distSq[ready[maxPos]]) maxPos = k;
    }
    const u = ready.splice(maxPos, 1)[0];
    if (visited[u]) continue;
    visited[u] = 1;
    ordered.push(boxes[u]);

    for (const v of adj[u]) {
      indeg[v]--;
      if (indeg[v] === 0 && !visited[v]) {
        ready.push(v);
      }
    }
  }

  return ordered;
}

/**
 * Adjust mating part dimensions and 3D assembly placements when a stock material's
 * thickness changes (e.g. 1/2" <-> 3/4" plywood) so the overall outer assembly
 * bounding box stays intact and butt/inset joints remain flush.
 *
 * Updates `stock.thickness`, affected `project.parts` (length/width), and
 * `project.assembly3d` coordinates in place. Only pieces explicitly placed in
 * `project.assembly3d` are considered.
 *
 * @param {object} project
 * @param {string} stockId
 * @param {number} newThicknessMm
 * @param {object} opts — { minDimMm?: number, clearanceTolMm?: number }
 * @returns {{ adjustedParts: number, movedInstances: number, deltaT: number }}
 */
export function applyStockThicknessChange(project, stockId, newThicknessMm, opts = {}) {
  const stock = project?.stocks?.find((s) => s.id === stockId);
  if (!stock || !Number.isFinite(newThicknessMm) || newThicknessMm <= 0) {
    return { adjustedParts: 0, movedInstances: 0, deltaT: 0 };
  }

  const oldT = Number(stock.thickness) || 19.05;
  const deltaT = newThicknessMm - oldT;
  if (Math.abs(deltaT) < 1e-4) {
    stock.thickness = newThicknessMm;
    return { adjustedParts: 0, movedInstances: 0, deltaT: 0 };
  }

  const placements = project.assembly3d;
  if (!placements || typeof placements !== 'object' || Object.keys(placements).length === 0) {
    stock.thickness = newThicknessMm;
    return { adjustedParts: 0, movedInstances: 0, deltaT };
  }

  // Build boxes using OLD thickness, keeping only explicitly placed 3D instances
  const placedBoxes = buildAssemblyBoxes(project).filter((b) => {
    const pl = placements[b.instanceId];
    return pl && Number.isFinite(pl.x) && Number.isFinite(pl.y) && Number.isFinite(pl.z);
  });

  if (placedBoxes.length === 0) {
    stock.thickness = newThicknessMm;
    return { adjustedParts: 0, movedInstances: 0, deltaT };
  }

  const bb = computeBoundingBox(placedBoxes);
  const partMap = new Map(project.parts.map((p) => [p.id, p]));
  const EPS = 0.5;
  const clearanceTol = opts.clearanceTolMm ?? 4; // preserves small slip-fit gaps (e.g. 1/16" shelf clearance)
  const minDimMm = opts.minDimMm ?? 12;
  const round6 = (v) => Math.round(v * 1e6) / 1e6;

  // Per-instance position shifts and per-(partId, role) dimension deltas collected before mutating
  const posShifts = new Map(); // instanceId -> { x, y, z }
  const partDimDeltas = new Map(); // `${partId}:${role}` -> deltaMm

  const getShift = (id) => {
    let s = posShifts.get(id);
    if (!s) {
      s = { x: 0, y: 0, z: 0 };
      posShifts.set(id, s);
    }
    return s;
  };

  const axes = ['x', 'y', 'z'];
  const otherAxesMap = { x: ['y', 'z'], y: ['x', 'z'], z: ['x', 'y'] };

  for (const axis of axes) {
    const dKey = `d${axis}`;
    const [uAxis, vAxis] = otherAxesMap[axis];
    const duKey = `d${uAxis}`;
    const dvKey = `d${vAxis}`;

    const bbMin = bb[`min${axis.toUpperCase()}`];
    const bbMax = bb[`max${axis.toUpperCase()}`];

    // 1. Identify thickening panels along `axis` and determine how their min/max faces move
    const panelMoves = new Map(); // instanceId -> { box, moveMin, moveMax }
    for (const b of placedBoxes) {
      if (b.stockId !== stockId || b.axisRole[axis] !== 'T') continue;
      const bMin = b[axis];
      const bMax = bMin + b[dKey];
      const atLow = Math.abs(bMin - bbMin) <= EPS;
      const atHigh = Math.abs(bMax - bbMax) <= EPS;

      let moveMin = 0;
      let moveMax = deltaT;
      if (atHigh && !atLow) {
        // Anchored to outer high face: grow/shrink inward so outer boundary stays fixed
        moveMin = -deltaT;
        moveMax = 0;
        getShift(b.instanceId)[axis] += moveMin;
      }
      panelMoves.set(b.instanceId, { box: b, moveMin, moveMax });
    }

    if (panelMoves.size === 0) continue;

    // 2. For every non-thickening box on this axis, check if its min/max ends abut a moving panel face
    for (const b of placedBoxes) {
      if (panelMoves.has(b.instanceId)) continue;

      const bMin = b[axis];
      const bMax = bMin + b[dKey];
      const bUMin = b[uAxis];
      const bUMax = bUMin + b[duKey];
      const bVMin = b[vAxis];
      const bVMax = bVMin + b[dvKey];

      let bestMinGap = Infinity;
      let deltaMin = 0;
      let bestMaxGap = Infinity;
      let deltaMax = 0;

      for (const { box: p, moveMin, moveMax } of panelMoves.values()) {
        // Require positive 2D contact/projected overlap in the two perpendicular axes
        const ovU = Math.min(bUMax, p[uAxis] + p[duKey]) - Math.max(bUMin, p[uAxis]);
        const ovV = Math.min(bVMax, p[vAxis] + p[dvKey]) - Math.max(bVMin, p[vAxis]);
        if (ovU <= EPS || ovV <= EPS) continue;

        const pMin = p[axis];
        const pMax = pMin + p[dKey];

        // Does b's low end (bMin) butt against p's high face (pMax)?
        if (Math.abs(moveMax) > 1e-4) {
          const gap = bMin - pMax;
          if (gap >= -EPS && gap <= clearanceTol && Math.abs(gap) < bestMinGap) {
            bestMinGap = Math.abs(gap);
            deltaMin = moveMax;
          }
        }

        // Does b's high end (bMax) butt against p's low face (pMin)?
        if (Math.abs(moveMin) > 1e-4) {
          const gap = pMin - bMax;
          if (gap >= -EPS && gap <= clearanceTol && Math.abs(gap) < bestMaxGap) {
            bestMaxGap = Math.abs(gap);
            deltaMax = moveMin;
          }
        }
      }

      if (Math.abs(deltaMin) < 1e-4 && Math.abs(deltaMax) < 1e-4) continue;

      const role = b.axisRole[axis];
      const canExtrude = role === 'L' || (role === 'W' && b.stockType === 'sheet');

      if (canExtrude) {
        const dimDelta = deltaMax - deltaMin;
        if (Math.abs(deltaMin) > 1e-4) {
          getShift(b.instanceId)[axis] += deltaMin;
        }
        if (Math.abs(dimDelta) > 1e-4) {
          const key = `${b.partId}:${role}`;
          const prev = partDimDeltas.get(key);
          if (prev === undefined || Math.abs(dimDelta) > Math.abs(prev)) {
            partDimDeltas.set(key, dimDelta);
          }
        }
      } else {
        // Non-extrudable along this axis (e.g. lumber width or another stock's thickness): shift to stay flush
        if (Math.abs(deltaMin) > 1e-4 && Math.abs(deltaMax) < 1e-4) {
          getShift(b.instanceId)[axis] += deltaMin;
        } else if (Math.abs(deltaMax) > 1e-4 && Math.abs(deltaMin) < 1e-4) {
          getShift(b.instanceId)[axis] += deltaMax;
        }
      }
    }
  }

  // 3. Apply stock thickness, part dimension adjustments, and 3D placement shifts atomically
  stock.thickness = newThicknessMm;

  const adjustedPartIds = new Set();
  for (const [key, dimDelta] of partDimDeltas.entries()) {
    const [partId, role] = key.split(':');
    const part = partMap.get(partId);
    if (!part) continue;
    const field = role === 'L' ? 'length' : 'width';
    const nextVal = round6(Math.max(minDimMm, Number(part[field]) + dimDelta));
    if (Math.abs(nextVal - Number(part[field])) > 1e-4) {
      part[field] = nextVal;
      adjustedPartIds.add(partId);
    }
  }

  let movedInstances = 0;
  for (const [instanceId, shift] of posShifts.entries()) {
    const pl = placements[instanceId];
    if (!pl) continue;
    let moved = false;
    for (const axis of axes) {
      if (Math.abs(shift[axis]) > 1e-4) {
        pl[axis] = round6((Number(pl[axis]) || 0) + shift[axis]);
        moved = true;
      }
    }
    if (moved) movedInstances++;
  }

  return {
    adjustedParts: adjustedPartIds.size,
    movedInstances,
    deltaT,
  };
}
