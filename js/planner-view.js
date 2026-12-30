/**
 * planner-view.js — Interactive Build & Trip Planner UI for KerfCraft.
 * Defaults to a Combined multi-project two-location checklist (Workshop vs. Home)
 * with inline quick-add bullets, inline editing, tap-to-complete checkboxes,
 * unified packing/transport manifest, and a single-project timeline view.
 */

import {
  TOOL_CATALOG,
  TOOL_BY_ID,
  PHASES,
  PHASE_BY_ID,
  SHOPPING_CATEGORIES,
  SHOPPING_CAT_BY_ID,
  normalizeHardwareItem,
  generateStarterHardwareList,
  inferHardwareCategory,
  normalizeToolProfile,
  normalizeBuildPlan,
  generateStarterBuildPlan,
  computeBuildSchedule,
  computeCombinedBuildPlan,
  inferStockOrigin,
} from './build-planner.js';
import { PART_PALETTE, uid } from './store.js';

// Module-local UI view state
let plannerFilter = 'combined'; // 'combined' | 'workshop' | 'home' | 'packing' | 'shopping' | 'single'
let startLocation = 'home'; // 'home' | 'workshop' (for single-project timeline)
let showCompleted = false;
let multiSelectedIds = new Set();
let inlineEdit = null; // { kind: 'step' | 'bullet' | 'hw' | 'shared_hw', projectId, id, text, loc, qty, category, note }

