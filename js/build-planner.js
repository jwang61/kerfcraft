/**
 * build-planner.js — Home vs. Public Workshop build scheduler, tool gating,
 * overnight glue-up splitting, and piece transport planner for KerfCraft.
 *
 * Pure zero-dependency ES module (safe in browser and Node ESM).
 */

export const TOOL_CATALOG = [
  { id: 'glue_clamps',    label: 'Glue & Clamps',           icon: '🧴', category: 'assembly' },
  { id: 'fasteners',      label: 'Fasteners & Screws',      icon: '🔩', category: 'assembly' },
  { id: 'drill',          label: 'Cordless Drill / Driver', icon: '🔋', category: 'hand' },
  { id: 'pull_saw',       label: 'Pull Saw',                icon: '🪚', category: 'hand' },
  { id: 'orbital_sander', label: 'Orbital Sander + Vac',    icon: '💨', category: 'finish' },
  { id: 'hand_finish',    label: 'Hand Finishing',          icon: '🖌️', category: 'finish' },
  { id: 'router',         label: 'Router (Trim / Workshop)',icon: '🌀', category: 'machine' },
  { id: 'table_saw',      label: 'Table Saw',               icon: '📐', category: 'machine' },
  { id: 'jointer_planer', label: 'Jointer & Planer',        icon: '📏', category: 'machine' },
  { id: 'miter_saw',      label: 'Miter Saw',               icon: '📐', category: 'machine' },
  { id: 'drill_press',    label: 'Drill Press',             icon: '⚙️', category: 'machine' },
  { id: 'bandsaw',        label: 'Bandsaw',                 icon: '🪵', category: 'machine' },
];

export const TOOL_BY_ID = new Map(TOOL_CATALOG.map((t) => [t.id, t]));

export const PHASES = [
  { id: 'prep',     label: 'Prep',     icon: '📋' },
  { id: 'milling',  label: 'Milling',  icon: '📏' },
  { id: 'cutting',  label: 'Cutting',  icon: '🪚' },
  { id: 'joinery',  label: 'Joinery',  icon: '🧩' },
  { id: 'sanding',  label: 'Sanding',  icon: '💨' },
  { id: 'glueup',   label: 'Glue-Up',  icon: '🧴' },
  { id: 'assembly', label: 'Assembly', icon: '🔩' },
  { id: 'finish',   label: 'Finish',   icon: '🖌️' },
  { id: 'install',  label: 'Install',  icon: '🏠' },
];

export const PHASE_BY_ID = new Map(PHASES.map((p) => [p.id, p]));

export const SHOPPING_CATEGORIES = [
  { id: 'hardware',    label: 'Brackets & Hardware',  icon: '🧰' },
  { id: 'fasteners',   label: 'Fasteners & Screws',   icon: '🔩' },
  { id: 'tape',        label: 'Tape & Cushioning',    icon: '📏' },
  { id: 'mounting',    label: 'Wall / Mounting',      icon: '🪝' },
  { id: 'bits',        label: 'Bits & Drill Prep',    icon: '⚙️' },
  { id: 'consumables', label: 'Glue, Sanding & Finish', icon: '🧴' },
];

export const SHOPPING_CAT_BY_ID = new Map(SHOPPING_CATEGORIES.map((c) => [c.id, c]));

export function inferHardwareCategory(name = '') {
  const s = String(name);
  if (/glazing|foam tape|cushion|felt pad|edge band/i.test(s)) return 'tape';
  if (/d-ring|french cleat|anchor|snap toggle|hanger|wall|mount/i.test(s)) return 'mounting';
  if (/bit|countersink|drill|forstner|blade|edge guide/i.test(s)) return 'bits';
  if (/screw|dowel|bolt|nut|washer|pin|nail|fastener|plug/i.test(s)) return 'fasteners';
  if (/brace|bracket|clip|hinge|slide|knob|pull|glide/i.test(s)) return 'hardware';
  return 'consumables';
}

export function normalizeHardwareItem(item) {
  if (typeof item === 'string') {
    const clean = item.trim();
    if (!clean) return null;
    return {
      id: makeId('hw'),
      name: clean,
      qty: '',
      category: inferHardwareCategory(clean),
      note: '',
      checked: false,
    };
  }
  if (!item || typeof item !== 'object') return null;
  const name = String(item.name || item.text || '').trim();
  if (!name) return null;
  const cat = SHOPPING_CAT_BY_ID.has(item.category) ? item.category : inferHardwareCategory(name);
  return {
    id: String(item.id || makeId('hw')),
    name,
    qty: String(item.qty || '').trim(),
    category: cat,
    note: String(item.note || '').trim(),
    checked: Boolean(item.checked),
    ...(item.userAdded ? { userAdded: true } : {}),
  };
}

