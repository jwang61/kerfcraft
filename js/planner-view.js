/**
 * planner-view.js — Interactive Build & Trip Planner UI for KerfCraft.
 * Renders the Home vs. Public Workshop schedule, blocked-step what-if controls,
 * per-visit packing/transport manifests, multi-project trip aggregator, and modals.
 */

import {
  TOOL_CATALOG,
  TOOL_BY_ID,
  PHASES,
  PHASE_BY_ID,
  normalizeToolProfile,
  normalizeBuildPlan,
  generateStarterBuildPlan,
  computeBuildSchedule,
  computeCombinedWorkshopTrip,
  inferStockOrigin,
} from './build-planner.js';
import { PART_PALETTE, uid } from './store.js';

// Module-local UI view state
let plannerFilter = 'all'; // 'all' | 'home' | 'workshop' | 'packing' | 'multi'
let startLocation = 'home'; // 'home' | 'workshop'
let showCompleted = false;
let multiSelectedIds = new Set();

function esc(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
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
          <button type="button" class="pack-row ${packed ? 'is-packed' : ''}" data-toggle-pack="${esc(key)}">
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
      <button type="button" class="pack-row pack-row-carry ${packed ? 'is-packed' : ''}" data-toggle-pack="${esc(key)}">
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
          <div class="transport-box-head">
            <span>🛒 On-Site / Pickup at Workshop</span>
          </div>
          <div class="transport-list">${pickupRows}</div>
          <div class="transport-box-head" style="margin-top:10px; border-top:1px solid var(--border); padding-top:8px;">
            <span>🏠 Leave at Home</span>
          </div>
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

function renderStepRow(step, ctx) {
  const { proj, profile, partById, stepById, indexInPlan, totalInPlan, readonly = false } = ctx;
  const phase = PHASE_BY_ID.get(step.phase) || PHASES[0];
  const locPref = step.locationPref || 'auto';
  const locLabel = locPref === 'home' ? '🏠' : (locPref === 'workshop' ? '🏭' : 'Auto');
  const locTitle = `Location pref: ${locPref} (click to cycle Auto / Home / Workshop)`;
  const deps = (step.dependsOn || [])
    .map((id) => stepById.get(id)?.title)
    .filter(Boolean);

  return `
    <div class="shop-cut-row planner-step-row ${step.done ? 'is-done' : ''}" data-step-id="${esc(step.id)}">
      <button type="button" class="shop-check planner-check-btn" data-toggle-step="${esc(step.id)}" aria-label="${step.done ? 'Mark incomplete' : 'Mark complete'}">${step.done ? '✓' : ''}</button>
      <div class="shop-cut-info">
        <div class="planner-step-head">
          <span class="shop-cut-name">${esc(step.title)}</span>
          <span class="phase-pill">${phase.icon} ${esc(phase.label)}</span>
          ${step.overnightCure ? `<span class="phase-pill phase-overnight">🌙 Overnight Cure</span>` : ''}
          ${step.createsAssembly ? `<span class="phase-pill">📦 Creates: ${esc(step.createsAssembly)}</span>` : ''}
        </div>
        <div class="planner-chip-row">
          ${renderToolPills(step.requiredTools, profile)}
        </div>
        ${renderPartSwatches(step.partIds, partById)}
        ${deps.length > 0 ? `<div class="planner-meta">After: ${esc(deps.join(' · '))}</div>` : ''}
        ${step.eligibility?.warning ? `<div class="planner-warn">⚠️ ${esc(step.eligibility.warning)}</div>` : ''}
        ${step.cycleForced ? `<div class="planner-warn">⚠️ Dependency cycle detected — scheduled manually to break loop.</div>` : ''}
        ${step.notes ? `<div class="planner-note">${esc(step.notes)}</div>` : ''}
        ${step.routerFallbackNote ? `<div class="planner-fallback">💡 ${esc(step.routerFallbackNote)}</div>` : ''}
      </div>
      ${readonly ? '' : `
      <div class="planner-step-actions no-print">
        <button type="button" class="btn btn-sm" data-cycle-loc="${esc(step.id)}" title="${esc(locTitle)}">${locLabel}</button>
        <button type="button" class="btn btn-sm btn-icon-sm" data-move-step="${esc(step.id)}" data-move-dir="-1" title="Move up" ${indexInPlan <= 0 ? 'disabled' : ''}>↑</button>
        <button type="button" class="btn btn-sm btn-icon-sm" data-move-step="${esc(step.id)}" data-move-dir="1" title="Move down" ${indexInPlan >= totalInPlan - 1 ? 'disabled' : ''}>↓</button>
        <button type="button" class="btn btn-sm" data-edit-step="${esc(step.id)}">Edit</button>
        <button type="button" class="btn btn-sm btn-danger" data-del-step="${esc(step.id)}" title="Delete step">✕</button>
      </div>`}
    </div>`;
}

function renderMultiProjectTrip(state, profile, fmtDim) {
  const projects = state.projects || [];
  if (multiSelectedIds.size === 0) {
    for (const p of projects) multiSelectedIds.add(p.id);
  }
  const activeProj = projects.find((p) => p.id === state.activeProjectId) || projects[0];
  const combined = computeCombinedWorkshopTrip(projects, [...multiSelectedIds], profile);

  const projChecks = projects.map((p) => {
    const checked = multiSelectedIds.has(p.id);
    const hasPlan = Boolean(p.buildPlan?.steps?.length);
    return `
      <label class="multi-proj-chip ${checked ? 'is-active' : ''}">
        <input type="checkbox" data-multi-proj="${esc(p.id)}" ${checked ? 'checked' : ''} />
        <span>${esc(p.name)}</span>
        ${!hasPlan ? `<span class="transport-meta">(no plan yet)</span>` : ''}
      </label>`;
  }).join('');

  const missingPlanProjects = projects.filter((p) => multiSelectedIds.has(p.id) && !p.buildPlan?.steps?.length);

  return `
    <section class="card">
      <div class="card-header">
        <h2 class="card-title">🌐 Multi-Project Workshop Trip Planner</h2>
        ${combined.maxLengthMm > 0 ? `<span class="pill pill-sheet">Longest piece: ${esc(fmtDim(combined.maxLengthMm, activeProj))}</span>` : ''}
      </div>
      <div class="card-body">
        <p style="margin:0 0 10px; font-size:13.5px; color:var(--ink-soft);">
          Select which projects to combine into your next workshop visit. Pulls each project's next scheduled workshop session into one packing sheet.
        </p>
        <div class="preset-chips" style="margin-bottom:14px;">${projChecks}</div>
        ${missingPlanProjects.length > 0 ? `
          <div class="alert alert-info">
            <strong>Tip:</strong> ${missingPlanProjects.map((p) => esc(p.name)).join(', ')} ${missingPlanProjects.length === 1 ? 'has' : 'have'} no build plan yet.
            <button type="button" class="btn btn-sm btn-primary" id="btn-gen-missing-plans" style="margin-left:8px;">✨ Auto-Generate Missing Plan(s)</button>
          </div>` : ''}

        <div class="transport-grid">
          <div class="transport-box">
            <div class="transport-box-head"><span>📦 Combined Bring from Home (${combined.bringFromHome.length + combined.carryItems.length})</span></div>
            <div class="transport-list">
              ${combined.bringFromHome.length === 0 && combined.carryItems.length === 0
                ? `<div class="transport-empty">Nothing to bring from home for the selected projects.</div>`
                : [
                    ...combined.bringFromHome.map((it) => `
                      <div class="transport-item">
                        <span><strong>${esc(it.name)}</strong>${it.qty > 1 ? ` ×${it.qty}` : ''} <span class="transport-meta">(${esc(it.projectName)})</span></span>
                        <span class="pack-dim">${esc(fmtPartDim(it, activeProj, fmtDim))}</span>
                      </div>`),
                    ...combined.carryItems.map((ci) => `
                      <div class="transport-item">
                        <span>🎒 ${esc(ci)}</span>
                        <span class="transport-meta">Tool / Gear</span>
                      </div>`),
                  ].join('')}
            </div>
          </div>
          <div class="transport-box">
            <div class="transport-box-head"><span>🛒 Combined On-Site / Overnight Pickups</span></div>
            <div class="transport-list">
              ${combined.onSiteOrPickup.length === 0
                ? `<div class="transport-empty">None.</div>`
                : combined.onSiteOrPickup.map((it) => `
                    <div class="transport-item">
                      <span>${it.reason === 'overnight_pickup' ? '🌙' : '🛒'} <strong>${esc(it.name)}</strong> <span class="transport-meta">(${esc(it.projectName)})</span></span>
                      <span class="transport-meta">${it.reason === 'overnight_pickup' ? 'Overnight pickup' : 'Buy/pull'}</span>
                    </div>`).join('')}
            </div>
            <div class="transport-box-head" style="margin-top:10px; border-top:1px solid var(--border); padding-top:8px;"><span>🏠 Leave at Home</span></div>
            <div class="transport-list">
              ${combined.leaveAtHome.length === 0
                ? `<div class="transport-empty">None.</div>`
                : combined.leaveAtHome.map((it) => `
                    <div class="transport-item">
                      <span>${it.isReference ? '🧊' : '🏠'} <strong>${esc(it.name)}</strong> <span class="transport-meta">(${esc(it.projectName)})</span></span>
                      <span class="transport-meta">${esc(it.reason || '')}</span>
                    </div>`).join('')}
            </div>
          </div>
        </div>

        <div class="transport-return" style="margin-top:12px;">
          <div class="transport-box-head"><span>🚗 Bring Home After Combined Visit</span></div>
          <div class="transport-list transport-list-inline">
            ${combined.bringHomeAfter.length === 0
              ? `<div class="transport-empty">${combined.leaveOvernight.length > 0 ? 'All active pieces left on overnight glue rack.' : 'Nothing to haul back.'}</div>`
              : combined.bringHomeAfter.map((it) => `
                  <div class="transport-item">
                    <span>🚗 <strong>${esc(it.name)}</strong> <span class="transport-meta">(${esc(it.projectName)})</span></span>
                  </div>`).join('')}
          </div>
        </div>

        ${combined.stepsByProject.length > 0 ? `
          <div style="margin-top:16px;">
            <h3 style="margin:0 0 8px; font-size:14px;">Combined Workshop Checklist</h3>
            ${combined.stepsByProject.map((grp) => `
              <div class="multi-group">
                <div class="multi-group-title">${esc(grp.projectName)} — ${esc(grp.visitTitle)}${grp.hasOvernightBoundary ? ' · 🌙 Overnight Glue' : ''}</div>
                ${grp.steps.map((s) => `
                  <div class="transport-item">
                    <span>${s.done ? '✓' : '☐'} <strong>${esc(s.title)}</strong></span>
                    <span class="transport-meta">${(s.requiredTools || []).map((tid) => TOOL_BY_ID.get(tid)?.label || tid).join(', ')}</span>
                  </div>`).join('')}
              </div>`).join('')}
          </div>` : ''}
      </div>
    </section>`;
}

export function renderPlannerView(proj, state, ctx) {
  const { fmtDim, isWakeLockActive } = ctx;
  const profile = normalizeToolProfile(state.toolProfile);
  const plan = proj.buildPlan ? normalizeBuildPlan(proj.buildPlan, proj) : null;
  const hasSteps = Boolean(plan && plan.steps.length > 0);
  const schedule = computeBuildSchedule(proj, profile, { startLocation });
  const partById = new Map((proj.parts || []).map((p) => [p.id, p]));
  const stepById = new Map((plan?.steps || []).map((s) => [s.id, s]));
  const planIndexById = new Map((plan?.steps || []).map((s, i) => [s.id, i]));

  const awakeActive = Boolean(isWakeLockActive?.());
  const pct = schedule.summary.totalSteps > 0
    ? Math.round((schedule.summary.doneSteps / schedule.summary.totalSteps) * 100)
    : 0;

  const headerHtml = `
    <div class="page-header">
      <div>
        <h1>Build &amp; Trip Planner</h1>
        <p>Orders every task between <strong>Home</strong> and your <strong>Public Workshop</strong>, flags tool/certification gates, and tells you what to pack vs. leave at home.</p>
      </div>
      <div class="header-actions no-print">
        ${'wakeLock' in navigator ? `<button class="btn ${awakeActive ? 'btn-success' : ''}" id="btn-planner-wakelock">${awakeActive ? '🔆 Screen Awake ON' : '🔆 Keep Screen Awake'}</button>` : ''}
        <button class="btn" id="btn-planner-print">🖨️ Print Trip Sheet</button>
        <button class="btn btn-primary" id="btn-planner-add-step">+ Add Step</button>
      </div>
    </div>`;

  const toolbarHtml = `
    <div class="planner-toolbar no-print">
      <div class="tool-seg-group" role="group" aria-label="What-If Tool Toggles">
        <button type="button" class="chip ${profile.home.trim_router ? 'is-active' : ''}" id="btn-toggle-trim-router" title="What-if: turn on if you buy a trim router for home">
          🌀 Home Trim Router: ${profile.home.trim_router ? 'ON' : 'OFF'}
        </button>
        <button type="button" class="chip ${profile.workshop.router ? 'is-active' : ''}" id="btn-toggle-ws-router" title="Toggle once you are certified on the workshop router">
          🔁 Workshop Router Cert: ${profile.workshop.router ? 'ON' : 'OFF'}
        </button>
        <button type="button" class="chip ${profile.rules.overnightGlueAllowed ? 'is-active' : ''}" id="btn-toggle-overnight">
          🌙 Overnight Glue-Up: ${profile.rules.overnightGlueAllowed ? 'ON' : 'OFF'}
        </button>
        <button type="button" class="chip" id="btn-toggle-start-loc" title="Toggle which location you are starting at next">
          📍 Next up: ${startLocation === 'home' ? '🏠 Home' : '🏭 Workshop'}
        </button>
        <button type="button" class="chip" id="btn-open-tool-profile">⚙️ All Tools &amp; Stock Origins</button>
      </div>
      <div class="tool-seg-group" role="group" aria-label="Planner Filter">
        <button type="button" class="chip ${plannerFilter === 'all' ? 'is-active' : ''}" data-planner-filter="all">All Sessions</button>
        <button type="button" class="chip ${plannerFilter === 'home' ? 'is-active' : ''}" data-planner-filter="home">🏠 Home</button>
        <button type="button" class="chip ${plannerFilter === 'workshop' ? 'is-active' : ''}" data-planner-filter="workshop">🏭 Workshop</button>
        <button type="button" class="chip ${plannerFilter === 'packing' ? 'is-active' : ''}" data-planner-filter="packing">📦 Packing Only</button>
        <button type="button" class="chip ${plannerFilter === 'multi' ? 'is-active' : ''}" data-planner-filter="multi">🌐 Multi-Project Trip</button>
      </div>
    </div>`;

  const kpiHtml = `
    <div class="kpi-grid">
      <div class="kpi-card">
        <div class="kpi-label">Build Progress</div>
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

  if (plannerFilter === 'multi') {
    return `${headerHtml}${toolbarHtml}${renderMultiProjectTrip(state, profile, fmtDim)}`;
  }

  if (!hasSteps) {
    return `
      ${headerHtml}
      ${toolbarHtml}
      <div class="card">
        <div class="empty-state">
          <p style="margin:0 0 6px; font-size:16px; font-weight:700; color:var(--ink);">No build plan for "${esc(proj.name)}" yet</p>
          <p style="margin:0 0 16px;">Auto-generate a Home vs. Workshop sequence directly from your cutlist, stock materials, and joinery notes — or add steps manually.</p>
          <div style="display:flex; justify-content:center; flex-wrap:wrap; gap:10px;">
            <button type="button" class="btn btn-primary" id="btn-planner-autogen">✨ Auto-Generate Plan from Cutlist</button>
            <button type="button" class="btn" id="btn-planner-add-empty">+ Add First Step Manually</button>
          </div>
        </div>
      </div>`;
  }

  const cycleWarnHtml = schedule.hasCycleWarning
    ? `<div class="alert alert-warn"><strong>⚠️ Dependency cycle detected:</strong> One or more steps depend on each other in a loop. Review prerequisite checkboxes in Edit Step to fix the order.</div>`
    : '';

  const blockedHtml = schedule.blockedSteps.length > 0
    ? `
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
                <button type="button" class="btn btn-sm" data-edit-step="${esc(st.id)}">Edit Step</button>
              </div>
            </div>`).join('')}
        </div>
      </section>`
    : '';

  const visibleSessions = schedule.sessions.filter((sess) => {
    if (plannerFilter === 'home') return sess.location === 'home';
    if (plannerFilter === 'workshop' || plannerFilter === 'packing') return sess.location === 'workshop';
    return true;
  });

  const sessionsHtml = visibleSessions.length === 0
    ? `<div class="card"><div class="empty-state">${schedule.summary.remainingSteps === 0 ? '🎉 All build steps are completed!' : 'No sessions match the current filter.'}</div></div>`
    : visibleSessions.map((sess) => {
        const isWs = sess.location === 'workshop';
        const showChecklist = plannerFilter !== 'packing';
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
            ${showChecklist ? `
              <div class="shop-cut-list">
                ${sess.steps.map((st) => renderStepRow(st, {
                  proj,
                  profile,
                  partById,
                  stepById,
                  indexInPlan: planIndexById.get(st.id) ?? 0,
                  totalInPlan: plan.steps.length,
                })).join('')}
              </div>` : ''}
          </section>`;
      }).join('');

  const completedHtml = `
    <section class="card no-print" style="margin-top:16px;">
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

  return `
    ${headerHtml}
    ${toolbarHtml}
    ${kpiHtml}
    <div class="progress-wrap" style="padding:10px 14px; margin-bottom:14px;">
      <div class="progress-bar-track" style="margin-top:0;">
        <div class="progress-bar-fill" style="width:${pct}%;"></div>
      </div>
    </div>
    ${cycleWarnHtml}
    ${blockedHtml}
    ${sessionsHtml}
    ${completedHtml}
  `;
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
      <h2>${isEdit ? 'Edit Build Step' : 'Add Build Step'}</h2>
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
          <input class="input" id="st-fallback" value="${esc(initial.routerFallbackNote || '')}" placeholder="e.g. Can cut stopped dado with chisel cleanup or wait for trim router" />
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
    const carryItems = document.getElementById('st-carry').value
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);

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
  const profile = normalizeToolProfile(state.toolProfile);
  state.toolProfile = profile;

  document.getElementById('btn-planner-wakelock')?.addEventListener('click', () => {
    toggleWakeLock?.();
  });

  document.getElementById('btn-planner-print')?.addEventListener('click', () => window.print());

  document.getElementById('btn-planner-add-step')?.addEventListener('click', () => {
    openStepModal(null, proj, ctx);
  });
  document.getElementById('btn-planner-add-empty')?.addEventListener('click', () => {
    openStepModal(null, proj, ctx);
  });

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
      persistAndRender();
    });
  });

  // Toggle completed section
  document.getElementById('btn-toggle-completed')?.addEventListener('click', () => {
    showCompleted = !showCompleted;
    persistAndRender();
  });

  // Toggle step completion
  mainEl.querySelectorAll('[data-toggle-step]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const step = proj.buildPlan?.steps?.find((s) => s.id === btn.dataset.toggleStep);
      if (!step) return;
      step.done = !step.done;
      persistAndRender();
    });
  });

  // Toggle packing checkbox
  mainEl.querySelectorAll('[data-toggle-pack]').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (!proj.buildPlan) return;
      proj.buildPlan.packedItems = proj.buildPlan.packedItems || {};
      const key = btn.dataset.togglePack;
      if (proj.buildPlan.packedItems[key]) delete proj.buildPlan.packedItems[key];
      else proj.buildPlan.packedItems[key] = true;
      persistAndRender();
    });
  });

  // Cycle location preference
  mainEl.querySelectorAll('[data-cycle-loc]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const step = proj.buildPlan?.steps?.find((s) => s.id === btn.dataset.cycleLoc);
      if (!step) return;
      const order = ['auto', 'home', 'workshop'];
      const cur = order.includes(step.locationPref) ? step.locationPref : 'auto';
      step.locationPref = order[(order.indexOf(cur) + 1) % order.length];
      persistAndRender();
    });
  });

  // Reorder step up/down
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

  // Edit step
  mainEl.querySelectorAll('[data-edit-step]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const step = proj.buildPlan?.steps?.find((s) => s.id === btn.dataset.editStep);
      if (step) openStepModal(step, proj, ctx);
    });
  });

  // Delete step
  mainEl.querySelectorAll('[data-del-step]').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (!proj.buildPlan?.steps) return;
      const id = btn.dataset.delStep;
      const st = proj.buildPlan.steps.find((s) => s.id === id);
      if (!st || !confirm(`Delete step "${st.title}"?`)) return;
      proj.buildPlan.steps = proj.buildPlan.steps.filter((s) => s.id !== id);
      // Clean dangling dependsOn refs
      for (const s of proj.buildPlan.steps) {
        if (Array.isArray(s.dependsOn)) s.dependsOn = s.dependsOn.filter((d) => d !== id);
      }
      persistAndRender();
      showToast('Step deleted');
    });
  });

  // Multi-project trip checkboxes
  mainEl.querySelectorAll('[data-multi-proj]').forEach((el) => {
    el.addEventListener('change', () => {
      const pid = el.dataset.multiProj;
      if (el.checked) multiSelectedIds.add(pid);
      else multiSelectedIds.delete(pid);
      persistAndRender();
    });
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
}