function esc(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function shortProjName(name) {
  const s = String(name || '');
  const idx = s.indexOf(' — ');
  return idx > 0 ? s.slice(0, idx) : s;
}

function fmtPartDim(item, proj, fmtDim) {
  if (!item) return '';
  if (item.isSubassembly) {
    return item.maxDimMm > 0 ? `max ~${fmtDim(item.maxDimMm, proj)}` : 'Subassembly';
  }
  if (item.widthMm > 0 && item.lengthMm > 0) {
    return `${fmtDim(item.lengthMm, proj)} × ${fmtDim(item.widthMm, proj)}`;
  }
  if (item.lengthMm > 0) return fmtDim(item.lengthMm, proj);
  return '';
}

function ensurePlan(proj) {
  if (!proj.buildPlan || typeof proj.buildPlan !== 'object') {
    proj.buildPlan = generateStarterBuildPlan(proj);
  } else {
    proj.buildPlan = normalizeBuildPlan(proj.buildPlan, proj);
  }
  return proj.buildPlan;
}

function ensureTripBullets(state) {
  if (!Array.isArray(state.tripBullets)) state.tripBullets = [];
  return state.tripBullets;
}

function ensureHardware(proj) {
  const plan = ensurePlan(proj);
  if (!Array.isArray(plan.hardware)) {
    plan.hardware = [];
  } else {
    plan.hardware = plan.hardware.map((h) => {
      if (typeof h === 'string') return normalizeHardwareItem(h);
      if (h && typeof h === 'object' && h.id && h.name && h.category) return h;
      return normalizeHardwareItem(h);
    }).filter(Boolean);
  }
  return plan.hardware;
}

function ensureSharedShopping(state) {
  if (!Array.isArray(state.shoppingItems)) state.shoppingItems = [];
  state.shoppingItems = state.shoppingItems.map((h) => {
    if (h && typeof h === 'object' && h.id && h.name && h.category) return h;
    return normalizeHardwareItem(h);
  }).filter(Boolean);
  return state.shoppingItems;
}

function renderShoppingQuickAdd(projects, activeProjectId, allowShared = true) {
  const targetOpts = allowShared
    ? [
        `<option value="__shared__">Shared / General</option>`,
        ...(projects || []).map(
          (p) => `<option value="${esc(p.id)}" ${p.id === activeProjectId ? 'selected' : ''}>${esc(p.name)}</option>`
        ),
      ].join('')
    : '';
  return `
    <form class="hw-add-row no-print" id="hw-add-form">
      <input type="text" class="input hw-add-name" id="hw-add-name" placeholder="+ Add hardware, fastener, tape, bit, or glue..." autocomplete="off" />
      <input type="text" class="input hw-add-qty" id="hw-add-qty" placeholder="Qty / pack" autocomplete="off" />
      <select class="select hw-add-cat" id="hw-add-cat" aria-label="Category">
        ${SHOPPING_CATEGORIES.map((c) => `<option value="${c.id}">${c.icon} ${esc(c.label)}</option>`).join('')}
      </select>
      ${allowShared ? `<select class="select quick-add-select" id="hw-add-target" aria-label="Target project">${targetOpts}</select>` : ''}
      <button type="submit" class="btn btn-sm btn-primary">+ Add</button>
    </form>`;
}

function renderHardwareRow(item, opts = {}) {
  const { projectId = null, projectName = '', showProjectTag = false, isShared = false } = opts;
  const isEditing = inlineEdit &&
    ((isShared && inlineEdit.kind === 'shared_hw' && inlineEdit.id === item.id) ||
     (!isShared && inlineEdit.kind === 'hw' && inlineEdit.projectId === projectId && inlineEdit.id === item.id));

  if (isEditing) {
    return `
      <div class="shop-cut-row planner-step-row planner-bullet-row">
        <form class="hw-edit-form" id="hw-edit-form">
          <input type="text" class="input inline-edit-input" id="hw-edit-name" value="${esc(inlineEdit.text)}" required />
          <input type="text" class="input hw-add-qty" id="hw-edit-qty" value="${esc(inlineEdit.qty || '')}" placeholder="Qty / pack" />
          <select class="select hw-add-cat" id="hw-edit-cat" aria-label="Category">
            ${SHOPPING_CATEGORIES.map((c) => `<option value="${c.id}" ${inlineEdit.category === c.id ? 'selected' : ''}>${c.icon} ${esc(c.label)}</option>`).join('')}
          </select>
          <input type="text" class="input hw-edit-note" id="hw-edit-note" value="${esc(inlineEdit.note || '')}" placeholder="Note / clearance warning (optional)" />
          <button type="submit" class="btn btn-sm btn-primary">Save</button>
          <button type="button" class="btn btn-sm" id="btn-inline-cancel">Cancel</button>
        </form>
      </div>`;
  }

  return `
    <div class="shop-cut-row planner-step-row planner-bullet-row hw-row ${item.checked ? 'is-done' : ''}">
      <button type="button" class="shop-check planner-check-btn" ${isShared ? `data-toggle-shared-hw="${esc(item.id)}"` : `data-toggle-hw="${esc(item.id)}" data-proj-id="${esc(projectId)}"`} aria-label="${item.checked ? 'Mark needed' : 'Mark bought / on hand'}">${item.checked ? '✓' : ''}</button>
      <div class="shop-cut-info">
        <div class="planner-step-head">
          <span class="shop-cut-name">${esc(item.name)}</span>
          ${item.qty ? `<span class="pill pill-muted">${esc(item.qty)}</span>` : ''}
          ${showProjectTag ? (isShared ? `<span class="proj-tag proj-tag-shared">Shared</span>` : `<span class="proj-tag" title="${esc(projectName)}">${esc(shortProjName(projectName))}</span>`) : ''}
        </div>
        ${item.note ? `<div class="planner-note">${esc(item.note)}</div>` : ''}
      </div>
      <div class="planner-step-actions no-print">
        <button type="button" class="btn btn-sm btn-icon-sm" ${isShared ? `data-edit-shared-hw="${esc(item.id)}"` : `data-edit-hw="${esc(item.id)}" data-proj-id="${esc(projectId)}"`} title="Edit item">✎</button>
        <button type="button" class="btn btn-sm btn-danger btn-icon-sm" ${isShared ? `data-del-shared-hw="${esc(item.id)}"` : `data-del-hw="${esc(item.id)}" data-proj-id="${esc(projectId)}"`} title="Delete item">✕</button>
      </div>
    </div>`;
}

function renderShoppingCard(items, ctx) {
  const { projects, activeProj, allowShared = true, showProjectTag = false, hasCheckedShared = false } = ctx;
  const total = items.length;
  const bought = items.filter((it) => it.checked).length;

  const grouped = new Map(SHOPPING_CATEGORIES.map((c) => [c.id, []]));
  for (const it of items) {
    const cid = SHOPPING_CAT_BY_ID.has(it.category) ? it.category : 'consumables';
    grouped.get(cid).push(it);
  }

  const groupsHtml = SHOPPING_CATEGORIES.map((cat) => {
    const list = grouped.get(cat.id) || [];
    if (list.length === 0) return '';
    return `
      <div class="hw-group">
        <div class="hw-group-head">${cat.icon} ${esc(cat.label)} <span class="transport-meta">(${list.filter((x) => !x.checked).length} left)</span></div>
        <div class="shop-cut-list" style="padding:4px 0 6px;">
          ${list.map((it) => renderHardwareRow(it, {
            projectId: it.projectId || activeProj?.id,
            projectName: it.projectName || '',
            showProjectTag,
            isShared: Boolean(it.isShared),
          })).join('')}
        </div>
      </div>`;
  }).join('');

  return `
    <section class="card session-card is-shopping">
      <div class="card-header">
        <div style="display:flex; align-items:center; flex-wrap:wrap; gap:8px;">
          <h2 class="card-title">🛒 Hardware &amp; Consumables Shopping List</h2>
          <span class="pill pill-sheet">${bought}/${total} on hand</span>
        </div>
        <div style="display:flex; flex-wrap:wrap; gap:6px;" class="no-print">
          ${hasCheckedShared ? `<button type="button" class="btn btn-sm" id="btn-clear-shared-hw">Clear Checked Shared</button>` : ''}
          <button type="button" class="btn btn-sm" id="btn-regen-hw" title="Generate store-ready list from active project notes &amp; reference parts">↻ Auto-Generate for ${esc(activeProj?.name || 'Project')}</button>
        </div>
      </div>
      <div class="quick-add-wrap">
        ${renderShoppingQuickAdd(projects, activeProj?.id, allowShared)}
      </div>
      <div class="card-body" style="padding:10px 14px 12px;">
        ${groupsHtml || `<div class="transport-empty" style="padding:8px 4px;">No hardware or consumables listed yet. Add an item above or click <strong>Auto-Generate</strong>.</div>`}
      </div>
    </section>`;
}

function syncProjectSelection(state) {
  const projects = state.projects || [];
  const validIds = new Set(projects.map((p) => p.id));
  if (Array.isArray(state.plannerActiveProjectIds)) {
    multiSelectedIds = new Set(state.plannerActiveProjectIds.filter((id) => validIds.has(id)));
  } else {
    // First-time default: select all projects that have a build plan (or all if none do)
    const planned = projects.filter((p) => p.buildPlan?.steps?.length);
    multiSelectedIds = new Set((planned.length > 0 ? planned : projects).map((p) => p.id));
    state.plannerActiveProjectIds = [...multiSelectedIds];
  }
}

function saveActiveSelection(state) {
  state.plannerActiveProjectIds = [...multiSelectedIds];
}

function isSimpleBulletStep(step) {
  if (!step) return true;
  const hasTools = Array.isArray(step.requiredTools) && step.requiredTools.length > 0;
  const hasDeps = Array.isArray(step.dependsOn) && step.dependsOn.length > 0;
  const hasParts = Array.isArray(step.partIds) && step.partIds.length > 0;
  return !hasTools && !hasDeps && !hasParts && !step.overnightCure && !step.createsAssembly && !step.notes && !step.routerFallbackNote;
}

function renderPartSwatches(partIds, partById) {
  if (!Array.isArray(partIds) || partIds.length === 0) return '';
  const chips = partIds
    .map((pid) => partById.get(pid))
    .filter(Boolean)
    .map((p) => {
      const pal = PART_PALETTE[(p.colorIndex ?? 0) % PART_PALETTE.length];
      return `<span class="part-chip"><span class="swatch-sm" style="background:${pal.bg};border-color:${pal.border};"></span>${esc(p.name)}</span>`;
    });
  if (chips.length === 0) return '';
  return `<div class="planner-chip-row">${chips.join('')}</div>`;
}

function renderToolPills(requiredTools, profile) {
  if (!Array.isArray(requiredTools) || requiredTools.length === 0) return '';
  return requiredTools
    .map((tid) => {
      const t = TOOL_BY_ID.get(tid);
      if (!t) return '';
      const hasHome = tid === 'router' ? profile.home.trim_router : Boolean(profile.home[tid]);
      const hasWs = tid === 'router' ? profile.workshop.router : Boolean(profile.workshop[tid]);
      const cls = !hasHome && !hasWs ? 'tool-pill is-missing' : 'tool-pill';
      return `<span class="${cls}">${t.icon} ${esc(t.label)}</span>`;
    })
    .join('');
}

function renderQuickAddBar(location, projects, activeProjectId, allowShared = true) {
  const isWs = location === 'workshop';
  const inputId = isWs ? 'quick-add-ws' : 'quick-add-home';
  const selectId = isWs ? 'quick-add-target-ws' : 'quick-add-target-home';
  const placeholder = isWs
    ? '+ Add a workshop joinery bullet (e.g. Cut 10° dado, rout stopped groove)...'
    : '+ Add a home assembly bullet (e.g. Pre-drill #8 pilot holes, glue-up)...';

  const targetOptions = allowShared
    ? [
        `<option value="__shared__">Shared / General</option>`,
        ...(projects || []).map(
          (p) => `<option value="${esc(p.id)}" ${p.id === activeProjectId ? 'selected' : ''}>${esc(p.name)}</option>`
        ),
      ].join('')
    : '';

  return `
    <form class="quick-add-row no-print" data-quick-add-form="${location}">
      <input
        type="text"
        class="input quick-add-input"
        id="${inputId}"
        data-quick-input="${location}"
        placeholder="${esc(placeholder)}"
        autocomplete="off"
      />
      ${allowShared ? `
        <select class="select quick-add-select" id="${selectId}" data-quick-target="${location}" aria-label="Target project">
          ${targetOptions}
        </select>` : ''}
      <button type="submit" class="btn btn-sm btn-primary">+ Add</button>
    </form>`;
}

function renderInlineEditForm(editState, showAutoOption = true) {
  return `
    <form class="inline-edit-row" data-inline-edit-form="1">
      <input
        type="text"
        class="input inline-edit-input"
        id="inline-edit-text"
        value="${esc(editState.text)}"
        required
      />
      <select class="select inline-edit-loc" id="inline-edit-loc" aria-label="Location">
        ${showAutoOption ? `<option value="auto" ${editState.loc === 'auto' ? 'selected' : ''}>Auto</option>` : ''}
        <option value="home" ${editState.loc === 'home' ? 'selected' : ''}>🏠 Home</option>
        <option value="workshop" ${editState.loc === 'workshop' ? 'selected' : ''}>🏭 Workshop</option>
      </select>
      <button type="submit" class="btn btn-sm btn-primary">Save</button>
      <button type="button" class="btn btn-sm" id="btn-inline-cancel">Cancel</button>
    </form>`;
}

function renderSharedBulletRow(b) {
  const isEditing = inlineEdit && inlineEdit.kind === 'bullet' && inlineEdit.id === b.id;
  const locIcon = b.location === 'workshop' ? '🏭' : '🏠';
  return `
    <div class="shop-cut-row planner-step-row planner-bullet-row ${b.done ? 'is-done' : ''}">
      <button type="button" class="shop-check planner-check-btn" data-toggle-bullet="${esc(b.id)}" aria-label="${b.done ? 'Mark incomplete' : 'Mark complete'}">${b.done ? '✓' : ''}</button>
      <div class="shop-cut-info">
        ${isEditing
          ? renderInlineEditForm(inlineEdit, false)
          : `<div class="planner-step-head">
               <span class="shop-cut-name">${esc(b.text)}</span>
               <span class="proj-tag proj-tag-shared">Shared</span>
             </div>`}
      </div>
      ${isEditing ? '' : `
      <div class="planner-step-actions no-print">
        <button type="button" class="btn btn-sm" data-cycle-bullet-loc="${esc(b.id)}" title="Move between Home & Workshop">${locIcon}</button>
        <button type="button" class="btn btn-sm btn-icon-sm" data-inline-edit-bullet="${esc(b.id)}" title="Edit text">✎</button>
        <button type="button" class="btn btn-sm btn-danger btn-icon-sm" data-del-bullet="${esc(b.id)}" title="Delete bullet">✕</button>
      </div>`}
    </div>`;
}

function renderStepRow(step, ctx) {
  const {
    proj,
    profile,
    partById,
    stepById,
    indexInPlan,
    totalInPlan,
    showProjectTag = false,
    showReorder = false,
    readonly = false,
  } = ctx;

  const isEditing = inlineEdit && inlineEdit.kind === 'step' && inlineEdit.projectId === proj.id && inlineEdit.id === step.id;
  const isSimple = isSimpleBulletStep(step);
  const phase = PHASE_BY_ID.get(step.phase) || PHASES[0];
  const locPref = step.locationPref || 'auto';
  const locLabel = locPref === 'home' ? '🏠' : (locPref === 'workshop' ? '🏭' : 'Auto');
  const locTitle = `Location pref: ${locPref} (click to cycle Auto / Home / Workshop)`;
  const deps = !isSimple && stepById
    ? (step.dependsOn || []).map((id) => stepById.get(id)).filter(Boolean)
    : [];
  const pendingDeps = !step.done ? deps.filter((d) => !d.done) : [];

  return `
    <div class="shop-cut-row planner-step-row ${isSimple ? 'planner-bullet-row' : ''} ${step.done ? 'is-done' : ''}" data-step-id="${esc(step.id)}">
      <button type="button" class="shop-check planner-check-btn" data-toggle-step="${esc(step.id)}" data-proj-id="${esc(proj.id)}" aria-label="${step.done ? 'Mark incomplete' : 'Mark complete'}">${step.done ? '✓' : ''}</button>
      <div class="shop-cut-info">
        ${isEditing
          ? renderInlineEditForm(inlineEdit, true)
          : `
            <div class="planner-step-head">
              <span class="shop-cut-name">${esc(step.title)}</span>
              ${showProjectTag ? `<span class="proj-tag" title="${esc(proj.name)}">${esc(shortProjName(proj.name))}</span>` : ''}
              ${!isSimple ? `<span class="phase-pill">${phase.icon} ${esc(phase.label)}</span>` : ''}
              ${pendingDeps.length > 0 && showProjectTag ? `<span class="phase-pill phase-wait">⏳ After prereq</span>` : ''}
              ${step.overnightCure ? `<span class="phase-pill phase-overnight">🌙 Overnight</span>` : ''}
              ${step.createsAssembly ? `<span class="phase-pill">📦 ${esc(step.createsAssembly)}</span>` : ''}
            </div>
            ${!isSimple ? `<div class="planner-chip-row">${renderToolPills(step.requiredTools, profile)}</div>` : ''}
            ${!isSimple ? renderPartSwatches(step.partIds, partById) : ''}
            ${deps.length > 0 ? `<div class="planner-meta">After: ${esc(deps.map((d) => d.title).join(' · '))}</div>` : ''}
            ${step.eligibility?.warning ? `<div class="planner-warn">⚠️ ${esc(step.eligibility.warning)}</div>` : ''}
            ${step.cycleForced ? `<div class="planner-warn">⚠️ Dependency cycle detected — scheduled manually to break loop.</div>` : ''}
            ${step.notes ? `<div class="planner-note">${esc(step.notes)}</div>` : ''}
            ${step.routerFallbackNote ? `<div class="planner-fallback">💡 ${esc(step.routerFallbackNote)}</div>` : ''}
          `}
      </div>
      ${readonly || isEditing ? '' : `
      <div class="planner-step-actions no-print">
        <button type="button" class="btn btn-sm" data-cycle-loc="${esc(step.id)}" data-proj-id="${esc(proj.id)}" title="${esc(locTitle)}">${locLabel}</button>
        ${showReorder ? `
          <button type="button" class="btn btn-sm btn-icon-sm" data-move-step="${esc(step.id)}" data-move-dir="-1" title="Move up" ${indexInPlan <= 0 ? 'disabled' : ''}>↑</button>
          <button type="button" class="btn btn-sm btn-icon-sm" data-move-step="${esc(step.id)}" data-move-dir="1" title="Move down" ${indexInPlan >= totalInPlan - 1 ? 'disabled' : ''}>↓</button>` : ''}
        <button type="button" class="btn btn-sm btn-icon-sm" data-inline-edit-step="${esc(step.id)}" data-proj-id="${esc(proj.id)}" title="Quick edit text">✎</button>
        <button type="button" class="btn btn-sm btn-icon-sm" data-edit-step="${esc(step.id)}" data-proj-id="${esc(proj.id)}" title="Full step details (tools, parts, prerequisites)">⋯</button>
        <button type="button" class="btn btn-sm btn-danger btn-icon-sm" data-del-step="${esc(step.id)}" data-proj-id="${esc(proj.id)}" title="Delete">✕</button>
      </div>`}
    </div>`;
}

function renderTransportPanel(session, proj, fmtDim) {
  const t = session.transport;
  if (!t) return '';
  const packedMap = proj.buildPlan?.packedItems || {};
  const packKey = (id) => `${session.id}:${id}`;

  const bringRows = t.bringFromHome.length === 0
    ? `<div class="transport-empty">No pieces from home needed for this visit.</div>`
    : t.bringFromHome.map((item) => {
        const key = packKey(item.id);
        const packed = Boolean(packedMap[key]);
        const pal = PART_PALETTE[(item.colorIndex ?? 0) % PART_PALETTE.length];
        return `
          <button type="button" class="pack-row ${packed ? 'is-packed' : ''}" data-toggle-pack="${esc(key)}" data-proj-id="${esc(proj.id)}">
            <span class="pack-check">${packed ? '✓' : ''}</span>
            <span class="swatch-sm" style="background:${pal.bg};border-color:${pal.border};"></span>
            <span class="pack-name">${esc(item.name)}${item.qty > 1 ? ` <strong>×${item.qty}</strong>` : ''}</span>
            <span class="pack-dim">${esc(fmtPartDim(item, proj, fmtDim))}</span>
          </button>`;
      }).join('');

  const carryRows = t.carryItems.map((ci) => {
    const key = packKey(`carry:${ci}`);
    const packed = Boolean(packedMap[key]);
    return `
      <button type="button" class="pack-row pack-row-carry ${packed ? 'is-packed' : ''}" data-toggle-pack="${esc(key)}" data-proj-id="${esc(proj.id)}">
        <span class="pack-check">${packed ? '✓' : ''}</span>
        <span class="pack-name">🎒 ${esc(ci)}</span>
        <span class="pack-dim">Tool / Gear</span>
      </button>`;
  }).join('');

  const pickupRows = t.onSiteOrPickup.length === 0
    ? `<div class="transport-empty">None — everything needed is packed from home.</div>`
    : t.onSiteOrPickup.map((item) => `
        <div class="transport-item">
          <span>${item.reason === 'overnight_pickup' ? '🌙' : '🛒'} <strong>${esc(item.name)}</strong></span>
          <span class="transport-meta">${item.reason === 'overnight_pickup' ? 'Overnight rack pickup' : 'Buy / pull at shop'}</span>
        </div>`).join('');

  const leaveRows = t.leaveAtHome.length === 0
    ? `<div class="transport-empty">Every project piece is needed on this visit.</div>`
    : t.leaveAtHome.map((item) => `
        <div class="transport-item">
          <span>${item.isReference ? '🧊' : '🏠'} <strong>${esc(item.name)}</strong>${item.qty > 1 ? ` ×${item.qty}` : ''}</span>
          <span class="transport-meta">${esc(item.reason || 'Not needed')}</span>
        </div>`).join('');

  const afterRows = t.bringHomeAfter.length === 0
    ? `<div class="transport-empty">${t.leaveOvernight.length > 0 ? 'All active pieces stay on the overnight glue rack.' : 'Nothing to haul back home.'}</div>`
    : t.bringHomeAfter.map((item) => `
        <div class="transport-item">
          <span>🚗 <strong>${esc(item.name)}</strong>${item.qty > 1 ? ` ×${item.qty}` : ''}</span>
          <span class="transport-meta">${esc(fmtPartDim(item, proj, fmtDim))}</span>
        </div>`).join('');

  const overnightBanner = t.leaveOvernight.length > 0
    ? `<div class="overnight-banner">
         <strong>🌙 Leave on Overnight Glue Rack:</strong>
         ${t.leaveOvernight.map((s) => esc(s.name)).join(', ')} — pick up on next workshop visit once cured.
       </div>`
    : '';

  return `
    <div class="transport-panel">
      ${overnightBanner}
      <div class="transport-grid">
        <div class="transport-box">
          <div class="transport-box-head">
            <span>📦 Pack &amp; Bring from Home</span>
            ${t.maxLengthMm > 0 ? `<span class="pill pill-sheet">Max ${esc(fmtDim(t.maxLengthMm, proj))}</span>` : ''}
          </div>
          <div class="transport-list">${bringRows}${carryRows}</div>
        </div>
        <div class="transport-box">
          <div class="transport-box-head"><span>🛒 On-Site / Pickup at Workshop</span></div>
          <div class="transport-list">${pickupRows}</div>
          <div class="transport-box-head" style="margin-top:10px; border-top:1px solid var(--border); padding-top:8px;"><span>🏠 Leave at Home</span></div>
          <div class="transport-list">${leaveRows}</div>
        </div>
      </div>
      <div class="transport-return">
        <div class="transport-box-head">
          <span>🚗 Bring Home After Visit</span>
          <span style="font-size:11px; color:var(--ink-muted); font-weight:600;">No on-site storage</span>
        </div>
        <div class="transport-list transport-list-inline">${afterRows}</div>
      </div>
    </div>`;
}

function renderCombinedTransportPanel(ws, state, fmtDim) {
  const projById = new Map((state.projects || []).map((p) => [p.id, p]));
  const activeProj = projById.get(state.activeProjectId) || state.projects[0];
  const packedShared = state.tripPackedCarry || {};

  const bringRows = ws.bringFromHome.length === 0
    ? `<div class="transport-empty">No pieces from home needed for the selected projects.</div>`
    : ws.bringFromHome.map((item) => {
        const p = projById.get(item.projectId);
        const key = `${item.sessionId || 'ws'}:${item.id}`;
        const packed = Boolean(p?.buildPlan?.packedItems?.[key]);
        const pal = PART_PALETTE[(item.colorIndex ?? 0) % PART_PALETTE.length];
        return `
          <button type="button" class="pack-row ${packed ? 'is-packed' : ''}" data-toggle-pack="${esc(key)}" data-proj-id="${esc(item.projectId)}">
            <span class="pack-check">${packed ? '✓' : ''}</span>
            <span class="swatch-sm" style="background:${pal.bg};border-color:${pal.border};"></span>
            <span class="pack-name">${esc(item.name)}${item.qty > 1 ? ` <strong>×${item.qty}</strong>` : ''} <span class="proj-tag" title="${esc(item.projectName)}">${esc(shortProjName(item.projectName))}</span></span>
            <span class="pack-dim">${esc(fmtPartDim(item, activeProj, fmtDim))}</span>
          </button>`;
      }).join('');

  const carryRows = ws.carryItems.map((ci) => {
    const key = `carry:${ci}`;
    const packed = Boolean(packedShared[key]);
    return `
      <button type="button" class="pack-row pack-row-carry ${packed ? 'is-packed' : ''}" data-toggle-shared-pack="${esc(key)}">
        <span class="pack-check">${packed ? '✓' : ''}</span>
        <span class="pack-name">🎒 ${esc(ci)}</span>
        <span class="pack-dim">Tool / Gear</span>
      </button>`;
  }).join('');

  const pickupRows = ws.onSiteOrPickup.length === 0
    ? `<div class="transport-empty">None — everything needed is packed from home.</div>`
    : ws.onSiteOrPickup.map((item) => `
        <div class="transport-item">
          <span>${item.reason === 'overnight_pickup' ? '🌙' : '🛒'} <strong>${esc(item.name)}</strong> <span class="proj-tag" title="${esc(item.projectName)}">${esc(shortProjName(item.projectName))}</span></span>
          <span class="transport-meta">${item.reason === 'overnight_pickup' ? 'Overnight pickup' : 'Buy / pull'}</span>
        </div>`).join('');

  const leaveRows = ws.leaveAtHome.length === 0
    ? `<div class="transport-empty">Every piece in the selected projects is needed.</div>`
    : ws.leaveAtHome.map((item) => `
        <div class="transport-item">
          <span>${item.isReference ? '🧊' : '🏠'} <strong>${esc(item.name)}</strong> <span class="proj-tag" title="${esc(item.projectName)}">${esc(shortProjName(item.projectName))}</span></span>
          <span class="transport-meta">${esc(item.reason || '')}</span>
        </div>`).join('');

  const afterRows = ws.bringHomeAfter.length === 0
    ? `<div class="transport-empty">${ws.leaveOvernight.length > 0 ? 'All active pieces left on overnight glue rack.' : 'Nothing to haul back.'}</div>`
    : ws.bringHomeAfter.map((item) => `
        <div class="transport-item">
          <span>🚗 <strong>${esc(item.name)}</strong> <span class="proj-tag" title="${esc(item.projectName)}">${esc(shortProjName(item.projectName))}</span></span>
          <span class="transport-meta">${esc(fmtPartDim(item, activeProj, fmtDim))}</span>
        </div>`).join('');

  const overnightBanner = ws.leaveOvernight.length > 0
    ? `<div class="overnight-banner">
         <strong>🌙 Leave on Overnight Glue Rack:</strong>
         ${ws.leaveOvernight.map((s) => `${esc(s.name)} (${esc(s.projectName)})`).join(', ')}
       </div>`
    : '';

  return `
    <div class="transport-panel">
      ${overnightBanner}
      <div class="transport-grid">
        <div class="transport-box">
          <div class="transport-box-head">
            <span>📦 Pack &amp; Bring from Home (${ws.bringFromHome.length + ws.carryItems.length})</span>
            ${ws.maxLengthMm > 0 ? `<span class="pill pill-sheet">Max ${esc(fmtDim(ws.maxLengthMm, activeProj))}</span>` : ''}
          </div>
          <div class="transport-list">${bringRows}${carryRows}</div>
        </div>
        <div class="transport-box">
          <div class="transport-box-head"><span>🛒 On-Site / Overnight Pickups</span></div>
          <div class="transport-list">${pickupRows}</div>
          <div class="transport-box-head" style="margin-top:10px; border-top:1px solid var(--border); padding-top:8px;"><span>🏠 Leave at Home</span></div>
          <div class="transport-list">${leaveRows}</div>
        </div>
      </div>
      <div class="transport-return">
        <div class="transport-box-head">
          <span>🚗 Bring Home After Visit</span>
          <span style="font-size:11px; color:var(--ink-muted); font-weight:600;">No on-site storage</span>
        </div>
        <div class="transport-list transport-list-inline">${afterRows}</div>
      </div>
    </div>`;
}

function renderCombinedView(activeProj, state, profile, fmtDim) {
  const projects = state.projects || [];
  const projById = new Map(projects.map((p) => [p.id, p]));
  syncProjectSelection(state);
  const bullets = ensureTripBullets(state);
  const sharedHw = ensureSharedShopping(state);
  // Normalize hardware IDs in-place for selected projects so checkmarks persist reliably
  for (const p of projects) {
    if (multiSelectedIds.has(p.id) && p.buildPlan) ensureHardware(p);
  }
  const combined = computeCombinedBuildPlan(projects, [...multiSelectedIds], profile);

  const shoppingItems = [
    ...combined.shoppingList.map((it) => ({ ...it, isShared: false })),
    ...sharedHw.map((it) => ({ ...it, isShared: true })),
  ];
  const hasCheckedSharedHw = sharedHw.some((it) => it.checked);

  const wsShared = bullets.filter((b) => !b.done && b.location === 'workshop');
  const homeShared = bullets.filter((b) => !b.done && b.location !== 'workshop');
  const doneShared = bullets.filter((b) => b.done);

  const totalWs = combined.summary.totalWorkshopSteps + wsShared.length;
  const totalHome = combined.summary.totalHomeSteps + homeShared.length;
  const totalDone = combined.summary.totalDoneSteps + doneShared.length;
  const totalAll = combined.summary.totalSteps + bullets.length;
  const pct = totalAll > 0 ? Math.round((totalDone / totalAll) * 100) : 0;

  const missingPlanProjects = projects.filter((p) => multiSelectedIds.has(p.id) && !p.buildPlan?.steps?.length);

  const projectPickerHtml = `
    <div class="combined-proj-bar no-print">
      <div style="display:flex; align-items:center; gap:8px; width:100%; justify-content:space-between; flex-wrap:wrap;">
        <span class="combined-proj-label">Active Checklist Projects (${multiSelectedIds.size}/${projects.length})</span>
        <div style="display:flex; flex-wrap:wrap; gap:5px; align-items:center;">
          <button type="button" class="btn btn-sm" id="btn-sel-planned">With Plans</button>
          <button type="button" class="btn btn-sm" id="btn-sel-all">All</button>
          <button type="button" class="btn btn-sm" id="btn-sel-none">None</button>
          ${missingPlanProjects.length > 0
            ? `<button type="button" class="btn btn-sm btn-primary" id="btn-gen-missing-plans">✨ Auto-Plan ${missingPlanProjects.length} Missing</button>`
            : ''}
        </div>
      </div>
      <div class="preset-chips" style="width:100%;">
        ${projects.map((p) => {
          const checked = multiSelectedIds.has(p.id);
          const hasPlan = Boolean(p.buildPlan?.steps?.length);
          return `
            <label class="multi-proj-chip ${checked ? 'is-active' : ''}">
              <input type="checkbox" data-multi-proj="${esc(p.id)}" ${checked ? 'checked' : ''} />
              <span>${esc(p.name)}</span>
              ${!hasPlan ? `<span class="transport-meta">(no plan)</span>` : ''}
            </label>`;
        }).join('')}
      </div>
    </div>`;

  const kpiHtml = `
    <div class="kpi-grid">
      <div class="kpi-card">
        <div class="kpi-label">Combined Progress</div>
        <div class="kpi-value">${totalDone}<span style="font-size:15px;font-weight:600;color:var(--ink-muted)"> / ${totalAll}</span></div>
        <div class="kpi-sub">${pct}% complete</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Ready at Workshop</div>
        <div class="kpi-value">${totalWs}</div>
        <div class="kpi-sub">${combined.summary.nextVisitLoadCount} item${combined.summary.nextVisitLoadCount === 1 ? '' : 's'} to pack</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Ready at Home</div>
        <div class="kpi-value">${totalHome}</div>
        <div class="kpi-sub">Can do right now</div>
      </div>
      <div class="kpi-card ${combined.summary.totalBlockedSteps > 0 ? 'kpi-warn' : ''}">
        <div class="kpi-label">Blocked Steps</div>
        <div class="kpi-value">${combined.summary.totalBlockedSteps}</div>
        <div class="kpi-sub">${combined.summary.totalBlockedSteps > 0 ? 'Needs tool or cert' : 'All unblocked'}</div>
      </div>
    </div>`;

  const showWorkshop = plannerFilter === 'combined' || plannerFilter === 'workshop' || plannerFilter === 'packing';
  const showHome = plannerFilter === 'combined' || plannerFilter === 'home';
  const showShopping = plannerFilter === 'combined' || plannerFilter === 'shopping';
  const showChecklist = plannerFilter !== 'packing';

  // Workshop card
  const wsStepsHtml = [];
  for (const grp of combined.workshop.stepsByProject) {
    const p = projById.get(grp.projectId);
    if (!p) continue;
    const partById = new Map((p.parts || []).map((pt) => [pt.id, pt]));
    const stepById = new Map((p.buildPlan?.steps || []).map((st) => [st.id, st]));
    for (const st of grp.steps) {
      wsStepsHtml.push(renderStepRow(st, { proj: p, profile, partById, stepById, showProjectTag: true }));
    }
  }
  for (const b of wsShared) wsStepsHtml.push(renderSharedBulletRow(b));

  const workshopCardHtml = showWorkshop ? `
    <section class="card session-card is-workshop">
      <div class="card-header">
        <div style="display:flex; align-items:center; flex-wrap:wrap; gap:8px;">
          <h2 class="card-title">🏭 Next Workshop Visit</h2>
          <span class="pill pill-sheet">${totalWs} item${totalWs === 1 ? '' : 's'}</span>
        </div>
        ${combined.workshop.maxLengthMm > 0
          ? `<span style="font-size:12.5px; color:var(--ink-soft); font-weight:600;">Max piece: ${esc(fmtDim(combined.workshop.maxLengthMm, activeProj))}</span>`
          : ''}
      </div>
      ${renderCombinedTransportPanel(combined.workshop, state, fmtDim)}
      ${showChecklist ? `
        <div class="quick-add-wrap">
          ${renderQuickAddBar('workshop', projects, activeProj?.id, true)}
        </div>
        <div class="shop-cut-list">
          ${wsStepsHtml.length > 0
            ? wsStepsHtml.join('')
            : `<div class="transport-empty" style="padding:10px 6px;">No workshop steps ready right now. Add a bullet above or generate a plan for a project.</div>`}
        </div>` : ''}
    </section>` : '';

  // Home card
  const homeStepsHtml = [];
  for (const grp of combined.homeGroups) {
    const p = projById.get(grp.projectId);
    if (!p) continue;
    const partById = new Map((p.parts || []).map((pt) => [pt.id, pt]));
    const stepById = new Map((p.buildPlan?.steps || []).map((st) => [st.id, st]));
    for (const st of grp.steps) {
      homeStepsHtml.push(renderStepRow(st, { proj: p, profile, partById, stepById, showProjectTag: true }));
    }
  }
  for (const b of homeShared) homeStepsHtml.push(renderSharedBulletRow(b));

  const homeCardHtml = showHome ? `
    <section class="card session-card is-home">
      <div class="card-header">
        <div style="display:flex; align-items:center; flex-wrap:wrap; gap:8px;">
          <h2 class="card-title">🏠 Ready at Home</h2>
          <span class="pill pill-lumber">${totalHome} item${totalHome === 1 ? '' : 's'}</span>
        </div>
      </div>
      <div class="quick-add-wrap">
        ${renderQuickAddBar('home', projects, activeProj?.id, true)}
      </div>
      <div class="shop-cut-list">
        ${homeStepsHtml.length > 0
          ? homeStepsHtml.join('')
          : `<div class="transport-empty" style="padding:10px 6px;">Nothing ready at home yet. Add a quick bullet above or finish prerequisite workshop cuts.</div>`}
      </div>
    </section>` : '';

  // Blocked card across projects — show root tool-gated blockers prominently, collapse downstream waiting steps
  const rootBlocked = combined.blockedSteps.filter((st) => st.blockKind === 'blocked_tool');
  const depBlocked = combined.blockedSteps.filter((st) => st.blockKind !== 'blocked_tool');
  const displayBlocked = rootBlocked.length > 0 ? rootBlocked : combined.blockedSteps;

  const blockedCardHtml = combined.blockedSteps.length > 0 && plannerFilter !== 'packing' && plannerFilter !== 'shopping' ? `
    <section class="card session-card is-blocked">
      <div class="card-header">
        <h2 class="card-title">🚧 Blocked Across Projects (${rootBlocked.length || combined.blockedSteps.length} blocker${(rootBlocked.length || combined.blockedSteps.length) === 1 ? '' : 's'}${depBlocked.length > 0 ? ` · ${depBlocked.length} waiting` : ''})</h2>
        <div style="display:flex; flex-wrap:wrap; gap:6px;" class="no-print">
          ${!profile.home.trim_router ? `<button type="button" class="btn btn-sm" id="btn-whatif-trim">Try with Home Trim Router</button>` : ''}
          ${!profile.workshop.router ? `<button type="button" class="btn btn-sm" id="btn-whatif-cert">Mark Router Certified</button>` : ''}
        </div>
      </div>
      <div class="shop-cut-list">
        ${displayBlocked.map((st) => {
          const downstream = depBlocked.filter((d) => d.projectId === st.projectId);
          return `
            <div class="blocked-row">
              <div class="shop-cut-info">
                <div class="planner-step-head">
                  <span class="shop-cut-name">${esc(st.title)}</span>
                  <span class="proj-tag" title="${esc(st.projectName)}">${esc(shortProjName(st.projectName))}</span>
                  <span class="pill pill-warn">Tool Gate</span>
                </div>
                <div class="planner-warn" style="margin-top:4px;">${esc(st.blockReason)}</div>
                ${st.routerFallbackNote ? `<div class="planner-fallback">💡 ${esc(st.routerFallbackNote)}</div>` : ''}
                ${downstream.length > 0 ? `<div class="blocked-deps-summary"><strong>Holding back ${downstream.length} step${downstream.length === 1 ? '' : 's'}:</strong> ${esc(downstream.map((d) => d.title).join(' → '))}</div>` : ''}
              </div>
              <div class="planner-step-actions no-print">
                <button type="button" class="btn btn-sm" data-edit-step="${esc(st.id)}" data-proj-id="${esc(st.projectId)}">Edit</button>
              </div>
            </div>`;
        }).join('')}
      </div>
    </section>` : '';

  // Completed section across projects + shared bullets
  const completedRows = [];
  for (const st of combined.completedSteps) {
    const p = projById.get(st.projectId);
    if (!p) continue;
    const partById = new Map((p.parts || []).map((pt) => [pt.id, pt]));
    const stepById = new Map((p.buildPlan?.steps || []).map((x) => [x.id, x]));
    completedRows.push(renderStepRow(st, { proj: p, profile, partById, stepById, showProjectTag: true }));
  }
  for (const b of doneShared) completedRows.push(renderSharedBulletRow(b));

  const completedHtml = `
    <section class="card no-print" style="margin-top:14px;">
      <div class="card-header">
        <button type="button" class="btn btn-sm" id="btn-toggle-completed">
          ${showCompleted ? '▾' : '▸'} Completed (${completedRows.length})
        </button>
        ${doneShared.length > 0 ? `<button type="button" class="btn btn-sm" id="btn-clear-done-bullets">Clear Completed Shared Bullets</button>` : ''}
      </div>
      ${showCompleted ? `
        <div class="shop-cut-list">
          ${completedRows.length > 0 ? completedRows.join('') : `<div class="transport-empty" style="padding:8px;">Nothing checked off yet.</div>`}
        </div>` : ''}
    </section>`;

  const shoppingCardHtml = showShopping
    ? renderShoppingCard(shoppingItems, {
        projects,
        activeProj,
        allowShared: true,
        showProjectTag: true,
        hasCheckedShared: hasCheckedSharedHw,
      })
    : '';

  const showProgressBar = plannerFilter !== 'shopping';

  return `
    ${projectPickerHtml}
    ${showProgressBar ? kpiHtml : ''}
    ${showProgressBar ? `
      <div class="progress-wrap" style="padding:10px 14px; margin-bottom:14px;">
        <div class="progress-bar-track" style="margin-top:0;">
          <div class="progress-bar-fill" style="width:${pct}%;"></div>
        </div>
      </div>` : ''}
    ${workshopCardHtml}
    ${homeCardHtml}
    ${blockedCardHtml}
    ${shoppingCardHtml}
    ${plannerFilter !== 'shopping' ? completedHtml : ''}
  `;
}

function renderSingleProjectView(proj, profile, fmtDim) {
  const plan = proj.buildPlan ? normalizeBuildPlan(proj.buildPlan, proj) : null;
  const hasSteps = Boolean(plan && plan.steps.length > 0);
  const schedule = computeBuildSchedule(proj, profile, { startLocation });
  const partById = new Map((proj.parts || []).map((p) => [p.id, p]));
  const stepById = new Map((plan?.steps || []).map((s) => [s.id, s]));
  const planIndexById = new Map((plan?.steps || []).map((s, i) => [s.id, i]));
  const pct = schedule.summary.totalSteps > 0
    ? Math.round((schedule.summary.doneSteps / schedule.summary.totalSteps) * 100)
    : 0;

  const kpiHtml = `
    <div class="kpi-grid">
      <div class="kpi-card">
        <div class="kpi-label">Project Progress</div>
        <div class="kpi-value">${schedule.summary.doneSteps}<span style="font-size:15px;font-weight:600;color:var(--ink-muted)"> / ${schedule.summary.totalSteps}</span></div>
        <div class="kpi-sub">${pct}% complete</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Workshop Visits</div>
        <div class="kpi-value">${schedule.summary.workshopVisitsCount === 0 ? 'All Home!' : schedule.summary.workshopVisitsCount}</div>
        <div class="kpi-sub">${schedule.summary.workshopVisitsCount === 0 ? 'No trip required' : `visit${schedule.summary.workshopVisitsCount === 1 ? '' : 's'} remaining`}</div>
      </div>
      <div class="kpi-card ${schedule.summary.blockedCount > 0 ? 'kpi-warn' : ''}">
        <div class="kpi-label">Blocked Steps</div>
        <div class="kpi-value">${schedule.summary.blockedCount}</div>
        <div class="kpi-sub">${schedule.summary.blockedCount > 0 ? 'Needs tool or cert' : 'All steps unblocked'}</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Next Trip Load</div>
        <div class="kpi-value">${schedule.summary.nextVisitLoadCount} <span style="font-size:14px;font-weight:600;color:var(--ink-muted)">items</span></div>
        <div class="kpi-sub">${schedule.summary.nextVisitMaxLengthMm > 0 ? `Max ${esc(fmtDim(schedule.summary.nextVisitMaxLengthMm, proj))}` : 'Nothing to pack'}</div>
      </div>
    </div>`;

  if (!hasSteps) {
    return `
      <div class="card">
        <div class="empty-state">
          <p style="margin:0 0 6px; font-size:16px; font-weight:700; color:var(--ink);">No build plan for "${esc(proj.name)}" yet</p>
          <p style="margin:0 0 16px;">Auto-generate post-cut assembly steps (orientation, joinery, routing, sanding, fastener prep, glue-up, finish, install) — initial cuts stay in Shop Mode.</p>
          <div style="display:flex; justify-content:center; flex-wrap:wrap; gap:10px; margin-bottom:16px;">
            <button type="button" class="btn btn-primary" id="btn-planner-autogen">✨ Auto-Generate Plan from Cutlist</button>
            <button type="button" class="btn" id="btn-planner-add-empty">+ Add Structured Step</button>
          </div>
          <div style="max-width:560px; margin:0 auto;">
            ${renderQuickAddBar('home', [proj], proj.id, false)}
          </div>
        </div>
      </div>`;
  }

  const cycleWarnHtml = schedule.hasCycleWarning
    ? `<div class="alert alert-warn"><strong>⚠️ Dependency cycle detected:</strong> One or more steps depend on each other in a loop. Review prerequisites via ⋯ to fix the order.</div>`
    : '';

  const blockedHtml = schedule.blockedSteps.length > 0 ? `
    <section class="card session-card is-blocked">
      <div class="card-header">
        <h2 class="card-title">🚧 Blocked Steps (${schedule.blockedSteps.length})</h2>
        <div style="display:flex; flex-wrap:wrap; gap:6px;" class="no-print">
          ${!profile.home.trim_router ? `<button type="button" class="btn btn-sm" id="btn-whatif-trim">Try with Home Trim Router</button>` : ''}
          ${!profile.workshop.router ? `<button type="button" class="btn btn-sm" id="btn-whatif-cert">Mark Router Certified</button>` : ''}
        </div>
      </div>
      <div class="shop-cut-list">
        ${schedule.blockedSteps.map((st) => `
          <div class="blocked-row">
            <div class="shop-cut-info">
              <div class="planner-step-head">
                <span class="shop-cut-name">${esc(st.title)}</span>
                <span class="pill ${st.blockKind === 'blocked_tool' ? 'pill-warn' : 'pill-muted'}">${st.blockKind === 'blocked_tool' ? 'Tool Gate' : 'Waiting on Prereq'}</span>
              </div>
              <div class="planner-warn" style="margin-top:4px;">${esc(st.blockReason)}</div>
              ${st.routerFallbackNote ? `<div class="planner-fallback">💡 ${esc(st.routerFallbackNote)}</div>` : ''}
              ${renderPartSwatches(st.partIds, partById)}
            </div>
            <div class="planner-step-actions no-print">
              <button type="button" class="btn btn-sm" data-edit-step="${esc(st.id)}" data-proj-id="${esc(proj.id)}">Edit</button>
            </div>
          </div>`).join('')}
      </div>
    </section>` : '';

  const sessionsHtml = schedule.sessions.length === 0
    ? `<div class="card"><div class="empty-state">🎉 All build steps for "${esc(proj.name)}" are completed!</div></div>`
    : schedule.sessions.map((sess) => {
        const isWs = sess.location === 'workshop';
        return `
          <section class="card session-card ${isWs ? 'is-workshop' : 'is-home'}">
            <div class="card-header">
              <div style="display:flex; align-items:center; flex-wrap:wrap; gap:8px;">
                <h2 class="card-title">${isWs ? '🏭' : '🏠'} ${esc(sess.title)}</h2>
                <span class="pill ${isWs ? 'pill-sheet' : 'pill-lumber'}">${sess.steps.length} step${sess.steps.length === 1 ? '' : 's'}</span>
                ${sess.hasOvernightBoundary ? `<span class="pill pill-warn">🌙 Overnight Glue Boundary</span>` : ''}
              </div>
              ${isWs && sess.transport?.maxLengthMm > 0
                ? `<span style="font-size:12.5px; color:var(--ink-soft); font-weight:600;">Max piece: ${esc(fmtDim(sess.transport.maxLengthMm, proj))}</span>`
                : ''}
            </div>
            ${isWs ? renderTransportPanel(sess, proj, fmtDim) : ''}
            <div class="shop-cut-list">
              ${sess.steps.map((st) => renderStepRow(st, {
                proj,
                profile,
                partById,
                stepById,
                indexInPlan: planIndexById.get(st.id) ?? 0,
                totalInPlan: plan.steps.length,
                showReorder: true,
              })).join('')}
            </div>
          </section>`;
      }).join('');

  const quickAddCardHtml = `
    <section class="card no-print">
      <div class="card-body" style="padding:10px 12px; display:flex; flex-direction:column; gap:8px;">
        <div style="font-size:12px; font-weight:800; color:var(--ink-soft);">Quick-add a bullet to ${esc(proj.name)}</div>
        ${renderQuickAddBar('workshop', [proj], proj.id, false)}
        ${renderQuickAddBar('home', [proj], proj.id, false)}
      </div>
    </section>`;

  const completedHtml = `
    <section class="card no-print" style="margin-top:14px;">
      <div class="card-header">
        <button type="button" class="btn btn-sm" id="btn-toggle-completed">
          ${showCompleted ? '▾' : '▸'} Completed Steps (${schedule.completedSteps.length})
        </button>
        <div style="display:flex; flex-wrap:wrap; gap:8px;">
          <button type="button" class="btn btn-sm" id="btn-planner-reset">↺ Reset Checks</button>
          <button type="button" class="btn btn-sm" id="btn-planner-regen">↻ Regenerate from Cutlist</button>
        </div>
      </div>
      ${showCompleted ? `
        <div class="shop-cut-list">
          ${schedule.completedSteps.length === 0
            ? `<div class="transport-empty" style="padding:8px;">No completed steps yet.</div>`
            : schedule.completedSteps.map((st) => renderStepRow(st, {
                proj,
                profile,
                partById,
                stepById,
                indexInPlan: planIndexById.get(st.id) ?? 0,
                totalInPlan: plan.steps.length,
              })).join('')}
        </div>` : ''}
    </section>`;

  const hwItems = proj.buildPlan ? ensureHardware(proj).map((it) => ({ ...it, projectId: proj.id, projectName: proj.name, isShared: false })) : [];
  const shoppingCardHtml = renderShoppingCard(hwItems, {
    projects: [proj],
    activeProj: proj,
    allowShared: false,
    showProjectTag: false,
    hasCheckedShared: false,
  });

  return `
    ${kpiHtml}
    <div class="progress-wrap" style="padding:10px 14px; margin-bottom:14px;">
      <div class="progress-bar-track" style="margin-top:0;">
        <div class="progress-bar-fill" style="width:${pct}%;"></div>
      </div>
    </div>
    ${quickAddCardHtml}
    ${cycleWarnHtml}
    ${blockedHtml}
    ${sessionsHtml}
    ${shoppingCardHtml}
    ${completedHtml}
  `;
}

export function renderPlannerView(proj, state, ctx) {
  const { fmtDim, isWakeLockActive } = ctx;
  const profile = normalizeToolProfile(state.toolProfile);
  const awakeActive = Boolean(isWakeLockActive?.());

  const headerHtml = `
    <div class="page-header">
      <div>
        <h1>Build &amp; Trip Planner</h1>
        <p>Post-cut assembly checklist across projects — gluing, routing, joinery, fastener prep, finishing, and hardware install. <em>(Initial cut-list cuts live in Shop Mode.)</em></p>
      </div>
      <div class="header-actions no-print">
        ${'wakeLock' in navigator ? `<button class="btn ${awakeActive ? 'btn-success' : ''}" id="btn-planner-wakelock">${awakeActive ? '🔆 Screen Awake ON' : '🔆 Keep Screen Awake'}</button>` : ''}
        <button class="btn" id="btn-planner-sync">🔄 Sync Repo</button>
        <button class="btn" id="btn-planner-print">🖨️ Print Trip Sheet</button>
        <button class="btn btn-primary" id="btn-planner-add-step">+ Full Step</button>
      </div>
    </div>`;

  const toolbarHtml = `
    <div class="planner-toolbar no-print">
      <div class="tool-seg-group" role="group" aria-label="Planner Mode">
        <button type="button" class="chip ${plannerFilter === 'combined' ? 'is-active' : ''}" data-planner-filter="combined">📋 Combined Checklist</button>
        <button type="button" class="chip ${plannerFilter === 'workshop' ? 'is-active' : ''}" data-planner-filter="workshop">🏭 Workshop</button>
        <button type="button" class="chip ${plannerFilter === 'home' ? 'is-active' : ''}" data-planner-filter="home">🏠 Home</button>
        <button type="button" class="chip ${plannerFilter === 'packing' ? 'is-active' : ''}" data-planner-filter="packing">📦 Packing Only</button>
        <button type="button" class="chip ${plannerFilter === 'shopping' ? 'is-active' : ''}" data-planner-filter="shopping">🛒 Shopping</button>
        <button type="button" class="chip ${plannerFilter === 'single' ? 'is-active' : ''}" data-planner-filter="single">📐 This Project</button>
      </div>
      <div class="tool-seg-group" role="group" aria-label="What-If Tool Toggles">
        <button type="button" class="chip ${profile.home.trim_router ? 'is-active' : ''}" id="btn-toggle-trim-router" title="What-if: turn on if you buy a trim router for home">
          🌀 Home Trim Router: ${profile.home.trim_router ? 'ON' : 'OFF'}
        </button>
        <button type="button" class="chip ${profile.workshop.router ? 'is-active' : ''}" id="btn-toggle-ws-router" title="Toggle once you are certified on the workshop router">
          🔁 WS Router Cert: ${profile.workshop.router ? 'ON' : 'OFF'}
        </button>
        <button type="button" class="chip ${profile.rules.overnightGlueAllowed ? 'is-active' : ''}" id="btn-toggle-overnight">
          🌙 Overnight Glue: ${profile.rules.overnightGlueAllowed ? 'ON' : 'OFF'}
        </button>
        ${plannerFilter === 'single' ? `
          <button type="button" class="chip" id="btn-toggle-start-loc" title="Toggle which location you are starting at next">
            📍 Next up: ${startLocation === 'home' ? '🏠 Home' : '🏭 Workshop'}
          </button>` : ''}
        <button type="button" class="chip" id="btn-open-tool-profile">⚙️ Tools &amp; Stock Origins</button>
      </div>
    </div>`;

  const bodyHtml = plannerFilter === 'single'
    ? renderSingleProjectView(proj, profile, fmtDim)
    : renderCombinedView(proj, state, profile, fmtDim);

  return `${headerHtml}${toolbarHtml}${bodyHtml}`;
}

function openStepModal(existing, proj, ctx) {
  const { openModal, closeModal, persistAndRender, showToast } = ctx;
  const plan = ensurePlan(proj);
  const isEdit = Boolean(existing);

  const initial = existing ? structuredClone(existing) : {
    id: uid('step'),
    title: '',
    phase: 'assembly',
    locationPref: 'auto',
    requiredTools: [],
    dependsOn: [],
    partIds: [],
    carryItems: [],
    overnightCure: false,
    createsAssembly: '',
    notes: '',
    routerFallbackNote: '',
    done: false,
  };

  const selectedTools = new Set(initial.requiredTools || []);
  const selectedParts = new Set(initial.partIds || []);
  const selectedDeps = new Set(initial.dependsOn || []);
  const otherSteps = plan.steps.filter((s) => s.id !== initial.id);

  openModal(`
    <div class="modal-head">
      <h2>${isEdit ? 'Edit Build Step' : 'Add Structured Step'} <span class="proj-tag" style="margin-left:6px;">${esc(proj.name)}</span></h2>
      <button type="button" class="btn btn-icon" id="modal-close">✕</button>
    </div>
    <form id="planner-step-form">
      <div class="modal-body">
        <div class="field">
          <label for="st-title">Step Title</label>
          <input class="input" id="st-title" required value="${esc(initial.title)}" placeholder="e.g. Cut 10° tabletop dadoes on table saw" />
        </div>

        <div class="form-grid-2">
          <div class="field">
            <label for="st-phase">Phase</label>
            <select class="select" id="st-phase">
              ${PHASES.map((ph) => `<option value="${ph.id}" ${initial.phase === ph.id ? 'selected' : ''}>${ph.icon} ${esc(ph.label)}</option>`).join('')}
            </select>
          </div>
          <div class="field">
            <label for="st-loc">Location Preference</label>
            <select class="select" id="st-loc">
              <option value="auto" ${initial.locationPref === 'auto' ? 'selected' : ''}>Auto (best capable)</option>
              <option value="home" ${initial.locationPref === 'home' ? 'selected' : ''}>🏠 Home</option>
              <option value="workshop" ${initial.locationPref === 'workshop' ? 'selected' : ''}>🏭 Public Workshop</option>
            </select>
          </div>
        </div>

        <div class="field">
          <label>Required Tools</label>
          <div class="preset-chips" id="st-tools-chips">
            ${TOOL_CATALOG.map((t) => `
              <button type="button" class="chip ${selectedTools.has(t.id) ? 'is-active' : ''}" data-tool-chip="${t.id}">${t.icon} ${esc(t.label)}</button>`).join('')}
          </div>
          <span class="field-hint">Tip: "Router" unlocks when either Home Trim Router or Workshop Router Cert is ON.</span>
        </div>

        ${(proj.parts || []).length > 0 ? `
        <div class="field">
          <label>Linked Parts (drives transport list)</label>
          <div class="modal-check-grid">
            ${proj.parts.map((p) => `
              <label class="modal-check-item">
                <input type="checkbox" data-part-cb="${esc(p.id)}" ${selectedParts.has(p.id) ? 'checked' : ''} />
                <span>${esc(p.name)} <small style="color:var(--ink-muted)">×${p.qty}</small></span>
              </label>`).join('')}
          </div>
        </div>` : ''}

        ${otherSteps.length > 0 ? `
        <div class="field">
          <label>Prerequisites (must finish before this step)</label>
          <div class="modal-check-grid">
            ${otherSteps.map((s) => `
              <label class="modal-check-item">
                <input type="checkbox" data-dep-cb="${esc(s.id)}" ${selectedDeps.has(s.id) ? 'checked' : ''} />
                <span>${esc(s.title)}</span>
              </label>`).join('')}
          </div>
        </div>` : ''}

        <div class="form-grid-2">
          <div class="field">
            <label for="st-carry">Carry Items (comma-separated)</label>
            <input class="input" id="st-carry" value="${esc((initial.carryItems || []).join(', '))}" placeholder="e.g. Digital angle gauge, clamps" />
          </div>
          <div class="field">
            <label for="st-creates">Creates Subassembly (optional)</label>
            <input class="input" id="st-creates" value="${esc(initial.createsAssembly || '')}" placeholder="e.g. Frame U-Assembly" />
          </div>
        </div>

        <label class="modal-check-item" style="font-weight:600;">
          <input type="checkbox" id="st-overnight" ${initial.overnightCure ? 'checked' : ''} />
          <span>🌙 Overnight Glue-Up (forces a session boundary if done at workshop)</span>
        </label>

        <div class="field">
          <label for="st-notes">Shop Notes</label>
          <textarea class="input" id="st-notes" rows="2" placeholder="Blade tilt, fence setup, bit size, clamp sequence...">${esc(initial.notes || '')}</textarea>
        </div>

        <div class="field">
          <label for="st-fallback">Router / Alternative Fallback Note (optional)</label>
          <input class="input" id="st-fallback" value="${esc(initial.routerFallbackNote || '')}" placeholder="e.g. Wait for trim router or complete workshop cert" />
        </div>
      </div>
      <div class="modal-foot">
        <button type="button" class="btn" id="modal-cancel">Cancel</button>
        <button type="submit" class="btn btn-primary">${isEdit ? 'Save Step' : 'Add Step'}</button>
      </div>
    </form>
  `);

  document.getElementById('modal-close').onclick = closeModal;
  document.getElementById('modal-cancel').onclick = closeModal;

  document.querySelectorAll('#st-tools-chips [data-tool-chip]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const tid = btn.dataset.toolChip;
      if (selectedTools.has(tid)) selectedTools.delete(tid);
      else selectedTools.add(tid);
      btn.classList.toggle('is-active', selectedTools.has(tid));
    });
  });

  document.getElementById('planner-step-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const title = document.getElementById('st-title').value.trim();
    if (!title) return;

    const partIds = [...document.querySelectorAll('[data-part-cb]:checked')].map((el) => el.dataset.partCb);
    const dependsOn = [...document.querySelectorAll('[data-dep-cb]:checked')].map((el) => el.dataset.depCb);
    const carryItems = document.getElementById('st-carry').value.split(',').map((s) => s.trim()).filter(Boolean);

    const payload = {
      id: initial.id,
      title,
      phase: document.getElementById('st-phase').value,
      locationPref: document.getElementById('st-loc').value,
      requiredTools: [...selectedTools],
      dependsOn,
      partIds,
      carryItems,
      overnightCure: document.getElementById('st-overnight').checked,
      createsAssembly: document.getElementById('st-creates').value.trim(),
      notes: document.getElementById('st-notes').value.trim(),
      routerFallbackNote: document.getElementById('st-fallback').value.trim(),
      done: initial.done,
    };

    if (isEdit) {
      const idx = plan.steps.findIndex((s) => s.id === existing.id);
      if (idx >= 0) plan.steps[idx] = payload;
    } else {
      plan.steps.push(payload);
    }

    closeModal();
    persistAndRender();
    showToast(isEdit ? 'Build step updated' : 'Build step added');
  });
}