const REFERENCE_RE = /reference|do not cut|mirror|glass/i;
const HOME_ORIGIN_RE = /existing|milled|remnant|reference|glass|mirror/i;

function makeId(prefix = 'bp') {
  return `${prefix}_${Math.random().toString(36).slice(2, 8)}${Date.now().toString(36).slice(-4)}`;
}

export function createDefaultToolProfile() {
  return {
    home: {
      glue_clamps: true,
      fasteners: true,
      drill: true,
      pull_saw: true,
      orbital_sander: true,
      hand_finish: true,
      trim_router: false, // considering purchasing trim router
    },
    workshop: {
      table_saw: true,       // preferred over tracksaw for long cuts
      jointer_planer: true,
      miter_saw: true,
      drill_press: true,
      bandsaw: true,
      router: false,         // not yet router certified
      glue_clamps: true,     // overnight gluing allowed
      drill: true,
      fasteners: true,
      orbital_sander: true,
      pull_saw: true,
      hand_finish: false,
    },
    rules: {
      noSiteStorage: true,
      overnightGlueAllowed: true,
      preferTableSawOverTracksaw: true,
      preferHomeWhenPossible: true,
    },
  };
}

export function normalizeToolProfile(raw) {
  const def = createDefaultToolProfile();
  if (!raw || typeof raw !== 'object') return def;

  const home = { ...def.home };
  if (raw.home && typeof raw.home === 'object') {
    for (const k of Object.keys(home)) {
      if (typeof raw.home[k] === 'boolean') home[k] = raw.home[k];
    }
  }

  const workshop = { ...def.workshop };
  if (raw.workshop && typeof raw.workshop === 'object') {
    for (const k of Object.keys(workshop)) {
      if (typeof raw.workshop[k] === 'boolean') workshop[k] = raw.workshop[k];
    }
  }

  const rules = { ...def.rules };
  if (raw.rules && typeof raw.rules === 'object') {
    for (const k of Object.keys(rules)) {
      if (typeof raw.rules[k] === 'boolean') rules[k] = raw.rules[k];
    }
  }

  return { home, workshop, rules };
}

export function isToolAvailableAt(toolId, location, profile) {
  const p = normalizeToolProfile(profile);
  if (location === 'home') {
    return toolId === 'router' ? Boolean(p.home.trim_router) : Boolean(p.home[toolId]);
  }
  if (location === 'workshop') {
    return toolId === 'router' ? Boolean(p.workshop.router) : Boolean(p.workshop[toolId]);
  }
  return false;
}

export function formatToolName(toolId) {
  return TOOL_BY_ID.get(toolId)?.label || toolId;
}

/**
 * Determine whether a step can run at home, workshop, both, or is blocked by missing tools.
 */
export function evaluateStepEligibility(step, toolProfile, context = {}) {
  const profile = normalizeToolProfile(toolProfile);
  const req = Array.isArray(step?.requiredTools) ? step.requiredTools.filter(Boolean) : [];
  const missingHomeTools = req.filter((t) => !isToolAvailableAt(t, 'home', profile));
  const missingWorkshopTools = req.filter((t) => !isToolAvailableAt(t, 'workshop', profile));
  const canHome = missingHomeTools.length === 0;
  const canWorkshop = missingWorkshopTools.length === 0;

  if (!canHome && !canWorkshop) {
    const needsRouter = req.includes('router');
    const missingBoth = req.filter(
      (t) => !isToolAvailableAt(t, 'home', profile) && !isToolAvailableAt(t, 'workshop', profile)
    );
    let blockReason;
    if (needsRouter && missingBoth.length === 1) {
      blockReason = 'Needs Router — enable Home Trim Router or Workshop Router Certification';
    } else if (missingBoth.length > 0) {
      blockReason = `Missing tool(s) at both locations: ${missingBoth.map(formatToolName).join(', ')}`;
    } else {
      blockReason = `Tool split required — Home lacks ${missingHomeTools.map(formatToolName).join(', ')}; Workshop lacks ${missingWorkshopTools.map(formatToolName).join(', ')}`;
    }
    return {
      canHome,
      canWorkshop,
      missingHomeTools,
      missingWorkshopTools,
      blocked: true,
      warning: null,
      resolvedLocation: 'blocked',
      blockReason,
    };
  }

  const pref = step?.locationPref || 'auto';
  let resolvedLocation = 'home';
  let warning = null;

  if (pref === 'home') {
    if (canHome) {
      resolvedLocation = 'home';
    } else {
      resolvedLocation = 'workshop';
      warning = `Assigned to Workshop — Home lacks ${missingHomeTools.map(formatToolName).join(', ')}`;
    }
  } else if (pref === 'workshop') {
    if (canWorkshop) {
      resolvedLocation = 'workshop';
    } else {
      resolvedLocation = 'home';
      warning = `Assigned to Home — Workshop lacks ${missingWorkshopTools.map(formatToolName).join(', ')}`;
    }
  } else {
    // 'auto'
    if (canHome && !canWorkshop) {
      resolvedLocation = 'home';
    } else if (canWorkshop && !canHome) {
      resolvedLocation = 'workshop';
    } else {
      // Both locations capable
      const bridgeWorkshop = Boolean(
        step?.overnightCure &&
        profile.rules.overnightGlueAllowed &&
        context.bridgeOvernightAtWorkshop
      );
      if (bridgeWorkshop) {
        resolvedLocation = 'workshop';
      } else {
        resolvedLocation = profile.rules.preferHomeWhenPossible ? 'home' : 'workshop';
      }
    }
  }

  return {
    canHome,
    canWorkshop,
    missingHomeTools,
    missingWorkshopTools,
    blocked: false,
    warning,
    resolvedLocation,
    blockReason: null,
  };
}

export function isReferencePart(part, stock) {
  const stockRef = stock && Number(stock.cost) === 0 && REFERENCE_RE.test(String(stock.name || ''));
  const combined = `${stock?.name || ''} ${part?.name || ''}`;
  return Boolean(stockRef || (stock && Number(stock.cost) === 0 && REFERENCE_RE.test(combined)));
}

export function inferStockOrigin(stock) {
  const name = String(stock?.name || '');
  if (HOME_ORIGIN_RE.test(name)) return 'home';
  return 'workshop';
}

export function normalizeBuildPlan(raw, project = null) {
  if (!raw || typeof raw !== 'object') return null;
  const stockOrigin = {};
  if (raw.stockOrigin && typeof raw.stockOrigin === 'object') {
    for (const [k, v] of Object.entries(raw.stockOrigin)) {
      stockOrigin[k] = v === 'home' ? 'home' : 'workshop';
    }
  }
  if (project && Array.isArray(project.stocks)) {
    for (const stk of project.stocks) {
      if (!stockOrigin[stk.id]) stockOrigin[stk.id] = inferStockOrigin(stk);
    }
  }

  const steps = Array.isArray(raw.steps)
    ? raw.steps.map((s) => ({
        id: String(s.id || makeId('step')),
        title: String(s.title || 'Untitled Step'),
        phase: PHASE_BY_ID.has(s.phase) ? s.phase : 'assembly',
        locationPref: s.locationPref === 'home' || s.locationPref === 'workshop' ? s.locationPref : 'auto',
        requiredTools: Array.isArray(s.requiredTools) ? s.requiredTools.filter((t) => TOOL_BY_ID.has(t)) : [],
        dependsOn: Array.isArray(s.dependsOn) ? s.dependsOn.map(String) : [],
        partIds: Array.isArray(s.partIds) ? s.partIds.map(String) : [],
        carryItems: Array.isArray(s.carryItems) ? s.carryItems.map(String).filter(Boolean) : [],
        overnightCure: Boolean(s.overnightCure),
        createsAssembly: s.createsAssembly ? String(s.createsAssembly).trim() : '',
        notes: String(s.notes || ''),
        routerFallbackNote: String(s.routerFallbackNote || ''),
        done: Boolean(s.done),
        ...(s.userAdded ? { userAdded: true } : {}),
      }))
    : [];

  const packedItems = raw.packedItems && typeof raw.packedItems === 'object' ? { ...raw.packedItems } : {};
  const hardware = Array.isArray(raw.hardware)
    ? raw.hardware.map(normalizeHardwareItem).filter(Boolean)
    : [];

  return {
    version: 1,
    stockOrigin,
    hardware,
    steps,
    packedItems,
  };
}

/**
 * Create an empty buildPlan shell for manual entry or kerfcraft-assembly import.
 */
export function createEmptyBuildPlan(project) {
  const stocks = Array.isArray(project?.stocks) ? project.stocks : [];
  const stockOrigin = {};
  for (const stk of stocks) {
    stockOrigin[stk.id] = inferStockOrigin(stk);
  }
  return {
    version: 1,
    stockOrigin,
    hardware: [],
    steps: [],
    packedItems: {},
  };
}

function getPartMaxDim(part, stock) {
  const L = Number(part?.length) || 0;
  const W = Number(part?.width) || Number(stock?.width) || 0;
  return Math.max(L, W);
}