function openToolProfileModal(proj, state, ctx) {
  const { openModal, closeModal, persistAndRender, showToast } = ctx;
  const profile = normalizeToolProfile(state.toolProfile);
  const stockOrigin = proj.buildPlan?.stockOrigin || {};

  const homeFields = [
    ['glue_clamps', '🧴 Glue & Clamps'],
    ['fasteners', '🔩 Fasteners & Screws'],
    ['drill', '🔋 Cordless Drill / Driver'],
    ['pull_saw', '🪚 Pull Saw'],
    ['orbital_sander', '💨 Orbital Sander + Vacuum'],
    ['hand_finish', '🖌️ Hand Finishing / Edge Banding'],
    ['trim_router', '🌀 Trim Router (considering purchase)'],
  ];

  const wsFields = [
    ['table_saw', '📐 Table Saw (preferred over tracksaw)'],
    ['jointer_planer', '📏 Jointer & Planer'],
    ['miter_saw', '📐 Miter Saw'],
    ['drill_press', '⚙️ Drill Press'],
    ['bandsaw', '🪵 Bandsaw'],
    ['router', '🌀 Router Certified at Workshop'],
    ['glue_clamps', '🧴 Glue & Clamps (overnight allowed)'],
    ['drill', '🔋 Drill / Driver'],
    ['fasteners', '🔩 Fasteners'],
    ['orbital_sander', '💨 Sander'],
    ['pull_saw', '🪚 Pull Saw'],
    ['hand_finish', '🖌️ Finishing Area'],
  ];

  const ruleFields = [
    ['noSiteStorage', 'No on-site storage (bring pieces back home after each visit)'],
    ['overnightGlueAllowed', 'Overnight glue-up allowed on workshop rack'],
    ['preferTableSawOverTracksaw', 'Prefer table saw over tracksaw for long cuts'],
    ['preferHomeWhenPossible', 'Prefer Home when a step can be done at either location'],
  ];

  openModal(`
    <div class="modal-head">
      <h2>Tools, Rules &amp; Stock Origins</h2>
      <button type="button" class="btn btn-icon" id="modal-close">✕</button>
    </div>
    <form id="tool-profile-form">
      <div class="modal-body">
        <div class="field">
          <label>🏠 Home Tools (saved across all projects)</label>
          <div class="modal-check-grid">
            ${homeFields.map(([k, lbl]) => `
              <label class="modal-check-item">
                <input type="checkbox" data-home-tool="${k}" ${profile.home[k] ? 'checked' : ''} />
                <span>${esc(lbl)}</span>
              </label>`).join('')}
          </div>
        </div>

        <div class="field">
          <label>🏭 Public Workshop Tools &amp; Certifications</label>
          <div class="modal-check-grid">
            ${wsFields.map(([k, lbl]) => `
              <label class="modal-check-item">
                <input type="checkbox" data-ws-tool="${k}" ${profile.workshop[k] ? 'checked' : ''} />
                <span>${esc(lbl)}</span>
              </label>`).join('')}
          </div>
        </div>

        <div class="field">
          <label>Scheduling Rules</label>
          <div style="display:flex; flex-direction:column; gap:6px;">
            ${ruleFields.map(([k, lbl]) => `
              <label class="modal-check-item">
                <input type="checkbox" data-rule="${k}" ${profile.rules[k] ? 'checked' : ''} />
                <span>${esc(lbl)}</span>
              </label>`).join('')}
          </div>
        </div>

        ${(proj.stocks || []).length > 0 ? `
        <div class="field">
          <label>Where Each Material Starts (${esc(proj.name)})</label>
          <div style="display:flex; flex-direction:column; gap:6px;">
            ${proj.stocks.map((stk) => {
              const cur = stockOrigin[stk.id] || inferStockOrigin(stk);
              return `
                <div class="stock-origin-row">
                  <span style="font-size:13px; font-weight:600;">${esc(stk.name)}</span>
                  <select class="select" data-stock-origin="${esc(stk.id)}" style="width:auto; min-height:32px; padding:4px 8px; font-size:12.5px;">
                    <option value="home" ${cur === 'home' ? 'selected' : ''}>🏠 Stored at Home</option>
                    <option value="workshop" ${cur === 'workshop' ? 'selected' : ''}>🏭 Buy / Pull at Workshop</option>
                  </select>
                </div>`;
            }).join('')}
          </div>
        </div>` : ''}
      </div>
      <div class="modal-foot">
        <button type="button" class="btn" id="modal-cancel">Cancel</button>
        <button type="submit" class="btn btn-primary">Save Settings</button>
      </div>
    </form>
  `);

  document.getElementById('modal-close').onclick = closeModal;
  document.getElementById('modal-cancel').onclick = closeModal;

  document.getElementById('tool-profile-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const next = normalizeToolProfile(state.toolProfile);
    document.querySelectorAll('[data-home-tool]').forEach((el) => {
      next.home[el.dataset.homeTool] = el.checked;
    });
    document.querySelectorAll('[data-ws-tool]').forEach((el) => {
      next.workshop[el.dataset.wsTool] = el.checked;
    });
    document.querySelectorAll('[data-rule]').forEach((el) => {
      next.rules[el.dataset.rule] = el.checked;
    });
    state.toolProfile = next;

    const originEls = document.querySelectorAll('[data-stock-origin]');
    if (originEls.length > 0 && proj.buildPlan) {
      proj.buildPlan.stockOrigin = proj.buildPlan.stockOrigin || {};
      originEls.forEach((el) => {
        proj.buildPlan.stockOrigin[el.dataset.stockOrigin] = el.value === 'home' ? 'home' : 'workshop';
      });
    } else if (originEls.length > 0) {
      const nextOrigin = {};
      originEls.forEach((el) => {
        nextOrigin[el.dataset.stockOrigin] = el.value === 'home' ? 'home' : 'workshop';
      });
      proj.buildPlan = { version: 1, stockOrigin: nextOrigin, hardware: [], steps: [], packedItems: {} };
    }

    closeModal();
    persistAndRender();
    showToast('Tool profile & stock origins updated');
  });
}

export function bindPlannerEvents(mainEl, proj, state, ctx) {
  const { persistAndRender, showToast, toggleWakeLock } = ctx;
  state.toolProfile = normalizeToolProfile(state.toolProfile);
  ensureTripBullets(state);

  const findProj = (pid) => (state.projects || []).find((p) => p.id === pid) || proj;

  // Focus inline edit input if active
  if (inlineEdit) {
    const inp = document.getElementById('inline-edit-text') || document.getElementById('hw-edit-name');
    if (inp) {
      inp.focus();
      inp.setSelectionRange(inp.value.length, inp.value.length);
      inp.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') {
          inlineEdit = null;
          persistAndRender();
        }
      });
    }
  }

  document.getElementById('btn-planner-wakelock')?.addEventListener('click', () => toggleWakeLock?.());
  document.getElementById('btn-planner-sync')?.addEventListener('click', () => ctx.openSyncRepoModal?.());
  document.getElementById('btn-planner-print')?.addEventListener('click', () => window.print());
  document.getElementById('btn-planner-add-step')?.addEventListener('click', () => openStepModal(null, proj, ctx));
  document.getElementById('btn-planner-add-empty')?.addEventListener('click', () => openStepModal(null, proj, ctx));

  document.getElementById('btn-planner-autogen')?.addEventListener('click', () => {
    proj.buildPlan = generateStarterBuildPlan(proj);
    persistAndRender();
    showToast(`Generated ${proj.buildPlan.steps.length} build steps from cutlist!`);
  });

  document.getElementById('btn-planner-regen')?.addEventListener('click', () => {
    if (!confirm('Replace current build steps with a freshly auto-generated plan from the cutlist?')) return;
    proj.buildPlan = generateStarterBuildPlan(proj);
    persistAndRender();
    showToast(`Regenerated ${proj.buildPlan.steps.length} build steps`);
  });

  document.getElementById('btn-planner-reset')?.addEventListener('click', () => {
    if (!proj.buildPlan) return;
    if (!confirm('Uncheck all completed steps and packed items for this project?')) return;
    for (const s of proj.buildPlan.steps || []) s.done = false;
    proj.buildPlan.packedItems = {};
    persistAndRender();
    showToast('Build plan checks reset');
  });

  document.getElementById('btn-clear-done-bullets')?.addEventListener('click', () => {
    state.tripBullets = state.tripBullets.filter((b) => !b.done);
    persistAndRender();
    showToast('Cleared completed shared bullets');
  });

  // Live What-If toggles
  const toggleTrimRouter = () => {
    state.toolProfile.home.trim_router = !state.toolProfile.home.trim_router;
    persistAndRender();
    showToast(`Home Trim Router: ${state.toolProfile.home.trim_router ? 'ON (what-if)' : 'OFF'}`);
  };
  document.getElementById('btn-toggle-trim-router')?.addEventListener('click', toggleTrimRouter);
  document.getElementById('btn-whatif-trim')?.addEventListener('click', toggleTrimRouter);

  const toggleWsRouter = () => {
    state.toolProfile.workshop.router = !state.toolProfile.workshop.router;
    persistAndRender();
    showToast(`Workshop Router Certification: ${state.toolProfile.workshop.router ? 'ON' : 'OFF'}`);
  };
  document.getElementById('btn-toggle-ws-router')?.addEventListener('click', toggleWsRouter);
  document.getElementById('btn-whatif-cert')?.addEventListener('click', toggleWsRouter);

  document.getElementById('btn-toggle-overnight')?.addEventListener('click', () => {
    state.toolProfile.rules.overnightGlueAllowed = !state.toolProfile.rules.overnightGlueAllowed;
    persistAndRender();
    showToast(`Overnight Glue-Up at Workshop: ${state.toolProfile.rules.overnightGlueAllowed ? 'Allowed' : 'Disabled'}`);
  });

  document.getElementById('btn-toggle-start-loc')?.addEventListener('click', () => {
    startLocation = startLocation === 'home' ? 'workshop' : 'home';
    persistAndRender();
  });

  document.getElementById('btn-open-tool-profile')?.addEventListener('click', () => {
    openToolProfileModal(proj, state, ctx);
  });

  // Filter chips
  mainEl.querySelectorAll('[data-planner-filter]').forEach((btn) => {
    btn.addEventListener('click', () => {
      plannerFilter = btn.dataset.plannerFilter;
      inlineEdit = null;
      persistAndRender();
    });
  });

  document.getElementById('btn-toggle-completed')?.addEventListener('click', () => {
    showCompleted = !showCompleted;
    persistAndRender();
  });

  // Quick-add bullet forms (Workshop or Home)
  mainEl.querySelectorAll('[data-quick-add-form]').forEach((form) => {
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const loc = form.dataset.quickAddForm === 'workshop' ? 'workshop' : 'home';
      const input = form.querySelector(`[data-quick-input="${loc}"]`);
      const text = input?.value.trim();
      if (!text) return;

      const targetSel = form.querySelector(`[data-quick-target="${loc}"]`);
      const targetVal = targetSel ? targetSel.value : proj.id;

      if (targetVal === '__shared__') {
        state.tripBullets.push({ id: uid('blt'), text, location: loc, done: false });
        showToast(`Added shared ${loc} bullet`);
      } else {
        const targetProj = findProj(targetVal);
        const plan = ensurePlan(targetProj);
        plan.steps.push({
          id: uid('step'),
          title: text,
          phase: 'prep',
          locationPref: loc,
          requiredTools: [],
          dependsOn: [],
          partIds: [],
          carryItems: [],
          overnightCure: false,
          createsAssembly: '',
          notes: '',
          routerFallbackNote: '',
          done: false,
          userAdded: true,
        });
        multiSelectedIds.add(targetProj.id);
        saveActiveSelection(state);
        showToast(`Added to ${targetProj.name}`);
      }
      persistAndRender();
    });
  });

  // Inline edit submit / cancel
  mainEl.querySelector('[data-inline-edit-form]')?.addEventListener('submit', (e) => {
    e.preventDefault();
    if (!inlineEdit) return;
    const text = document.getElementById('inline-edit-text')?.value.trim();
    const loc = document.getElementById('inline-edit-loc')?.value;
    if (!text) return;

    if (inlineEdit.kind === 'bullet') {
      const b = state.tripBullets.find((x) => x.id === inlineEdit.id);
      if (b) {
        b.text = text;
        b.location = loc === 'workshop' ? 'workshop' : 'home';
      }
    } else {
      const targetProj = findProj(inlineEdit.projectId);
      const st = targetProj?.buildPlan?.steps?.find((x) => x.id === inlineEdit.id);
      if (st) {
        st.title = text;
        if (loc === 'home' || loc === 'workshop' || loc === 'auto') st.locationPref = loc;
      }
    }
    inlineEdit = null;
    persistAndRender();
    showToast('Updated');
  });

  document.getElementById('btn-inline-cancel')?.addEventListener('click', () => {
    inlineEdit = null;
    persistAndRender();
  });

  // Start inline edit on step
  mainEl.querySelectorAll('[data-inline-edit-step]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const targetProj = findProj(btn.dataset.projId);
      const st = targetProj?.buildPlan?.steps?.find((s) => s.id === btn.dataset.inlineEditStep);
      if (!st) return;
      inlineEdit = { kind: 'step', projectId: targetProj.id, id: st.id, text: st.title, loc: st.locationPref || 'auto' };
      persistAndRender();
    });
  });

  // Start inline edit on shared bullet
  mainEl.querySelectorAll('[data-inline-edit-bullet]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const b = state.tripBullets.find((x) => x.id === btn.dataset.inlineEditBullet);
      if (!b) return;
      inlineEdit = { kind: 'bullet', projectId: null, id: b.id, text: b.text, loc: b.location || 'home' };
      persistAndRender();
    });
  });

  // Toggle step completion (works across all projects!)
  mainEl.querySelectorAll('[data-toggle-step]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const targetProj = findProj(btn.dataset.projId);
      const step = targetProj?.buildPlan?.steps?.find((s) => s.id === btn.dataset.toggleStep);
      if (!step) return;
      step.done = !step.done;
      persistAndRender();
    });
  });

  // Toggle shared bullet completion
  mainEl.querySelectorAll('[data-toggle-bullet]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const b = state.tripBullets.find((x) => x.id === btn.dataset.toggleBullet);
      if (!b) return;
      b.done = !b.done;
      persistAndRender();
    });
  });

  // Toggle packing checkbox (per project)
  mainEl.querySelectorAll('[data-toggle-pack]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const targetProj = findProj(btn.dataset.projId);
      if (!targetProj?.buildPlan) return;
      targetProj.buildPlan.packedItems = targetProj.buildPlan.packedItems || {};
      const key = btn.dataset.togglePack;
      if (targetProj.buildPlan.packedItems[key]) delete targetProj.buildPlan.packedItems[key];
      else targetProj.buildPlan.packedItems[key] = true;
      persistAndRender();
    });
  });

  // Toggle shared carry item packing checkbox
  mainEl.querySelectorAll('[data-toggle-shared-pack]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.tripPackedCarry = state.tripPackedCarry || {};
      const key = btn.dataset.toggleSharedPack;
      if (state.tripPackedCarry[key]) delete state.tripPackedCarry[key];
      else state.tripPackedCarry[key] = true;
      persistAndRender();
    });
  });

  // Cycle location preference for step
  mainEl.querySelectorAll('[data-cycle-loc]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const targetProj = findProj(btn.dataset.projId);
      const step = targetProj?.buildPlan?.steps?.find((s) => s.id === btn.dataset.cycleLoc);
      if (!step) return;
      const order = ['auto', 'home', 'workshop'];
      const cur = order.includes(step.locationPref) ? step.locationPref : 'auto';
      step.locationPref = order[(order.indexOf(cur) + 1) % order.length];
      persistAndRender();
    });
  });

  // Cycle location for shared bullet
  mainEl.querySelectorAll('[data-cycle-bullet-loc]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const b = state.tripBullets.find((x) => x.id === btn.dataset.cycleBulletLoc);
      if (!b) return;
      b.location = b.location === 'workshop' ? 'home' : 'workshop';
      persistAndRender();
    });
  });

  // Reorder step up/down (single-project view)
  mainEl.querySelectorAll('[data-move-step]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const steps = proj.buildPlan?.steps;
      if (!steps) return;
      const idx = steps.findIndex((s) => s.id === btn.dataset.moveStep);
      const dir = Number(btn.dataset.moveDir);
      const target = idx + dir;
      if (idx < 0 || target < 0 || target >= steps.length) return;
      const [moved] = steps.splice(idx, 1);
      steps.splice(target, 0, moved);
      persistAndRender();
    });
  });

  // Open full step modal (works across projects!)
  mainEl.querySelectorAll('[data-edit-step]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const targetProj = findProj(btn.dataset.projId);
      const step = targetProj?.buildPlan?.steps?.find((s) => s.id === btn.dataset.editStep);
      if (step) openStepModal(step, targetProj, ctx);
    });
  });

  // Delete step (no confirm needed for simple quick bullets)
  mainEl.querySelectorAll('[data-del-step]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const targetProj = findProj(btn.dataset.projId);
      if (!targetProj?.buildPlan?.steps) return;
      const id = btn.dataset.delStep;
      const st = targetProj.buildPlan.steps.find((s) => s.id === id);
      if (!st) return;
      if (!isSimpleBulletStep(st) && !confirm(`Delete step "${st.title}"?`)) return;
      targetProj.buildPlan.steps = targetProj.buildPlan.steps.filter((s) => s.id !== id);
      for (const s of targetProj.buildPlan.steps) {
        if (Array.isArray(s.dependsOn)) s.dependsOn = s.dependsOn.filter((d) => d !== id);
      }
      persistAndRender();
      showToast('Removed');
    });
  });

  // Delete shared bullet
  mainEl.querySelectorAll('[data-del-bullet]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.tripBullets = state.tripBullets.filter((b) => b.id !== btn.dataset.delBullet);
      persistAndRender();
      showToast('Bullet removed');
    });
  });

  // Multi-project selection checkboxes (persisted in state.plannerActiveProjectIds)
  mainEl.querySelectorAll('[data-multi-proj]').forEach((el) => {
    el.addEventListener('change', () => {
      const pid = el.dataset.multiProj;
      if (el.checked) multiSelectedIds.add(pid);
      else multiSelectedIds.delete(pid);
      saveActiveSelection(state);
      persistAndRender();
    });
  });

  document.getElementById('btn-sel-all')?.addEventListener('click', () => {
    multiSelectedIds = new Set((state.projects || []).map((p) => p.id));
    saveActiveSelection(state);
    persistAndRender();
  });

  document.getElementById('btn-sel-none')?.addEventListener('click', () => {
    multiSelectedIds = new Set();
    saveActiveSelection(state);
    persistAndRender();
  });

  document.getElementById('btn-sel-planned')?.addEventListener('click', () => {
    multiSelectedIds = new Set((state.projects || []).filter((p) => p.buildPlan?.steps?.length).map((p) => p.id));
    saveActiveSelection(state);
    persistAndRender();
  });

  document.getElementById('btn-gen-missing-plans')?.addEventListener('click', () => {
    let count = 0;
    for (const p of state.projects || []) {
      if (multiSelectedIds.has(p.id) && !p.buildPlan?.steps?.length) {
        p.buildPlan = generateStarterBuildPlan(p);
        count++;
      }
    }
    persistAndRender();
    showToast(`Generated build plan for ${count} project${count === 1 ? '' : 's'}`);
  });

  // ---- Shopping List Events ----
  document.getElementById('hw-add-form')?.addEventListener('submit', (e) => {
    e.preventDefault();
    const name = document.getElementById('hw-add-name')?.value.trim();
    if (!name) return;
    const qty = document.getElementById('hw-add-qty')?.value.trim() || '';
    const category = document.getElementById('hw-add-cat')?.value || inferHardwareCategory(name);
    const targetEl = document.getElementById('hw-add-target');
    const targetVal = targetEl ? targetEl.value : proj.id;
    const entry = { id: uid('hw'), name, qty, category, note: '', checked: false, userAdded: true };

    if (targetVal === '__shared__') {
      ensureSharedShopping(state).push(entry);
      showToast('Added to shared shopping list');
    } else {
      const targetProj = findProj(targetVal);
      ensureHardware(targetProj).push(entry);
      multiSelectedIds.add(targetProj.id);
      saveActiveSelection(state);
      showToast(`Added to ${targetProj.name} shopping list`);
    }
    persistAndRender();
  });

  document.getElementById('btn-regen-hw')?.addEventListener('click', () => {
    const plan = ensurePlan(proj);
    if (plan.hardware?.length && !confirm(`Replace "${proj.name}" shopping list with an auto-generated hardware & consumables list?`)) return;
    plan.hardware = generateStarterHardwareList(proj);
    persistAndRender();
    showToast(`Generated ${plan.hardware.length} shopping items`);
  });

  document.getElementById('btn-clear-shared-hw')?.addEventListener('click', () => {
    state.shoppingItems = ensureSharedShopping(state).filter((it) => !it.checked);
    persistAndRender();
    showToast('Cleared checked shared items');
  });

  mainEl.querySelectorAll('[data-toggle-hw]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const targetProj = findProj(btn.dataset.projId);
      const item = ensureHardware(targetProj).find((x) => x.id === btn.dataset.toggleHw);
      if (!item) return;
      item.checked = !item.checked;
      persistAndRender();
    });
  });

  mainEl.querySelectorAll('[data-toggle-shared-hw]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const item = ensureSharedShopping(state).find((x) => x.id === btn.dataset.toggleSharedHw);
      if (!item) return;
      item.checked = !item.checked;
      persistAndRender();
    });
  });

  mainEl.querySelectorAll('[data-edit-hw]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const targetProj = findProj(btn.dataset.projId);
      const item = ensureHardware(targetProj).find((x) => x.id === btn.dataset.editHw);
      if (!item) return;
      inlineEdit = {
        kind: 'hw',
        projectId: targetProj.id,
        id: item.id,
        text: item.name,
        qty: item.qty || '',
        category: item.category || 'consumables',
        note: item.note || '',
      };
      persistAndRender();
    });
  });

  mainEl.querySelectorAll('[data-edit-shared-hw]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const item = ensureSharedShopping(state).find((x) => x.id === btn.dataset.editSharedHw);
      if (!item) return;
      inlineEdit = {
        kind: 'shared_hw',
        projectId: null,
        id: item.id,
        text: item.name,
        qty: item.qty || '',
        category: item.category || 'consumables',
        note: item.note || '',
      };
      persistAndRender();
    });
  });

  document.getElementById('hw-edit-form')?.addEventListener('submit', (e) => {
    e.preventDefault();
    if (!inlineEdit) return;
    const name = document.getElementById('hw-edit-name')?.value.trim();
    if (!name) return;
    const qty = document.getElementById('hw-edit-qty')?.value.trim() || '';
    const category = document.getElementById('hw-edit-cat')?.value || 'consumables';
    const note = document.getElementById('hw-edit-note')?.value.trim() || '';
    if (inlineEdit.kind === 'shared_hw') {
      const item = ensureSharedShopping(state).find((x) => x.id === inlineEdit.id);
      if (item) Object.assign(item, { name, qty, category, note });
    } else {
      const targetProj = findProj(inlineEdit.projectId);
      const item = ensureHardware(targetProj).find((x) => x.id === inlineEdit.id);
      if (item) Object.assign(item, { name, qty, category, note });
    }
    inlineEdit = null;
    persistAndRender();
    showToast('Shopping item updated');
  });

  mainEl.querySelectorAll('[data-del-hw]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const targetProj = findProj(btn.dataset.projId);
      if (!targetProj?.buildPlan) return;
      targetProj.buildPlan.hardware = ensureHardware(targetProj).filter((x) => x.id !== btn.dataset.delHw);
      persistAndRender();
      showToast('Item removed');
    });
  });

  mainEl.querySelectorAll('[data-del-shared-hw]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.shoppingItems = ensureSharedShopping(state).filter((x) => x.id !== btn.dataset.delSharedHw);
      persistAndRender();
      showToast('Item removed');
    });
  });
}