function buildTransportManifest(session, ctx) {
  const {
    project,
    stockById,
    partById,
    stockOrigin,
    pieceState,
    subassemblies,
    allRemainingByPart,
    nextVisitNumberByItem,
    noSiteStorage,
    overnightGlueAllowed,
  } = ctx;

  const sessionSteps = session.steps;
  const neededIds = new Set();
  const carrySet = new Set();
  const overnightProduced = [];

  for (const s of sessionSteps) {
    for (const pid of s.partIds || []) neededIds.add(pid);
    for (const ci of s.carryItems || []) {
      const clean = String(ci || '').trim();
      if (clean) carrySet.add(clean);
    }
    if (s.overnightCure && overnightGlueAllowed && s.createsAssembly) {
      overnightProduced.push(s.createsAssembly);
    }
  }

  // Filter out parts that have already been merged into an active subassembly
  // ONLY if the subassembly itself is tracked; otherwise include referenced parts
  const bringFromHome = [];
  const onSiteOrPickup = [];
  const bringHomeAfter = [];
  const seenStocksPickup = new Set();
  const producedSet = new Set(overnightProduced);

  const makePartEntry = (pid, extra = {}) => {
    const p = partById.get(pid);
    if (!p) return null;
    const stk = stockById.get(p.stockId);
    const widthMm = stk?.type === 'sheet' ? (Number(p.width) || 0) : (Number(stk?.width) || Number(p.width) || 0);
    const thicknessMm = Number(stk?.thickness) || 0;
    return {
      id: pid,
      name: p.name,
      qty: Number(p.qty) || 1,
      lengthMm: Number(p.length) || 0,
      widthMm,
      thicknessMm,
      maxDimMm: getPartMaxDim(p, stk),
      colorIndex: p.colorIndex ?? 0,
      stockId: p.stockId,
      stockName: stk?.name || 'Material',
      isSubassembly: false,
      isReference: isReferencePart(p, stk),
      ...extra,
    };
  };

  for (const pid of neededIds) {
    const p = partById.get(pid);
    if (!p) continue;
    const stk = stockById.get(p.stockId);
    const st = pieceState.get(pid) || (stockOrigin[p.stockId] === 'home' ? 'home' : 'workshop_buy');

    if (st === 'home') {
      const entry = makePartEntry(pid);
      if (entry) {
        bringFromHome.push(entry);
        // Only bring back if not merged into an overnight subassembly kept on the shop rack
        if (noSiteStorage && producedSet.size === 0) {
          bringHomeAfter.push(entry);
        }
      }
    } else if (st === 'workshop_overnight') {
      const entry = makePartEntry(pid, { reason: 'overnight_pickup' });
      if (entry) {
        onSiteOrPickup.push(entry);
        if (noSiteStorage && producedSet.size === 0) {
          bringHomeAfter.push(entry);
        }
      }
    } else {
      // 'workshop_buy' — first time touching this stock at workshop
      if (!seenStocksPickup.has(p.stockId) && stk) {
        seenStocksPickup.add(p.stockId);
        onSiteOrPickup.push({
          id: `stk:${stk.id}`,
          name: `${stk.name} (Stock)`,
          qty: 1,
          lengthMm: Number(stk.length) || 0,
          widthMm: Number(stk.width) || 0,
          thicknessMm: Number(stk.thickness) || 0,
          maxDimMm: Math.max(Number(stk.length) || 0, Number(stk.width) || 0),
          colorIndex: p.colorIndex ?? 0,
          stockId: stk.id,
          stockName: stk.name,
          isSubassembly: false,
          isStock: true,
          reason: 'buy_at_shop',
        });
      }
      const entry = makePartEntry(pid, { reason: 'cut_from_shop_stock' });
      if (entry && noSiteStorage && producedSet.size === 0) {
        bringHomeAfter.push(entry);
      }
    }
  }

  // Also include any previously left overnight subassemblies if referenced or active at workshop
  for (const [subName, sub] of subassemblies.entries()) {
    if (sub.location === 'workshop_overnight') {
      const subEntry = {
        id: `sub:${subName}`,
        name: `${subName} (Subassembly)`,
        qty: 1,
        lengthMm: sub.maxDimMm || 0,
        widthMm: 0,
        thicknessMm: 0,
        maxDimMm: sub.maxDimMm || 0,
        colorIndex: 1,
        isSubassembly: true,
        reason: 'overnight_pickup',
      };
      onSiteOrPickup.push(subEntry);
      if (noSiteStorage && !producedSet.has(subName)) {
        bringHomeAfter.push(subEntry);
      }
    }
  }

  // If this visit produced an overnight subassembly, list it in leaveOvernight
  const leaveOvernight = [];
  if (overnightProduced.length > 0) {
    let maxSubDim = 0;
    for (const pid of neededIds) {
      const p = partById.get(pid);
      if (!p) continue;
      maxSubDim = Math.max(maxSubDim, getPartMaxDim(p, stockById.get(p.stockId)));
    }
    for (const subName of overnightProduced) {
      leaveOvernight.push({
        id: `sub:${subName}`,
        name: subName,
        maxDimMm: maxSubDim,
        isSubassembly: true,
      });
    }
  }

  // Leave at Home: all other parts not needed in this visit
  const leaveAtHome = [];
  for (const p of project.parts || []) {
    if (neededIds.has(p.id)) continue;
    const stk = stockById.get(p.stockId);
    const st = pieceState.get(p.id) || (stockOrigin[p.stockId] === 'home' ? 'home' : 'workshop_buy');
    if (st === 'workshop_overnight') continue; // currently on shop glue rack, not at home
    let reason = 'Not needed this visit';
    if (isReferencePart(p, stk)) {
      reason = 'Reference insert — Home install only';
    } else if (!allRemainingByPart.has(p.id)) {
      reason = 'No remaining steps';
    } else {
      const nextVisit = nextVisitNumberByItem.get(p.id);
      if (nextVisit && nextVisit > session.workshopVisitIndex) {
        reason = `Needed in Workshop Visit #${nextVisit}`;
      } else {
        reason = 'Home assembly/finishing only';
      }
    }
    const entry = makePartEntry(p.id, { reason });
    if (entry) leaveAtHome.push(entry);
  }

  const maxLengthMm = bringFromHome.reduce((m, it) => Math.max(m, it.maxDimMm || 0), 0);

  return {
    bringFromHome,
    carryItems: [...carrySet],
    onSiteOrPickup,
    leaveAtHome,
    bringHomeAfter,
    leaveOvernight,
    maxLengthMm,
  };
}

/**
 * Compute an ordered, dependency-respecting schedule of Home & Workshop sessions,
 * plus blocked steps and per-visit transport manifests.
 */
export function computeBuildSchedule(project, toolProfile, options = {}) {
  const profile = normalizeToolProfile(toolProfile);
  const startLocation = options.startLocation === 'workshop' ? 'workshop' : 'home';
  const plan = normalizeBuildPlan(project?.buildPlan, project);

  const empty = {
    sessions: [],
    completedSteps: [],
    blockedSteps: [],
    summary: {
      totalSteps: 0,
      doneSteps: 0,
      remainingSteps: 0,
      blockedCount: 0,
      workshopVisitsCount: 0,
      nextVisitLoadCount: 0,
      nextVisitMaxLengthMm: 0,
    },
    hasCycleWarning: false,
  };

  if (!plan || plan.steps.length === 0) return empty;

  const stockById = new Map((project.stocks || []).map((s) => [s.id, s]));
  const partById = new Map((project.parts || []).map((p) => [p.id, p]));
  const stepById = new Map(plan.steps.map((s) => [s.id, s]));

  // Build dependents map (only for valid step IDs)
  const dependents = new Map(plan.steps.map((s) => [s.id, []]));
  for (const s of plan.steps) {
    for (const depId of s.dependsOn || []) {
      if (stepById.has(depId)) {
        dependents.get(depId).push(s.id);
      }
    }
  }

  const completedSteps = plan.steps.filter((s) => s.done);
  const doneIds = new Set(completedSteps.map((s) => s.id));
  const pendingSteps = plan.steps.filter((s) => !s.done);

  // Pre-evaluate eligibility (including overnight bridge check)
  const prelimElig = new Map();
  for (const s of pendingSteps) {
    prelimElig.set(s.id, evaluateStepEligibility(s, profile));
  }

  const eligById = new Map();
  for (const s of pendingSteps) {
    const pre = prelimElig.get(s.id);
    if (s.overnightCure && pre.canHome && pre.canWorkshop && (s.locationPref || 'auto') === 'auto') {
      const hasWorkshopOnlyDep = (s.dependsOn || []).some((did) => {
        const de = prelimElig.get(did);
        return de && !de.canHome && de.canWorkshop;
      });
      const hasWorkshopOnlyChild = (dependents.get(s.id) || []).some((cid) => {
        const ce = prelimElig.get(cid);
        return ce && !ce.canHome && ce.canWorkshop;
      });
      if (hasWorkshopOnlyDep && hasWorkshopOnlyChild) {
        eligById.set(s.id, evaluateStepEligibility(s, profile, { bridgeOvernightAtWorkshop: true }));
        continue;
      }
    }
    eligById.set(s.id, pre);
  }

  // Propagate blocked_tool -> blocked_dep across non-done steps
  const blockedReasonMap = new Map();
  const blockedKindMap = new Map();
  const blockedByMap = new Map();
  const queue = [];

  for (const s of pendingSteps) {
    const el = eligById.get(s.id);
    if (el.blocked) {
      blockedKindMap.set(s.id, 'blocked_tool');
      blockedReasonMap.set(s.id, el.blockReason);
      blockedByMap.set(s.id, []);
      queue.push(s.id);
    }
  }

  while (queue.length > 0) {
    const curId = queue.shift();
    for (const childId of dependents.get(curId) || []) {
      if (doneIds.has(childId) || blockedKindMap.has(childId)) continue;
      const curTitle = stepById.get(curId)?.title || 'prerequisite step';
      blockedKindMap.set(childId, 'blocked_dep');
      blockedReasonMap.set(childId, `Waiting on blocked step: "${curTitle}"`);
      blockedByMap.set(childId, [curId]);
      queue.push(childId);
    }
  }

  const blockedSteps = [];
  const schedulableIds = new Set();
  for (const s of pendingSteps) {
    if (blockedKindMap.has(s.id)) {
      blockedSteps.push({
        ...s,
        eligibility: eligById.get(s.id),
        blockKind: blockedKindMap.get(s.id),
        blockReason: blockedReasonMap.get(s.id),
        blockedByIds: blockedByMap.get(s.id) || [],
      });
    } else {
      schedulableIds.add(s.id);
    }
  }

  // Order index for deterministic tie-breaking
  const orderIndex = new Map(plan.steps.map((s, i) => [s.id, i]));
  const scheduled = new Set(doneIds);
  const rawSessions = [];
  let currentLoc = startLocation;
  let hasCycleWarning = false;

  const isReady = (step, sessionScheduled = null) => {
    for (const depId of step.dependsOn || []) {
      if (!stepById.has(depId)) continue;
      if (!scheduled.has(depId)) return false;
      // Enforce overnight cure boundary: if dep was cured overnight inside THIS same workshop session, hold for next session!
      if (sessionScheduled && sessionScheduled.has(depId)) {
        const depStep = stepById.get(depId);
        if (depStep?.overnightCure && currentLoc === 'workshop' && profile.rules.overnightGlueAllowed) {
          return false;
        }
      }
    }
    return true;
  };

  let safetyCounter = 0;
  const maxIter = pendingSteps.length * 4 + 10;

  while (schedulableIds.size > 0 && safetyCounter++ < maxIter) {
    const readyAtLoc = (loc, sessionScheduled) => {
      const out = [];
      for (const id of schedulableIds) {
        const st = stepById.get(id);
        const el = eligById.get(id);
        if (el.resolvedLocation !== loc) continue;
        if (isReady(st, sessionScheduled)) out.push(st);
      }
      out.sort((a, b) => (orderIndex.get(a.id) ?? 0) - (orderIndex.get(b.id) ?? 0));
      return out;
    };

    // If no ready step at currentLoc, check other location
    let batchCheck = readyAtLoc(currentLoc, null);
    if (batchCheck.length === 0) {
      const otherLoc = currentLoc === 'home' ? 'workshop' : 'home';
      const otherReady = readyAtLoc(otherLoc, null);
      if (otherReady.length > 0) {
        currentLoc = otherLoc;
      } else {
        // Cycle detected among remaining schedulable steps
        hasCycleWarning = true;
        const remaining = [...schedulableIds]
          .map((id) => stepById.get(id))
          .sort((a, b) => (orderIndex.get(a.id) ?? 0) - (orderIndex.get(b.id) ?? 0));
        const forced = remaining[0];
        const forcedEl = eligById.get(forced.id);
        const forcedLoc = forcedEl.resolvedLocation === 'workshop' ? 'workshop' : 'home';
        rawSessions.push({
          location: forcedLoc,
          steps: [{ ...forced, eligibility: forcedEl, cycleForced: true }],
          hasOvernightBoundary: Boolean(forced.overnightCure && forcedLoc === 'workshop' && profile.rules.overnightGlueAllowed),
        });
        scheduled.add(forced.id);
        schedulableIds.delete(forced.id);
        currentLoc = forcedLoc;
        continue;
      }
    }

    // Greedily fill this session with all ready steps for currentLoc
    const sessionSteps = [];
    const sessionScheduled = new Set();
    let madeProgress = true;
    while (madeProgress) {
      madeProgress = false;
      const candidates = readyAtLoc(currentLoc, sessionScheduled);
      if (candidates.length === 0) break;
      const next = candidates[0];
      sessionSteps.push({ ...next, eligibility: eligById.get(next.id) });
      scheduled.add(next.id);
      sessionScheduled.add(next.id);
      schedulableIds.delete(next.id);
      madeProgress = true;
    }

    const hasOvernightBoundary =
      currentLoc === 'workshop' &&
      profile.rules.overnightGlueAllowed &&
      sessionSteps.some((s) => s.overnightCure);

    rawSessions.push({
      location: currentLoc,
      steps: sessionSteps,
      hasOvernightBoundary,
    });

    // Advance location if remaining steps exist; for overnight workshop glue-up, start a NEW workshop session if workshop steps are next
    if (hasOvernightBoundary) {
      const nextWorkshopReady = [...schedulableIds].some((id) => {
        const st = stepById.get(id);
        return eligById.get(id).resolvedLocation === 'workshop' && isReady(st, null);
      });
      currentLoc = nextWorkshopReady ? 'workshop' : (currentLoc === 'home' ? 'workshop' : 'home');
    } else {
      currentLoc = currentLoc === 'home' ? 'workshop' : 'home';
    }
  }

  // Label sessions and compute which future workshop visit each part appears in
  let homeCounter = 0;
  let workshopCounter = 0;
  const allRemainingByPart = new Set();
  const nextVisitNumberByItem = new Map();

  const sessions = rawSessions.map((rs, idx) => {
    const isWs = rs.location === 'workshop';
    const visitIdx = isWs ? ++workshopCounter : ++homeCounter;
    const title = isWs
      ? `Workshop Visit #${visitIdx}`
      : (visitIdx === 1 && idx === 0 ? 'Home Prep' : `Home Session #${visitIdx}`);

    for (const s of rs.steps) {
      for (const pid of s.partIds || []) {
        allRemainingByPart.add(pid);
        if (isWs && !nextVisitNumberByItem.has(pid)) {
          nextVisitNumberByItem.set(pid, visitIdx);
        }
      }
    }

    return {
      id: `sess_${rs.location}_${visitIdx}`,
      index: idx,
      location: rs.location,
      workshopVisitIndex: isWs ? visitIdx : null,
      homeSessionIndex: !isWs ? visitIdx : null,
      title,
      hasOvernightBoundary: rs.hasOvernightBoundary,
      steps: rs.steps,
      transport: null,
    };
  });

  // Track piece location state across sessions to generate accurate transport manifests
  const pieceState = new Map();
  for (const p of project.parts || []) {
    const origin = plan.stockOrigin[p.stockId] || inferStockOrigin(stockById.get(p.stockId));
    pieceState.set(p.id, origin === 'home' ? 'home' : 'workshop_buy');
  }
  // If any completed step touched a workshop_buy part, assume user brought it home (when noSiteStorage)
  for (const s of completedSteps) {
    for (const pid of s.partIds || []) {
      if (pieceState.get(pid) === 'workshop_buy' && profile.rules.noSiteStorage) {
        pieceState.set(pid, 'home');
      }
    }
  }

  const subassemblies = new Map();

  for (const sess of sessions) {
    if (sess.location === 'workshop') {
      sess.transport = buildTransportManifest(sess, {
        project,
        stockById,
        partById,
        stockOrigin: plan.stockOrigin,
        pieceState,
        subassemblies,
        allRemainingByPart,
        nextVisitNumberByItem,
        noSiteStorage: profile.rules.noSiteStorage,
        overnightGlueAllowed: profile.rules.overnightGlueAllowed,
      });

      const leftOvernight = sess.transport.leaveOvernight.length > 0;
      const touchedIds = new Set();
      for (const s of sess.steps) {
        for (const pid of s.partIds || []) touchedIds.add(pid);
      }

      if (leftOvernight) {
        for (const sub of sess.transport.leaveOvernight) {
          subassemblies.set(sub.name, { location: 'workshop_overnight', maxDimMm: sub.maxDimMm });
        }
        for (const pid of touchedIds) {
          pieceState.set(pid, 'workshop_overnight');
        }
      } else if (profile.rules.noSiteStorage) {
        // Everything brought or cut comes back home after the visit
        for (const [subName, sub] of subassemblies.entries()) {
          if (sub.location === 'workshop_overnight') sub.location = 'home';
        }
        for (const pid of touchedIds) {
          pieceState.set(pid, 'home');
        }
      }
    } else {
      // Home session: any parts worked at home are at home
      for (const s of sess.steps) {
        for (const pid of s.partIds || []) {
          if (pieceState.get(pid) !== 'workshop_overnight') {
            pieceState.set(pid, 'home');
          }
        }
      }
    }
  }

  const firstWorkshop = sessions.find((s) => s.location === 'workshop') || null;
  const nextVisitLoadCount = firstWorkshop?.transport
    ? firstWorkshop.transport.bringFromHome.length
    : 0;
  const nextVisitMaxLengthMm = firstWorkshop?.transport?.maxLengthMm || 0;

  return {
    sessions,
    completedSteps,
    blockedSteps,
    summary: {
      totalSteps: plan.steps.length,
      doneSteps: completedSteps.length,
      remainingSteps: pendingSteps.length,
      blockedCount: blockedSteps.length,
      workshopVisitsCount: workshopCounter,
      nextVisitLoadCount,
      nextVisitMaxLengthMm,
    },
    hasCycleWarning,
  };
}

/**
 * Combine the next upcoming Workshop Visit across multiple selected projects into
 * one unified packing & task manifest.
 */
export function computeCombinedWorkshopTrip(projects, selectedProjectIds, toolProfile) {
  const selectedSet = new Set(selectedProjectIds || []);
  const bringFromHome = [];
  const carryItems = [];
  const onSiteOrPickup = [];
  const leaveAtHome = [];
  const bringHomeAfter = [];
  const leaveOvernight = [];
  const stepsByProject = [];
  const carrySeen = new Set();
  let maxLengthMm = 0;

  for (const proj of projects || []) {
    if (!selectedSet.has(proj.id)) continue;
    const sched = computeBuildSchedule(proj, toolProfile, { startLocation: 'workshop' });
    const nextWs = sched.sessions.find((s) => s.location === 'workshop');
    if (!nextWs || !nextWs.transport) continue;

    stepsByProject.push({
      projectId: proj.id,
      projectName: proj.name,
      sessionId: nextWs.id,
      visitTitle: nextWs.title,
      steps: nextWs.steps,
      hasOvernightBoundary: nextWs.hasOvernightBoundary,
    });

    const t = nextWs.transport;
    for (const item of t.bringFromHome) {
      bringFromHome.push({ ...item, projectId: proj.id, projectName: proj.name, sessionId: nextWs.id });
      maxLengthMm = Math.max(maxLengthMm, item.maxDimMm || 0);
    }
    for (const ci of t.carryItems) {
      const key = ci.toLowerCase();
      if (!carrySeen.has(key)) {
        carrySeen.add(key);
        carryItems.push(ci);
      }
    }
    for (const item of t.onSiteOrPickup) {
      onSiteOrPickup.push({ ...item, projectId: proj.id, projectName: proj.name, sessionId: nextWs.id });
    }
    for (const item of t.leaveAtHome) {
      leaveAtHome.push({ ...item, projectId: proj.id, projectName: proj.name, sessionId: nextWs.id });
    }
    for (const item of t.bringHomeAfter) {
      bringHomeAfter.push({ ...item, projectId: proj.id, projectName: proj.name, sessionId: nextWs.id });
    }
    for (const item of t.leaveOvernight) {
      leaveOvernight.push({ ...item, projectId: proj.id, projectName: proj.name, sessionId: nextWs.id });
    }
  }

  return {
    stepsByProject,
    bringFromHome,
    carryItems,
    onSiteOrPickup,
    leaveAtHome,
    bringHomeAfter,
    leaveOvernight,
    maxLengthMm,
  };
}

/**
 * Compile an interactive two-location checklist across multiple selected projects:
 * - Next ready Workshop Visit (steps + unified packing/transport manifest)
 * - Next ready Home Session (steps you can knock out at home right now)
 * - Blocked steps across projects
 * - Completed steps across projects
 */
export function computeCombinedBuildPlan(projects, selectedProjectIds, toolProfile) {
  const selectedSet = new Set(selectedProjectIds || []);
  const workshop = computeCombinedWorkshopTrip(projects, selectedProjectIds, toolProfile);
  const homeGroups = [];
  const blockedSteps = [];
  const completedSteps = [];
  const shoppingList = [];

  let totalWorkshopSteps = 0;
  let totalHomeSteps = 0;
  let totalBlockedSteps = 0;
  let totalDoneSteps = 0;
  let totalSteps = 0;
  let totalShoppingItems = 0;
  let checkedShoppingItems = 0;

  for (const g of workshop.stepsByProject) {
    totalWorkshopSteps += g.steps.length;
  }

  for (const proj of projects || []) {
    if (!selectedSet.has(proj.id)) continue;
    const schedHome = computeBuildSchedule(proj, toolProfile, { startLocation: 'home' });
    totalSteps += schedHome.summary.totalSteps;
    totalDoneSteps += schedHome.summary.doneSteps;

    const nextHome = schedHome.sessions.find((s) => s.location === 'home');
    if (nextHome && nextHome.steps.length > 0) {
      homeGroups.push({
        projectId: proj.id,
        projectName: proj.name,
        sessionId: nextHome.id,
        sessionTitle: nextHome.title,
        steps: nextHome.steps,
      });
      totalHomeSteps += nextHome.steps.length;
    }

    for (const st of schedHome.blockedSteps) {
      blockedSteps.push({
        ...st,
        projectId: proj.id,
        projectName: proj.name,
      });
      totalBlockedSteps++;
    }

    for (const st of schedHome.completedSteps) {
      completedSteps.push({
        ...st,
        projectId: proj.id,
        projectName: proj.name,
      });
    }

    const hwList = Array.isArray(proj.buildPlan?.hardware)
      ? proj.buildPlan.hardware.map(normalizeHardwareItem).filter(Boolean)
      : [];
    for (const hw of hwList) {
      shoppingList.push({
        ...hw,
        projectId: proj.id,
        projectName: proj.name,
      });
      totalShoppingItems++;
      if (hw.checked) checkedShoppingItems++;
    }
  }

  return {
    workshop,
    homeGroups,
    blockedSteps,
    completedSteps,
    shoppingList,
    summary: {
      totalWorkshopSteps,
      totalHomeSteps,
      totalBlockedSteps,
      totalDoneSteps,
      totalSteps,
      totalShoppingItems,
      checkedShoppingItems,
      nextVisitLoadCount: workshop.bringFromHome.length,
      maxLengthMm: workshop.maxLengthMm,
    },
  };
}
