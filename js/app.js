/**
 * app.js — Main reactive UI controller for KerfCraft woodworking cutlist PWA.
 */

import {
  parseDimension,
  formatDimension,
  formatArea,
  formatLinearTotal,
  unitPlaceholder,
  MM_PER_INCH,
} from './units.js';
import {
  loadState,
  saveState,
  requestPersistentStorage,
  encodeShareToken,
  decodeShareToken,
  createBlankProject,
  createSampleProject,
  computeProjectPlan,
  parseImportedJson,
  findMatchingProject,
  upsertProjectFromImport,
  buildProjectExportPayload,
  buildAllProjectsBackupPayload,
  buildCsvExport,
  STOCK_PRESETS,
  PART_PALETTE,
  uid,
} from './store.js';
import { renderSheetSvg, renderBoardSvg } from './diagrams.js';
import {
  ORIENTATIONS,
  buildAssemblyBoxes,
  computeBoundingBox,
  computeClearanceBetween,
  getOrientedDims,
  applyStretchPlane,
  computeAutoAdjustPlane,
  applyStockThicknessChange,
} from './assembly-math.js';
import { AssemblyViewer3D } from './viewer-3d.js';
import { computeBuildSchedule } from './build-planner.js';
import { renderPlannerView, bindPlannerEvents } from './planner-view.js';

// ---------- App State ----------
let state = loadState();
let activeView = 'build'; // 'build' | 'assembly3d' | 'layouts' | 'shop' | 'planner' | 'export'
let selectedPartId = null;
let layoutMaterialFilter = 'all';
let shopFilter = 'remaining'; // 'remaining' | 'all' | 'done'
let wakeLockSentinel = null;
let deferredInstallPrompt = null;
let modalDirty = false;

// 3D Assembly Workspace state
let viewer3d = null;
let selected3dIds = new Set();
let toolMode3d = 'extrude'; // 'extrude' | 'move' | 'ruler'
let multiSelect3d = false;
let autoAdjust3d = true;
let showOverallRulers3d = true;
let xray3d = false;
let explode3d = 0;
let fitOnNext3dMount = true;
let undoStack3d = []; // per-active-project snapshots: [{ parts, assembly3d }]
let dragStartSnapshot = null;

// DOM refs
const mainEl = document.getElementById('app-main');
const modalBackdrop = document.getElementById('modal-backdrop');
const modalBox = document.getElementById('modal-box');
const toastEl = document.getElementById('toast');
const desktopProjSel = document.getElementById('desktop-project-select');
const mobileProjSel = document.getElementById('mobile-project-select');
const jsonFileInput = document.getElementById('json-file-input');

// ---------- Helpers ----------
function esc(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function getActiveProject() {
  let proj = state.projects.find((p) => p.id === state.activeProjectId);
  if (!proj) {
    proj = state.projects[0];
    state.activeProjectId = proj.id;
  }
  return proj;
}

function persistAndRender() {
  const proj = getActiveProject();
  proj.updatedAt = new Date().toISOString();
  saveState(state);
  render();
}

let toastTimer = null;
function showToast(msg) {
  toastEl.textContent = msg;
  toastEl.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toastEl.classList.remove('show'), 2600);
}

function fmtDim(mm, proj = getActiveProject()) {
  return formatDimension(mm, proj.settings.unit, proj.settings.fractionPrecision);
}

function fmtMoney(amount) {
  return `$${Number(amount || 0).toFixed(2)}`;
}

function edgeBandingBadges(eb) {
  if (!eb) return '<span style="color:var(--ink-muted)">—</span>';
  const sides = [
    ['top', 'T'],
    ['bottom', 'B'],
    ['left', 'L'],
    ['right', 'R'],
  ].filter(([k]) => eb[k]);
  if (sides.length === 0) return '<span style="color:var(--ink-muted)">—</span>';
  return `<span class="eb-summary">${sides.map(([, l]) => `<span class="eb-tag">${l}</span>`).join('')}</span>`;
}

function applyTheme() {
  document.documentElement.setAttribute('data-theme', state.theme || 'light');
  const isDark = state.theme === 'dark';
  const deskBtn = document.getElementById('btn-theme-desktop');
  const mobBtn = document.getElementById('btn-theme-mobile');
  if (deskBtn) deskBtn.textContent = isDark ? '☀️ Light' : '🌙 Dark';
  if (mobBtn) mobBtn.textContent = isDark ? '☀️' : '🌙';
}

function syncChrome(plan) {
  const proj = getActiveProject();

  // Populate project selectors
  const opts = state.projects
    .map((p) => `<option value="${esc(p.id)}" ${p.id === proj.id ? 'selected' : ''}>${esc(p.name)}</option>`)
    .join('');
  desktopProjSel.innerHTML = opts;
  mobileProjSel.innerHTML = opts;

  // Sync nav active state
  document.querySelectorAll('[data-view]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.view === activeView);
  });

  // Badges
  const totalPartsCount = proj.parts.reduce((s, p) => s + (Math.floor(Number(p.qty)) || 0), 0);
  const bParts = document.getElementById('badge-parts');
  const bStock = document.getElementById('badge-stock');
  const bShop = document.getElementById('badge-shop');
  const bPlanner = document.getElementById('badge-planner');
  if (bParts) bParts.textContent = String(totalPartsCount);
  if (bStock) bStock.textContent = String(plan.summary.totalSheets + plan.summary.totalBoards);
  if (bShop) {
    const pct = plan.summary.totalCutInstances > 0
      ? Math.round((plan.summary.completedCount / plan.summary.totalCutInstances) * 100)
      : 0;
    bShop.textContent = `${pct}%`;
  }
  if (bPlanner) {
    const activeSet = Array.isArray(state.plannerActiveProjectIds)
      ? new Set(state.plannerActiveProjectIds)
      : null;
    let doneTotal = 0;
    let allTotal = 0;
    for (const p of state.projects || []) {
      if (activeSet && !activeSet.has(p.id)) continue;
      const steps = p.buildPlan?.steps;
      if (Array.isArray(steps) && steps.length > 0) {
        allTotal += steps.length;
        doneTotal += steps.filter((s) => s.done).length;
      }
    }
    if (Array.isArray(state.tripBullets)) {
      allTotal += state.tripBullets.length;
      doneTotal += state.tripBullets.filter((b) => b.done).length;
    }
    bPlanner.textContent = allTotal > 0 ? `${doneTotal}/${allTotal}` : '—';
  }

  // Unit pills
  document.querySelectorAll('.unit-pill').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.unit === proj.settings.unit);
  });
  const unitCycle = document.getElementById('btn-unit-cycle');
  if (unitCycle) {
    const labels = { 'in-frac': 'in ⅛', 'in-dec': 'in .0', mm: 'mm', cm: 'cm' };
    unitCycle.textContent = labels[proj.settings.unit] || 'in ⅛';
  }
}

// ---------- Main Render Dispatcher ----------
function render() {
  applyTheme();
  const proj = getActiveProject();
  const plan = computeProjectPlan(proj);
  syncChrome(plan);

  if (activeView !== 'assembly3d' && viewer3d) {
    viewer3d.destroy();
    viewer3d = null;
  }

  if (activeView === 'build') {
    mainEl.innerHTML = renderBuildView(proj, plan);
    bindBuildEvents(proj);
  } else if (activeView === 'assembly3d') {
    renderOrUpdateAssembly3d(proj);
  } else if (activeView === 'layouts') {
    mainEl.innerHTML = renderLayoutsView(proj, plan);
    bindLayoutsEvents(proj);
  } else if (activeView === 'shop') {
    mainEl.innerHTML = renderShopView(proj, plan);
    bindShopEvents(proj);
  } else if (activeView === 'planner') {
    const plannerCtx = {
      persistAndRender,
      openModal,
      closeModal,
      showToast,
      fmtDim,
      toggleWakeLock,
      isWakeLockActive: () => Boolean(wakeLockSentinel),
      openSyncRepoModal,
    };
    mainEl.innerHTML = renderPlannerView(proj, state, plannerCtx);
    bindPlannerEvents(mainEl, proj, state, plannerCtx);
  } else if (activeView === 'export') {
    mainEl.innerHTML = renderExportView(proj, plan);
    bindExportEvents(proj, plan);
  }
}

// ---------- VIEW 1: BUILD (Parts & Stock) ----------
function renderBuildView(proj, plan) {
  const unit = proj.settings.unit;
  const stockMap = new Map(proj.stocks.map((s) => [s.id, s]));

  const unplacedBanner = plan.unplacedAll.length > 0
    ? `<div class="alert alert-warn">
         <strong>⚠️ ${plan.unplacedAll.length} cut(s) don't fit current stock:</strong>
         ${plan.unplacedAll.map((u) => `${esc(u.name)} (${esc(u.stockName)} — ${esc(u.reason)})`).join('; ')}
       </div>`
    : '';

  // Stock Inventory Cards
  const stockCardsHtml = proj.stocks.length === 0
    ? `<div class="empty-state">No materials yet. Add a plywood sheet or dimensional lumber board to start.</div>`
    : `<div class="stock-grid">
        ${proj.stocks.map((s) => {
          const isSheet = s.type === 'sheet';
          const dims = isSheet
            ? `${fmtDim(s.length, proj)} × ${fmtDim(s.width, proj)} (${fmtDim(s.thickness, proj)} thick)`
            : `${fmtDim(s.length, proj)} long · ${fmtDim(s.thickness, proj)} × ${fmtDim(s.width, proj)}`;
          const countUsed = isSheet
            ? (plan.sheetResults.find((r) => r.stockId === s.id)?.sheets.length || 0)
            : (plan.lumberResults.find((r) => r.stockId === s.id)?.boards.length || 0);
          return `
            <div class="stock-card">
              <div class="stock-card-top">
                <div class="stock-name">${esc(s.name)}</div>
                <span class="pill ${isSheet ? 'pill-sheet' : 'pill-lumber'}">${isSheet ? 'Sheet 2D' : 'Lumber 1D'}</span>
              </div>
              <div class="stock-meta">${esc(dims)}</div>
              ${Array.isArray(s.altLengths) && s.altLengths.length > 0 ? `<div style="font-size:11.5px; color:var(--accent-2); font-weight:600;">Auto-uses ${s.altLengths.map((a) => `${fmtDim(a.length, proj)} (${fmtMoney(a.cost)})`).join(', ')} for short boards</div>` : ''}
              <div style="display:flex; justify-content:space-between; align-items:center; font-size:12.5px; color:var(--ink-soft);">
                <span>${fmtMoney(s.cost)} / ${isSheet ? 'sheet' : 'board'}</span>
                <strong>${countUsed} needed</strong>
              </div>
              <div class="stock-actions">
                <button class="btn btn-sm" data-edit-stock="${esc(s.id)}">Edit</button>
                <button class="btn btn-sm btn-danger" data-del-stock="${esc(s.id)}">Delete</button>
              </div>
            </div>`;
        }).join('')}
      </div>`;

  // Parts Table (Desktop) + Cards (Mobile)
  let partsHtml = '';
  if (proj.parts.length === 0) {
    partsHtml = `<div class="empty-state">
      <p style="margin:0 0 12px;">Your cutlist is empty. Add your first cabinet panel, shelf, rail, or board cut.</p>
      <button class="btn btn-primary" id="btn-add-part-empty">+ Add First Part</button>
    </div>`;
  } else {
    const tableRows = proj.parts.map((p) => {
      const stk = stockMap.get(p.stockId);
      const isSheet = stk?.type === 'sheet';
      const pal = PART_PALETTE[(p.colorIndex ?? 0) % PART_PALETTE.length];
      return `
        <tr>
          <td>
            <span class="swatch" style="background:${pal.bg}; border-color:${pal.border};"></span>
            <strong>${esc(p.name)}</strong>
            ${p.notes ? `<div style="font-size:12px;color:var(--ink-muted);margin-left:19px;">${esc(p.notes)}</div>` : ''}
          </td>
          <td>
            <span class="pill ${isSheet ? 'pill-sheet' : 'pill-lumber'}" style="font-size:10px;">${esc(stk ? stk.name : 'Unassigned')}</span>
          </td>
          <td class="dim-mono">${esc(fmtDim(p.length, proj))}</td>
          <td class="dim-mono">${isSheet ? esc(fmtDim(p.width, proj)) : '<span style="color:var(--ink-muted)">—</span>'}</td>
          <td><strong>×${p.qty}</strong></td>
          <td>${isSheet ? (p.grainLocked ? '🔒 Grain' : '↻ Free') : '<span style="color:var(--ink-muted)">—</span>'}</td>
          <td>${isSheet ? edgeBandingBadges(p.edgeBanding) : '<span style="color:var(--ink-muted)">—</span>'}</td>
          <td style="text-align:right; white-space:nowrap;">
            <button class="btn btn-sm" data-edit-part="${esc(p.id)}" title="Edit">Edit</button>
            <button class="btn btn-sm" data-dup-part="${esc(p.id)}" title="Duplicate">⧉</button>
            <button class="btn btn-sm btn-danger" data-del-part="${esc(p.id)}" title="Delete">✕</button>
          </td>
        </tr>`;
    }).join('');

    const mobileCards = proj.parts.map((p) => {
      const stk = stockMap.get(p.stockId);
      const isSheet = stk?.type === 'sheet';
      const pal = PART_PALETTE[(p.colorIndex ?? 0) % PART_PALETTE.length];
      const dimLabel = isSheet
        ? `${fmtDim(p.length, proj)} × ${fmtDim(p.width, proj)}`
        : `${fmtDim(p.length, proj)} long`;
      return `
        <div class="part-card">
          <div class="part-card-row">
            <div>
              <span class="swatch" style="background:${pal.bg}; border-color:${pal.border};"></span>
              <strong>${esc(p.name)}</strong>
            </div>
            <span class="dim-mono" style="color:var(--accent);">${esc(dimLabel)} · ×${p.qty}</span>
          </div>
          <div class="part-card-row" style="font-size:12.5px; color:var(--ink-soft);">
            <span>${esc(stk ? stk.name : 'Unassigned')}</span>
            <span>${isSheet ? (p.grainLocked ? '🔒 Grain' : '↻ Rotate OK') : '1D Board'} ${isSheet ? edgeBandingBadges(p.edgeBanding) : ''}</span>
          </div>
          ${p.notes ? `<div style="font-size:12px;color:var(--ink-muted);">${esc(p.notes)}</div>` : ''}
          <div class="part-card-row" style="justify-content:flex-end;">
            <button class="btn btn-sm" data-edit-part="${esc(p.id)}">Edit</button>
            <button class="btn btn-sm" data-dup-part="${esc(p.id)}">Duplicate</button>
            <button class="btn btn-sm btn-danger" data-del-part="${esc(p.id)}">Delete</button>
          </div>
        </div>`;
    }).join('');

    partsHtml = `
      <div class="table-wrap desktop-only">
        <table class="parts-table">
          <thead>
            <tr>
              <th>Part</th>
              <th>Material</th>
              <th>Length</th>
              <th>Width</th>
              <th>Qty</th>
              <th>Grain</th>
              <th>Edge Band</th>
              <th style="text-align:right;">Actions</th>
            </tr>
          </thead>
          <tbody>${tableRows}</tbody>
        </table>
      </div>
      <div class="parts-cards">${mobileCards}</div>`;
  }

  return `
    <div class="page-header">
      <div>
        <h1>${esc(proj.name)}</h1>
        <p>${esc(proj.notes || 'Define your stock materials and parts — diagrams optimize automatically.')}</p>
      </div>
      <div class="header-actions">
        <button class="btn" id="btn-add-stock">+ Add Material</button>
        <button class="btn btn-primary" id="btn-add-part">+ Add Part</button>
      </div>
    </div>

    ${unplacedBanner}

    <div class="kpi-grid">
      <div class="kpi-card">
        <div class="kpi-label">Sheet Goods</div>
        <div class="kpi-value">${plan.summary.totalSheets} <span style="font-size:14px;font-weight:600;color:var(--ink-muted)">sheets</span></div>
        <div class="kpi-sub">${plan.summary.sheetYieldPct !== null ? `${plan.summary.sheetYieldPct.toFixed(1)}% yield` : 'No sheets'}</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Dimensional Lumber</div>
        <div class="kpi-value">${plan.summary.totalBoards} <span style="font-size:14px;font-weight:600;color:var(--ink-muted)">boards</span></div>
        <div class="kpi-sub">${plan.summary.totalBoards > 0 ? `${formatLinearTotal(plan.summary.totalLumberLength, unit)} · ${plan.summary.totalBoardFeet.toFixed(1)} BF` : 'No lumber'}</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Edge Banding</div>
        <div class="kpi-value">${formatLinearTotal(plan.summary.edgeBandingWithOverageMm, unit)}</div>
        <div class="kpi-sub">Incl. ${proj.settings.edgeBandingOveragePct}% overage</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Est. Cost</div>
        <div class="kpi-value">${fmtMoney(plan.summary.grandTotalCost)}</div>
        <div class="kpi-sub">${plan.summary.totalCutInstances} total cuts</div>
      </div>
    </div>

    <!-- Saw & Unit Settings Strip -->
    <div class="settings-bar">
      <div class="field">
        <label for="set-kerf">Saw Kerf</label>
        <input class="input" id="set-kerf" value="${esc(fmtDim(proj.settings.kerf, proj))}" title="Blade thickness (e.g. 1/8&quot; or 3.2mm)" />
      </div>
      <div class="field">
        <label for="set-sheet-trim">Sheet Edge Trim</label>
        <input class="input" id="set-sheet-trim" value="${esc(fmtDim(proj.settings.sheetTrim, proj))}" title="Perimeter clean-up trim per edge" />
      </div>
      <div class="field">
        <label for="set-lumber-trim">Board End Trim</label>
        <input class="input" id="set-lumber-trim" value="${esc(fmtDim(proj.settings.lumberEndTrim, proj))}" title="Square-up allowance on each board end" />
      </div>
      <div class="field">
        <label for="set-unit">Units</label>
        <select class="select" id="set-unit">
          <option value="in-frac" ${unit === 'in-frac' ? 'selected' : ''}>Inches (Fractional)</option>
          <option value="in-dec" ${unit === 'in-dec' ? 'selected' : ''}>Inches (Decimal)</option>
          <option value="mm" ${unit === 'mm' ? 'selected' : ''}>Millimeters (mm)</option>
          <option value="cm" ${unit === 'cm' ? 'selected' : ''}>Centimeters (cm)</option>
        </select>
      </div>
      ${unit === 'in-frac' ? `
      <div class="field">
        <label for="set-prec">Fraction Precision</label>
        <select class="select" id="set-prec">
          <option value="16" ${proj.settings.fractionPrecision === 16 ? 'selected' : ''}>1/16"</option>
          <option value="32" ${proj.settings.fractionPrecision === 32 ? 'selected' : ''}>1/32"</option>
          <option value="8" ${proj.settings.fractionPrecision === 8 ? 'selected' : ''}>1/8"</option>
        </select>
      </div>` : ''}
    </div>

    <!-- Cut List Parts -->
    <section class="card">
      <div class="card-header">
        <h2 class="card-title">Cut List Parts (${proj.parts.length} unique · ${plan.summary.totalCutInstances} pieces)</h2>
        <button class="btn btn-sm btn-primary" id="btn-add-part-2">+ Add Part</button>
      </div>
      <div class="card-body" style="padding: ${proj.parts.length ? '0' : '16px'};">
        ${partsHtml}
      </div>
    </section>

    <!-- Materials / Stock Inventory -->
    <section class="card">
      <div class="card-header">
        <h2 class="card-title">Stock Materials (${proj.stocks.length})</h2>
        <button class="btn btn-sm" id="btn-add-stock-2">+ Add Material</button>
      </div>
      <div class="card-body">
        ${stockCardsHtml}
      </div>
    </section>
  `;
}

function bindBuildEvents(proj) {
  const bindSettingDim = (id, key) => {
    const el = document.getElementById(id);
    if (!el) return;
    el.addEventListener('change', () => {
      const mm = parseDimension(el.value, proj.settings.unit);
      if (mm === null || mm < 0) {
        el.classList.add('is-invalid');
        showToast('Enter a valid dimension like 1/8", 0.125, or 3.2mm');
        return;
      }
      el.classList.remove('is-invalid');
      proj.settings[key] = mm;
      persistAndRender();
      showToast('Updated cutting allowance');
    });
  };
  bindSettingDim('set-kerf', 'kerf');
  bindSettingDim('set-sheet-trim', 'sheetTrim');
  bindSettingDim('set-lumber-trim', 'lumberEndTrim');

  document.getElementById('set-unit')?.addEventListener('change', (e) => {
    proj.settings.unit = e.target.value;
    persistAndRender();
  });
  document.getElementById('set-prec')?.addEventListener('change', (e) => {
    proj.settings.fractionPrecision = Number(e.target.value);
    persistAndRender();
  });

  ['btn-add-stock', 'btn-add-stock-2'].forEach((id) => {
    document.getElementById(id)?.addEventListener('click', () => openStockModal(null));
  });
  ['btn-add-part', 'btn-add-part-2', 'btn-add-part-empty'].forEach((id) => {
    document.getElementById(id)?.addEventListener('click', () => openPartModal(null));
  });

  mainEl.querySelectorAll('[data-edit-stock]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const stk = proj.stocks.find((s) => s.id === btn.dataset.editStock);
      if (stk) openStockModal(stk);
    });
  });

  mainEl.querySelectorAll('[data-del-stock]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = btn.dataset.delStock;
      const usedCount = proj.parts.filter((p) => p.stockId === id).length;
      if (usedCount > 0 && !confirm(`This material is used by ${usedCount} part(s). Delete it anyway?`)) return;
      proj.stocks = proj.stocks.filter((s) => s.id !== id);
      persistAndRender();
      showToast('Material removed');
    });
  });

  mainEl.querySelectorAll('[data-edit-part]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const part = proj.parts.find((p) => p.id === btn.dataset.editPart);
      if (part) openPartModal(part);
    });
  });

  mainEl.querySelectorAll('[data-dup-part]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const orig = proj.parts.find((p) => p.id === btn.dataset.dupPart);
      if (!orig) return;
      proj.parts.push({
        ...structuredClone(orig),
        id: uid('pt'),
        name: `${orig.name} (Copy)`,
        colorIndex: (orig.colorIndex + 1) % PART_PALETTE.length,
      });
      persistAndRender();
      showToast('Part duplicated');
    });
  });

  mainEl.querySelectorAll('[data-del-part]').forEach((btn) => {
    btn.addEventListener('click', () => {
      proj.parts = proj.parts.filter((p) => p.id !== btn.dataset.delPart);
      persistAndRender();
      showToast('Part deleted');
    });
  });
}

// ---------- VIEW 1.5: 3D ASSEMBLY VISUALIZER ----------
function ensureProject3dFields(proj) {
  if (!proj.assembly3d || typeof proj.assembly3d !== 'object') proj.assembly3d = {};
  if (!Array.isArray(proj.rulers3d)) proj.rulers3d = [];
}

function getSelectedBoxes(boxes) {
  return boxes.filter((b) => selected3dIds.has(b.instanceId));
}

function pushUndo3d(proj) {
  ensureProject3dFields(proj);
  undoStack3d.push({
    projectId: proj.id,
    stocks: structuredClone(proj.stocks),
    parts: structuredClone(proj.parts),
    assembly3d: structuredClone(proj.assembly3d),
  });
  if (undoStack3d.length > 25) undoStack3d.shift();
}

function updateUndoButtonUi() {
  const proj = getActiveProject();
  const hasUndo = undoStack3d.some((u) => u.projectId === proj.id);
  const btn = document.getElementById('btn-3d-undo');
  if (btn) btn.disabled = !hasUndo;
}

function performUndo3d() {
  const proj = getActiveProject();
  let snap = null;
  while (undoStack3d.length > 0) {
    const top = undoStack3d.pop();
    if (top.projectId === proj.id) {
      snap = top;
      break;
    }
  }
  if (!snap) {
    showToast('Nothing to undo');
    return;
  }
  if (Array.isArray(snap.stocks)) proj.stocks = snap.stocks;
  proj.parts = snap.parts;
  proj.assembly3d = snap.assembly3d;
  proj.updatedAt = new Date().toISOString();
  saveState(state);
  const boxes = buildAssemblyBoxes(proj);
  syncChrome(computeProjectPlan(proj));
  viewer3d?.setData({ boxes, selectedIds: selected3dIds });
  updateAssemblyHudAndInspector(proj, boxes);
  updateUndoButtonUi();
  showToast('Undid last 3D change');
}

function renderOrUpdateAssembly3d(proj) {
  ensureProject3dFields(proj);
  const boxes = buildAssemblyBoxes(proj);

  // Prune stale selected IDs if parts were deleted
  const validIds = new Set(boxes.map((b) => b.instanceId));
  for (const id of [...selected3dIds]) {
    if (!validIds.has(id)) selected3dIds.delete(id);
  }

  // If canvas is already mounted, update it & inspector in-place (preserves camera orbit!)
  const existingCanvas = document.getElementById('assembly-canvas-3d');
  if (existingCanvas && viewer3d) {
    viewer3d.setData({
      boxes,
      selectedIds: selected3dIds,
      rulers: proj.rulers3d,
      unit: proj.settings.unit,
      fractionPrecision: proj.settings.fractionPrecision,
      theme: state.theme,
    });
    viewer3d.setOptions({
      toolMode: toolMode3d,
      multiSelectMode: multiSelect3d,
      showOverallRulers: showOverallRulers3d,
      xray: xray3d,
      explode: explode3d,
    });
    if (fitOnNext3dMount) {
      fitOnNext3dMount = false;
      viewer3d.fitToScene();
    }
    updateAssemblyHudAndInspector(proj, boxes);
    return;
  }

  // Fresh mount of the 3D Assembly view
  mainEl.innerHTML = `
    <div class="page-header">
      <div>
        <h1>3D Assembly & Rulers</h1>
        <p>Orbit to inspect how pieces fit, drag colored faces to <strong>3D Extrude</strong>, edit dimensions inline, or verify combined spans with <strong>Rulers</strong>.</p>
      </div>
      <div class="header-actions no-print">
        <button class="btn btn-primary" id="btn-add-3d-piece">+ Add 3D Piece</button>
      </div>
    </div>

    <div class="assembly-toolbar no-print">
      <div class="tool-seg-group" role="group" aria-label="3D Tool Mode">
        <button class="chip ${toolMode3d === 'extrude' ? 'is-active' : ''}" data-3d-mode="extrude" title="Drag board faces in 3D to resize Length or Width">↔ Extrude</button>
        <button class="chip ${toolMode3d === 'move' ? 'is-active' : ''}" data-3d-mode="move" title="Drag X/Y/Z arrows to position with magnetic snapping">✥ Move</button>
        <button class="chip ${toolMode3d === 'ruler' ? 'is-active' : ''}" data-3d-mode="ruler" title="Click two corners to drop a verification ruler">📏 Tape Ruler</button>
        <button class="chip ${multiSelect3d ? 'is-active' : ''}" id="btn-3d-multi" title="Select 2+ pieces to measure combined dimensions and interior clearance">☑ Multi-Select</button>
      </div>
      <div class="tool-seg-group">
        <button class="chip ${autoAdjust3d ? 'is-active' : ''}" id="btn-3d-autoadjust" title="Automatically stretch co-spanning pieces and shift attached panels when resizing">🔗 Auto-Adjust</button>
        <button class="chip" id="btn-3d-undo" title="Undo last 3D edit (Cmd/Ctrl+Z)" disabled>↶ Undo</button>
        <button class="chip ${showOverallRulers3d ? 'is-active' : ''}" id="btn-3d-rulers" title="Show overall combined W × H × D rulers">Rulers</button>
        <button class="chip ${xray3d ? 'is-active' : ''}" id="btn-3d-xray" title="See through outer panels">X-Ray</button>
        <button class="chip" id="btn-3d-clear-rulers" style="display:${proj.rulers3d.length ? 'inline-flex' : 'none'};">Clear Rulers (${proj.rulers3d.length})</button>
      </div>
    </div>

    <div class="assembly-grid">
      <div class="viewport-card">
        <div class="viewport-stage">
          <canvas class="viewport-canvas viewport-gl" id="assembly-canvas-gl"></canvas>
          <canvas class="viewport-canvas viewport-overlay" id="assembly-canvas-3d"></canvas>
          <div class="viewport-hud-top">
            <div class="hud-badge" id="hud-overall-dims"></div>
            <div class="hud-badge hud-badge-accent" id="hud-sel-dims" style="display:none;"></div>
          </div>
        </div>
        <div class="viewport-hud-bottom">
          <div class="cam-bar">
            <button class="cam-btn" data-cam="iso">Iso</button>
            <button class="cam-btn" data-cam="front">Front</button>
            <button class="cam-btn" data-cam="side">Side</button>
            <button class="cam-btn" data-cam="top">Top</button>
            <button class="cam-btn" data-cam="fit">Fit</button>
            <button class="cam-btn" data-cam="zoom-in" title="Zoom In">+</button>
            <button class="cam-btn" data-cam="zoom-out" title="Zoom Out">−</button>
          </div>
          <label class="explode-control" title="Spread pieces apart to inspect joinery">
            <span>Explode</span>
            <input type="range" id="rng-3d-explode" min="0" max="100" value="${Math.round(explode3d * 100)}" />
          </label>
        </div>
      </div>

      <aside class="inspector-card" id="assembly-inspector"></aside>
    </div>
  `;

  const canvas = document.getElementById('assembly-canvas-3d');
  const glCanvas = document.getElementById('assembly-canvas-gl');
  viewer3d = new AssemblyViewer3D(canvas, {
    onSelect: (instanceId, isMulti) => {
      if (!instanceId) {
        if (!isMulti) selected3dIds.clear();
      } else if (isMulti) {
        if (selected3dIds.has(instanceId)) selected3dIds.delete(instanceId);
        else selected3dIds.add(instanceId);
      } else {
        selected3dIds = new Set([instanceId]);
      }
      const p = getActiveProject();
      const curBoxes = buildAssemblyBoxes(p);
      viewer3d.setData({ boxes: curBoxes, selectedIds: selected3dIds });
      updateAssemblyHudAndInspector(p, curBoxes);
    },

    onDragStart: () => {
      const p = getActiveProject();
      ensureProject3dFields(p);
      dragStartSnapshot = {
        projectId: p.id,
        parts: structuredClone(p.parts),
        assembly3d: structuredClone(p.assembly3d),
      };
    },

    onExtrudeLive: ({ instanceId, partId, axis, dir, role, startBox, deltaMm, newValue, newX, newY, newZ }) => {
      const p = getActiveProject();
      ensureProject3dFields(p);

      // Restore pre-drag snapshot before applying current frame delta so live auto-adjust never drifts!
      if (dragStartSnapshot && dragStartSnapshot.projectId === p.id) {
        p.parts = structuredClone(dragStartSnapshot.parts);
        p.assembly3d = structuredClone(dragStartSnapshot.assembly3d);
      }

      const part = p.parts.find((pt) => pt.id === partId);
      if (!part) return;
      if (role === 'L') part.length = newValue;
      else if (role === 'W') part.width = newValue;

      const curBox = buildAssemblyBoxes(p).find((b) => b.instanceId === instanceId);
      const existingPl = p.assembly3d[instanceId] || {
        x: curBox?.x || 0,
        y: curBox?.y || 0,
        z: curBox?.z || 0,
        orient: curBox?.orient || 'L_X_W_Z',
      };
      p.assembly3d[instanceId] = { ...existingPl, x: newX, y: newY, z: newZ };

      // Live Smart Auto-Adjust connected boards along the stretch plane
      if (autoAdjust3d && startBox && axis && Math.abs(deltaMm) > 0.1) {
        const planePos = computeAutoAdjustPlane(startBox, axis, dir);
        applyStretchPlane(p, axis, planePos, deltaMm, dir, {
          excludeInstanceId: instanceId,
          excludePartId: partId,
          excludeRole: role,
        });
      }

      const updatedBoxes = buildAssemblyBoxes(p);
      viewer3d.setData({ boxes: updatedBoxes, selectedIds: selected3dIds });
      updateAssemblyHudAndInspector(p, updatedBoxes);
    },

    onMoveLive: ({ instanceId, x, y, z }) => {
      const p = getActiveProject();
      ensureProject3dFields(p);
      const curBox = buildAssemblyBoxes(p).find((b) => b.instanceId === instanceId);
      p.assembly3d[instanceId] = {
        orient: p.assembly3d[instanceId]?.orient || curBox?.orient || 'L_X_W_Z',
        x,
        y,
        z,
      };
      const updatedBoxes = buildAssemblyBoxes(p);
      viewer3d.setData({ boxes: updatedBoxes, selectedIds: selected3dIds });
      updateAssemblyHudAndInspector(p, updatedBoxes);
    },

    onDragCommit: () => {
      const p = getActiveProject();
      if (dragStartSnapshot && dragStartSnapshot.projectId === p.id) {
        const changed =
          JSON.stringify(dragStartSnapshot.parts) !== JSON.stringify(p.parts) ||
          JSON.stringify(dragStartSnapshot.assembly3d) !== JSON.stringify(p.assembly3d);
        if (changed) {
          undoStack3d.push(dragStartSnapshot);
          if (undoStack3d.length > 25) undoStack3d.shift();
        }
      }
      dragStartSnapshot = null;
      p.updatedAt = new Date().toISOString();
      saveState(state);
      syncChrome(computeProjectPlan(p));
      updateUndoButtonUi();
    },

    onAddRuler: (a, b) => {
      const p = getActiveProject();
      ensureProject3dFields(p);
      p.rulers3d.push({ id: uid('rlr'), a, b });
      saveState(state);
      const updatedBoxes = buildAssemblyBoxes(p);
      viewer3d.setData({ boxes: updatedBoxes, rulers: p.rulers3d });
      updateAssemblyHudAndInspector(p, updatedBoxes);
      const dist = Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z);
      showToast(`Ruler added: ${fmtDim(dist, p)}`);
    },
  }, glCanvas);

  viewer3d.setData({
    boxes,
    selectedIds: selected3dIds,
    rulers: proj.rulers3d,
    unit: proj.settings.unit,
    fractionPrecision: proj.settings.fractionPrecision,
    theme: state.theme,
  });
  viewer3d.setOptions({
    toolMode: toolMode3d,
    multiSelectMode: multiSelect3d,
    showOverallRulers: showOverallRulers3d,
    xray: xray3d,
    explode: explode3d,
  });
  viewer3d.fitToScene();
  fitOnNext3dMount = false;

  bindAssemblyToolbarEvents();
  updateAssemblyHudAndInspector(proj, boxes);
}

function bindAssemblyToolbarEvents() {
  document.getElementById('btn-add-3d-piece')?.addEventListener('click', () => openAdd3dPieceModal());

  mainEl.querySelectorAll('[data-3d-mode]').forEach((btn) => {
    btn.addEventListener('click', () => {
      toolMode3d = btn.dataset['3dMode'];
      mainEl.querySelectorAll('[data-3d-mode]').forEach((b) => b.classList.toggle('is-active', b.dataset['3dMode'] === toolMode3d));
      viewer3d?.setOptions({ toolMode: toolMode3d });
      if (toolMode3d === 'ruler') showToast('Tap any two corner dots to measure combined distance');
      else if (toolMode3d === 'extrude') showToast('Select a piece and drag any colored face handle to extrude');
      else if (toolMode3d === 'move') showToast('Select a piece and drag X / Y / Z arrows to snap into place');
    });
  });

  document.getElementById('btn-3d-multi')?.addEventListener('click', (e) => {
    multiSelect3d = !multiSelect3d;
    e.currentTarget.classList.toggle('is-active', multiSelect3d);
    viewer3d?.setOptions({ multiSelectMode: multiSelect3d });
    showToast(multiSelect3d ? 'Multi-Select ON: tap 2+ pieces to measure combined span & gap' : 'Multi-Select OFF');
  });

  document.getElementById('btn-3d-autoadjust')?.addEventListener('click', (e) => {
    autoAdjust3d = !autoAdjust3d;
    e.currentTarget.classList.toggle('is-active', autoAdjust3d);
    showToast(autoAdjust3d ? 'Auto-Adjust ON: resizing stretches/shifts connected pieces' : 'Auto-Adjust OFF: edits affect only the selected piece');
  });

  document.getElementById('btn-3d-undo')?.addEventListener('click', () => performUndo3d());
  updateUndoButtonUi();

  document.getElementById('btn-3d-rulers')?.addEventListener('click', (e) => {
    showOverallRulers3d = !showOverallRulers3d;
    e.currentTarget.classList.toggle('is-active', showOverallRulers3d);
    viewer3d?.setOptions({ showOverallRulers: showOverallRulers3d });
  });

  document.getElementById('btn-3d-xray')?.addEventListener('click', (e) => {
    xray3d = !xray3d;
    e.currentTarget.classList.toggle('is-active', xray3d);
    viewer3d?.setOptions({ xray: xray3d });
  });

  document.getElementById('btn-3d-clear-rulers')?.addEventListener('click', () => {
    const p = getActiveProject();
    ensureProject3dFields(p);
    p.rulers3d = [];
    saveState(state);
    const boxes = buildAssemblyBoxes(p);
    viewer3d?.setData({ boxes, rulers: [] });
    updateAssemblyHudAndInspector(p, boxes);
    showToast('Cleared custom tape rulers');
  });

  mainEl.querySelectorAll('[data-cam]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const c = btn.dataset.cam;
      if (c === 'fit') viewer3d?.fitToScene();
      else if (c === 'zoom-in') viewer3d?.zoomBy(0.82);
      else if (c === 'zoom-out') viewer3d?.zoomBy(1.22);
      else viewer3d?.setCameraPreset(c);
    });
  });

  document.getElementById('rng-3d-explode')?.addEventListener('input', (e) => {
    explode3d = Number(e.target.value) / 100;
    viewer3d?.setOptions({ explode: explode3d });
  });
}

function updateAssemblyHudAndInspector(proj, boxes) {
  const bb = computeBoundingBox(boxes);
  const hudOverall = document.getElementById('hud-overall-dims');
  if (hudOverall) {
    hudOverall.textContent = boxes.length
      ? `Overall: ${fmtDim(bb.dx, proj)} W × ${fmtDim(bb.dy, proj)} H × ${fmtDim(bb.dz, proj)} D`
      : 'Empty assembly — click + Add 3D Piece';
  }

  const selBoxes = getSelectedBoxes(boxes);
  const hudSel = document.getElementById('hud-sel-dims');
  if (hudSel) {
    if (selBoxes.length >= 2) {
      const sbb = computeBoundingBox(selBoxes);
      hudSel.style.display = 'inline-block';
      hudSel.textContent = `Combined (${selBoxes.length}): ${fmtDim(sbb.dx, proj)} W × ${fmtDim(sbb.dy, proj)} H × ${fmtDim(sbb.dz, proj)} D`;
    } else if (selBoxes.length === 1) {
      const b = selBoxes[0];
      hudSel.style.display = 'inline-block';
      hudSel.textContent = `${b.name}: ${fmtDim(b.dx, proj)} × ${fmtDim(b.dy, proj)} × ${fmtDim(b.dz, proj)}`;
    } else {
      hudSel.style.display = 'none';
    }
  }

  const clearBtn = document.getElementById('btn-3d-clear-rulers');
  if (clearBtn) {
    clearBtn.style.display = proj.rulers3d.length ? 'inline-flex' : 'none';
    clearBtn.textContent = `Clear Rulers (${proj.rulers3d.length})`;
  }

  const insp = document.getElementById('assembly-inspector');
  if (!insp) return;

  if (selBoxes.length === 1) {
    const b = selBoxes[0];
    const isSheet = b.stockType === 'sheet';
    insp.innerHTML = `
      <div class="inspector-title">
        <span>${esc(b.name)}${b.copyTotal > 1 ? ` (${b.copyIndex}/${b.copyTotal})` : ''}</span>
        <button class="btn btn-sm" id="btn-3d-deselect" title="Back to overview">✕</button>
      </div>
      <div style="display:flex; justify-content:space-between; align-items:center; gap:6px; font-size:12.5px; color:var(--ink-soft);">
        <span class="pill ${isSheet ? 'pill-sheet' : 'pill-lumber'}">${esc(b.stockName)}</span>
        <span class="dim-mono">${esc(fmtDim(b.thickness, proj))} thick</span>
      </div>

      ${b.copyTotal > 1 ? `
        <div style="font-size:12px; color:var(--ink-soft); background:var(--surface-2); padding:7px 9px; border-radius:6px; display:flex; justify-content:space-between; align-items:center; gap:8px;">
          <span>Linked to ${b.copyTotal} copies in cutlist</span>
          <button class="btn btn-sm" id="btn-3d-make-unique" title="Split this copy into its own part">Make Unique</button>
        </div>` : ''}

      <div style="font-size:11.5px; font-weight:700; text-transform:uppercase; color:var(--ink-muted); letter-spacing:0.04em;">Quick Edit Dimensions</div>
      <div class="quick-dim-grid">
        <div class="field">
          <label for="ed-3d-len">Length (L)</label>
          <input class="input dim-mono" id="ed-3d-len" value="${esc(fmtDim(b.partLength, proj))}" />
        </div>
        <div class="field">
          <label for="ed-3d-wid">Width (W)</label>
          <input class="input dim-mono" id="ed-3d-wid" value="${esc(fmtDim(b.partWidth, proj))}" ${isSheet ? '' : 'disabled title="Driven by lumber stock width"'} />
        </div>
      </div>

      <div class="field">
        <label for="ed-3d-orient">3D Orientation</label>
        <select class="select" id="ed-3d-orient">
          ${ORIENTATIONS.map((o) => `<option value="${o.id}" ${o.id === b.orient ? 'selected' : ''}>${esc(o.label)}</option>`).join('')}
        </select>
      </div>

      <div style="font-size:11.5px; font-weight:700; text-transform:uppercase; color:var(--ink-muted); letter-spacing:0.04em;">3D Position (Origin)</div>
      <div class="quick-pos-grid">
        <div class="field">
          <label for="ed-3d-x" style="color:#dc2626;">X (W)</label>
          <input class="input" id="ed-3d-x" value="${esc(fmtDim(b.x, proj))}" />
        </div>
        <div class="field">
          <label for="ed-3d-y" style="color:#16a34a;">Y (H)</label>
          <input class="input" id="ed-3d-y" value="${esc(fmtDim(b.y, proj))}" />
        </div>
        <div class="field">
          <label for="ed-3d-z" style="color:#2563eb;">Z (D)</label>
          <input class="input" id="ed-3d-z" value="${esc(fmtDim(b.z, proj))}" />
        </div>
      </div>

      <div class="preset-chips">
        <button class="chip" id="btn-snap-floor" title="Rest piece on floor Y = 0">On Floor</button>
        <button class="chip" id="btn-snap-center-x" title="Center horizontally in assembly">Center X</button>
        <button class="chip" id="btn-3d-dup" title="Duplicate piece into 3D & cutlist">⧉ Duplicate</button>
        <button class="chip" id="btn-3d-del" style="color:var(--danger);">✕ Delete</button>
      </div>
    `;
    bindSinglePieceInspectorEvents(proj, b, boxes);
  } else if (selBoxes.length >= 2) {
    const sbb = computeBoundingBox(selBoxes);
    const clr = selBoxes.length === 2 ? computeClearanceBetween(selBoxes[0], selBoxes[1]) : null;
    insp.innerHTML = `
      <div class="inspector-title">
        <span>Combined (${selBoxes.length} Pieces)</span>
        <button class="btn btn-sm" id="btn-3d-deselect">Clear</button>
      </div>
      <div class="kpi-grid" style="grid-template-columns:1fr; gap:8px; margin:0;">
        <div class="ruler-item"><span style="color:#dc2626;font-weight:700;">Combined Width (X)</span><strong class="dim-mono">${esc(fmtDim(sbb.dx, proj))}</strong></div>
        <div class="ruler-item"><span style="color:#16a34a;font-weight:700;">Combined Height (Y)</span><strong class="dim-mono">${esc(fmtDim(sbb.dy, proj))}</strong></div>
        <div class="ruler-item"><span style="color:#2563eb;font-weight:700;">Combined Depth (Z)</span><strong class="dim-mono">${esc(fmtDim(sbb.dz, proj))}</strong></div>
      </div>
      ${clr ? `
        <div style="font-size:11.5px; font-weight:700; text-transform:uppercase; color:var(--accent-2); letter-spacing:0.04em;">Interior Clearance Gap</div>
        <div class="ruler-list">
          ${clr.x.gap > 0.5 ? `<div class="ruler-item"><span>Clearance X (Opening)</span><strong class="dim-mono">${esc(fmtDim(clr.x.gap, proj))}</strong></div>` : ''}
          ${clr.y.gap > 0.5 ? `<div class="ruler-item"><span>Clearance Y (Vertical)</span><strong class="dim-mono">${esc(fmtDim(clr.y.gap, proj))}</strong></div>` : ''}
          ${clr.z.gap > 0.5 ? `<div class="ruler-item"><span>Clearance Z (Depth)</span><strong class="dim-mono">${esc(fmtDim(clr.z.gap, proj))}</strong></div>` : ''}
          ${clr.x.gap <= 0.5 && clr.y.gap <= 0.5 && clr.z.gap <= 0.5 ? `<div class="field-hint">Pieces are touching or overlapping (0 clearance gap).</div>` : ''}
        </div>` : ''}
      <div style="font-size:11.5px; font-weight:700; text-transform:uppercase; color:var(--ink-muted);">Selected Pieces</div>
      <div class="piece-list-mini">
        ${selBoxes.map((b) => `<div class="ruler-item"><span>${esc(b.name)}</span><span class="dim-mono">${esc(fmtDim(b.partLength, proj))}</span></div>`).join('')}
      </div>
    `;
    document.getElementById('btn-3d-deselect')?.addEventListener('click', () => {
      selected3dIds.clear();
      viewer3d?.setData({ boxes, selectedIds: selected3dIds });
      updateAssemblyHudAndInspector(proj, boxes);
    });
  } else {
    // Assembly Overview + Rulers + Quick Piece Picker
    const rulersHtml = proj.rulers3d.length
      ? proj.rulers3d.map((r, idx) => {
          const dx = Math.abs(r.b.x - r.a.x);
          const dy = Math.abs(r.b.y - r.a.y);
          const dz = Math.abs(r.b.z - r.a.z);
          const dist = Math.hypot(dx, dy, dz);
          return `
            <div class="ruler-item">
              <div>
                <strong class="dim-mono">📏 ${esc(fmtDim(dist, proj))}</strong>
                <div style="font-size:11px;color:var(--ink-muted);">ΔX ${esc(fmtDim(dx, proj))} · ΔY ${esc(fmtDim(dy, proj))} · ΔZ ${esc(fmtDim(dz, proj))}</div>
              </div>
              <button class="btn btn-sm btn-danger" data-del-ruler="${idx}" title="Remove ruler">✕</button>
            </div>`;
        }).join('')
      : `<div class="field-hint">Use <strong>📏 Tape Ruler</strong> to click any two corners, or hold <strong>Shift+Click</strong> (or toggle <strong>Multi-Select</strong>) to measure combined spans & clearances.</div>`;

    insp.innerHTML = `
      <div class="inspector-title">
        <span>Assembly Dimensions</span>
        <span style="font-size:11px;font-weight:600;color:var(--ink-muted);">Edit to resize all</span>
      </div>
      <div class="ruler-list">
        <div class="overall-dim-row">
          <label for="ov-dim-x" style="color:#dc2626;font-weight:700;">Total Width (X)</label>
          <input class="input" id="ov-dim-x" value="${esc(fmtDim(bb.dx, proj))}" ${boxes.length ? '' : 'disabled'} title="Resize entire assembly width while preserving board thicknesses" />
        </div>
        <div class="overall-dim-row">
          <label for="ov-dim-y" style="color:#16a34a;font-weight:700;">Total Height (Y)</label>
          <input class="input" id="ov-dim-y" value="${esc(fmtDim(bb.dy, proj))}" ${boxes.length ? '' : 'disabled'} title="Resize entire assembly height while preserving board thicknesses" />
        </div>
        <div class="overall-dim-row">
          <label for="ov-dim-z" style="color:#2563eb;font-weight:700;">Total Depth (Z)</label>
          <input class="input" id="ov-dim-z" value="${esc(fmtDim(bb.dz, proj))}" ${boxes.length ? '' : 'disabled'} title="Resize entire assembly depth while preserving board thicknesses" />
        </div>
      </div>

      <div style="font-size:11.5px; font-weight:700; text-transform:uppercase; color:var(--ink-muted);">Tape Rulers (${proj.rulers3d.length})</div>
      <div class="ruler-list">${rulersHtml}</div>

      <div style="font-size:11.5px; font-weight:700; text-transform:uppercase; color:var(--ink-muted);">Pieces in 3D (${boxes.length})</div>
      <div class="piece-list-mini">
        ${boxes.map((b) => {
          const pal = PART_PALETTE[b.colorIndex % PART_PALETTE.length];
          return `
            <button class="piece-list-btn" data-pick-piece="${esc(b.instanceId)}">
              <span><span class="swatch" style="background:${pal.bg};border-color:${pal.border};"></span>${esc(b.name)}${b.copyTotal > 1 ? ` (${b.copyIndex})` : ''}</span>
              <span class="dim-mono">${esc(fmtDim(b.partLength, proj))}</span>
            </button>`;
        }).join('')}
      </div>
    `;

    // Bind overall assembly W/H/D resize inputs (uses Stretch Plane to preserve real stock thicknesses!)
    const bindOverallResize = (inputId, axis, currentSpan, minCoord) => {
      const el = document.getElementById(inputId);
      if (!el || !boxes.length) return;
      el.addEventListener('change', () => {
        const nextMm = parseDimension(el.value, proj.settings.unit);
        if (nextMm === null || nextMm <= 20) {
          el.classList.add('is-invalid');
          showToast('Enter a valid positive dimension');
          return;
        }
        el.classList.remove('is-invalid');
        const delta = nextMm - currentSpan;
        if (Math.abs(delta) < 0.1) return;
        pushUndo3d(proj);
        const frac = axis === 'z' ? 0.72 : 0.82;
        const planePos = minCoord + currentSpan * frac;
        const { stretchedCount, movedCount } = applyStretchPlane(proj, axis, planePos, delta, 1);
        proj.updatedAt = new Date().toISOString();
        saveState(state);
        const updatedBoxes = buildAssemblyBoxes(proj);
        syncChrome(computeProjectPlan(proj));
        viewer3d?.setData({ boxes: updatedBoxes, selectedIds: selected3dIds });
        updateAssemblyHudAndInspector(proj, updatedBoxes);
        updateUndoButtonUi();
        showToast(`Resized assembly: ${stretchedCount} stretched, ${movedCount} shifted (Undo available)`);
      });
    };
    bindOverallResize('ov-dim-x', 'x', bb.dx, bb.minX);
    bindOverallResize('ov-dim-y', 'y', bb.dy, bb.minY);
    bindOverallResize('ov-dim-z', 'z', bb.dz, bb.minZ);
    updateUndoButtonUi();

    insp.querySelectorAll('[data-pick-piece]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        const id = btn.dataset.pickPiece;
        if (!id) return;
        if (multiSelect3d || e.shiftKey) {
          if (selected3dIds.has(id)) selected3dIds.delete(id);
          else selected3dIds.add(id);
        } else {
          selected3dIds = new Set([id]);
        }
        viewer3d?.setData({ boxes, selectedIds: selected3dIds });
        updateAssemblyHudAndInspector(proj, boxes);
      });
    });

    insp.querySelectorAll('[data-del-ruler]').forEach((btn) => {
      btn.addEventListener('click', () => {
        proj.rulers3d.splice(Number(btn.dataset.delRuler), 1);
        saveState(state);
        viewer3d?.setData({ boxes, rulers: proj.rulers3d });
        updateAssemblyHudAndInspector(proj, boxes);
      });
    });
  }
}

function bindSinglePieceInspectorEvents(proj, box, allBoxes) {
  const unit = proj.settings.unit;
  const part = proj.parts.find((p) => p.id === box.partId);

  const commit3dEdit = (toastMsg) => {
    proj.updatedAt = new Date().toISOString();
    saveState(state);
    const updated = buildAssemblyBoxes(proj);
    syncChrome(computeProjectPlan(proj));
    viewer3d?.setData({ boxes: updated, selectedIds: selected3dIds });
    updateAssemblyHudAndInspector(proj, updated);
    if (toastMsg) showToast(toastMsg);
  };

  document.getElementById('btn-3d-deselect')?.addEventListener('click', () => {
    selected3dIds.clear();
    viewer3d?.setData({ boxes: allBoxes, selectedIds: selected3dIds });
    updateAssemblyHudAndInspector(proj, allBoxes);
  });

  const bindDimEdit = (id, field) => {
    const el = document.getElementById(id);
    if (!el || !part) return;
    const apply = () => {
      const mm = parseDimension(el.value, unit);
      if (mm === null || mm <= 0) {
        el.classList.add('is-invalid');
        showToast('Enter a valid dimension like 34 1/2 or 610mm');
        return;
      }
      el.classList.remove('is-invalid');
      const oldVal = Number(part[field]);
      const delta = mm - oldVal;
      if (Math.abs(delta) < 0.05) return;

      pushUndo3d(proj);
      part[field] = mm;

      let msg = `Updated ${field} to ${fmtDim(mm, proj)}`;
      if (autoAdjust3d) {
        const role = field === 'length' ? 'L' : 'W';
        const axis = ['x', 'y', 'z'].find((ax) => box.axisRole[ax] === role);
        if (axis) {
          const planePos = computeAutoAdjustPlane(box, axis, 1);
          const { stretchedCount, movedCount } = applyStretchPlane(proj, axis, planePos, delta, 1, {
            excludeInstanceId: box.instanceId,
            excludePartId: part.id,
            excludeRole: role,
          });
          const totalAdj = stretchedCount + movedCount;
          if (totalAdj > 0) {
            msg += ` · auto-adjusted ${totalAdj} piece${totalAdj === 1 ? '' : 's'}`;
          }
        }
      }
      commit3dEdit(msg);
      updateUndoButtonUi();
    };
    el.addEventListener('change', apply);
  };
  bindDimEdit('ed-3d-len', 'length');
  bindDimEdit('ed-3d-wid', 'width');

  document.getElementById('ed-3d-orient')?.addEventListener('change', (e) => {
    ensureProject3dFields(proj);
    proj.assembly3d[box.instanceId] = {
      x: box.x,
      y: box.y,
      z: box.z,
      orient: e.target.value,
    };
    commit3dEdit('Rotated piece orientation');
  });

  const bindPosEdit = (id, axis) => {
    const el = document.getElementById(id);
    if (!el) return;
    el.addEventListener('change', () => {
      const raw = el.value.trim();
      const neg = raw.startsWith('-');
      const mm = parseDimension(neg ? raw.slice(1) : raw, unit);
      if (mm === null) {
        el.classList.add('is-invalid');
        return;
      }
      el.classList.remove('is-invalid');
      ensureProject3dFields(proj);
      const next = { x: box.x, y: box.y, z: box.z, orient: box.orient };
      next[axis] = neg ? -mm : mm;
      proj.assembly3d[box.instanceId] = next;
      commit3dEdit();
    });
  };
  bindPosEdit('ed-3d-x', 'x');
  bindPosEdit('ed-3d-y', 'y');
  bindPosEdit('ed-3d-z', 'z');

  document.getElementById('btn-snap-floor')?.addEventListener('click', () => {
    ensureProject3dFields(proj);
    proj.assembly3d[box.instanceId] = { x: box.x, y: 0, z: box.z, orient: box.orient };
    commit3dEdit('Snapped to floor (Y = 0)');
  });

  document.getElementById('btn-snap-center-x')?.addEventListener('click', () => {
    const others = allBoxes.filter((b) => b.instanceId !== box.instanceId);
    const bb = computeBoundingBox(others.length ? others : allBoxes);
    const cx = (bb.minX + bb.maxX) / 2 - box.dx / 2;
    ensureProject3dFields(proj);
    proj.assembly3d[box.instanceId] = { x: cx, y: box.y, z: box.z, orient: box.orient };
    commit3dEdit('Centered along X');
  });

  document.getElementById('btn-3d-make-unique')?.addEventListener('click', () => {
    if (!part || part.qty <= 1) return;
    ensureProject3dFields(proj);
    // Decrement original qty by 1, create a unique part with this exact 3D placement
    const oldPl = proj.assembly3d[box.instanceId] || { x: box.x, y: box.y, z: box.z, orient: box.orient };
    // Shift higher instance placements down by 1 index
    for (let i = box.copyIndex; i < part.qty; i++) {
      const nextKey = `${part.id}__${i + 1}`;
      const curKey = `${part.id}__${i}`;
      if (proj.assembly3d[nextKey]) proj.assembly3d[curKey] = proj.assembly3d[nextKey];
      else delete proj.assembly3d[curKey];
    }
    delete proj.assembly3d[`${part.id}__${part.qty}`];
    part.qty -= 1;

    const newPart = {
      ...structuredClone(part),
      id: uid('pt'),
      name: `${part.name} (Unique)`,
      qty: 1,
      colorIndex: (part.colorIndex + 1) % PART_PALETTE.length,
    };
    proj.parts.push(newPart);
    const newInstId = `${newPart.id}__1`;
    proj.assembly3d[newInstId] = { ...oldPl };
    selected3dIds = new Set([newInstId]);
    commit3dEdit('Split into unique cutlist part');
  });

  document.getElementById('btn-3d-dup')?.addEventListener('click', () => {
    if (!part) return;
    ensureProject3dFields(proj);
    part.qty += 1;
    const newInstId = `${part.id}__${part.qty}`;
    // Place duplicate neatly offset above or beside the original
    proj.assembly3d[newInstId] = {
      x: box.x + (box.dy > box.dx ? box.dx + 40 : 0),
      y: box.y + (box.dy <= box.dx ? box.dy + 120 : 0),
      z: box.z,
      orient: box.orient,
    };
    selected3dIds = new Set([newInstId]);
    commit3dEdit('Duplicated piece in 3D & cutlist');
  });

  document.getElementById('btn-3d-del')?.addEventListener('click', () => {
    if (!part) return;
    ensureProject3dFields(proj);
    if (part.qty > 1) {
      for (let i = box.copyIndex; i < part.qty; i++) {
        const nextKey = `${part.id}__${i + 1}`;
        const curKey = `${part.id}__${i}`;
        if (proj.assembly3d[nextKey]) proj.assembly3d[curKey] = proj.assembly3d[nextKey];
        else delete proj.assembly3d[curKey];
      }
      delete proj.assembly3d[`${part.id}__${part.qty}`];
      part.qty -= 1;
    } else {
      delete proj.assembly3d[box.instanceId];
      proj.parts = proj.parts.filter((p) => p.id !== part.id);
    }
    selected3dIds.clear();
    commit3dEdit('Piece removed');
  });
}

function openAdd3dPieceModal() {
  const proj = getActiveProject();
  const unit = proj.settings.unit;
  if (proj.stocks.length === 0) {
    showToast('Add a stock material first');
    openStockModal(null);
    return;
  }

  const boxes = buildAssemblyBoxes(proj);
  const selBoxes = getSelectedBoxes(boxes);
  const refBox = selBoxes.length === 1 ? selBoxes[0] : null;

  openModal(`
    <div class="modal-head">
      <h2>Add 3D Piece</h2>
      <button class="btn btn-icon" id="modal-close">✕</button>
    </div>
    <form id="add-3d-form">
      <div class="modal-body">
        <div class="field">
          <label for="p3-name">Piece Name</label>
          <input class="input" id="p3-name" required placeholder="e.g. Divider Panel, Top Shelf, Cross Brace" autofocus />
        </div>
        <div class="form-grid-2">
          <div class="field">
            <label for="p3-stock">Material</label>
            <select class="select" id="p3-stock">
              ${proj.stocks.map((s) => `<option value="${esc(s.id)}">${esc(s.name)} (${s.type === 'sheet' ? '2D' : '1D'})</option>`).join('')}
            </select>
          </div>
          <div class="field">
            <label for="p3-orient">3D Orientation</label>
            <select class="select" id="p3-orient">
              ${ORIENTATIONS.map((o) => `<option value="${o.id}">${esc(o.label)}</option>`).join('')}
            </select>
          </div>
        </div>
        <div class="form-grid-2">
          <div class="field">
            <label for="p3-len">Length (L)</label>
            <input class="input" id="p3-len" required value="${esc(fmtDim(24 * MM_PER_INCH, proj))}" placeholder="${unitPlaceholder(unit)}" />
          </div>
          <div class="field" id="p3-wid-wrap">
            <label for="p3-wid">Width (W)</label>
            <input class="input" id="p3-wid" value="${esc(fmtDim(11.25 * MM_PER_INCH, proj))}" placeholder="${unitPlaceholder(unit)}" />
          </div>
        </div>
        <div class="field">
          <label for="p3-place">Initial 3D Placement</label>
          <select class="select" id="p3-place">
            ${refBox ? `<option value="on-top">Stack on top of "${esc(refBox.name)}"</option>` : ''}
            ${refBox ? `<option value="next-right">Flush right of "${esc(refBox.name)}"</option>` : ''}
            <option value="top-assembly">On top of assembly</option>
            <option value="side-assembly">Beside assembly (Right)</option>
            <option value="origin">At floor origin (0, 0, 0)</option>
          </select>
        </div>
      </div>
      <div class="modal-foot">
        <button type="button" class="btn" id="modal-cancel">Cancel</button>
        <button type="submit" class="btn btn-primary">Add to 3D & Cutlist</button>
      </div>
    </form>
  `);

  document.getElementById('modal-close').onclick = closeModal;
  document.getElementById('modal-cancel').onclick = closeModal;

  const stkSel = document.getElementById('p3-stock');
  const widWrap = document.getElementById('p3-wid-wrap');
  const syncStk = () => {
    const stk = proj.stocks.find((s) => s.id === stkSel.value);
    widWrap.style.display = stk?.type === 'sheet' ? '' : 'none';
  };
  stkSel.addEventListener('change', syncStk);
  syncStk();

  document.getElementById('add-3d-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const stk = proj.stocks.find((s) => s.id === stkSel.value);
    const isSheet = stk?.type === 'sheet';
    const lenMm = parseDimension(document.getElementById('p3-len').value, unit);
    const widMm = isSheet
      ? parseDimension(document.getElementById('p3-wid').value, unit)
      : (stk?.width || 3.5 * MM_PER_INCH);

    if (!lenMm || lenMm <= 0 || (isSheet && (!widMm || widMm <= 0))) {
      showToast('Enter valid dimensions (e.g. 24 3/8 or 600mm)');
      return;
    }

    const orient = document.getElementById('p3-orient').value;
    const newPart = {
      id: uid('pt'),
      name: document.getElementById('p3-name').value.trim(),
      stockId: stkSel.value,
      length: lenMm,
      width: widMm,
      qty: 1,
      grainLocked: true,
      edgeBanding: { top: false, bottom: false, left: false, right: false },
      notes: '',
      colorIndex: proj.parts.length % PART_PALETTE.length,
    };

    const { dx, dy, dz } = getOrientedDims(newPart, stk, orient);
    const bb = computeBoundingBox(boxes);
    const placeMode = document.getElementById('p3-place').value;
    let x = 0, y = 0, z = 0;

    if (placeMode === 'on-top' && refBox) {
      x = refBox.x;
      y = refBox.y + refBox.dy;
      z = refBox.z;
    } else if (placeMode === 'next-right' && refBox) {
      x = refBox.x + refBox.dx;
      y = refBox.y;
      z = refBox.z;
    } else if (placeMode === 'top-assembly' && boxes.length > 0) {
      x = bb.minX;
      y = bb.maxY;
      z = bb.minZ;
    } else if (placeMode === 'side-assembly' && boxes.length > 0) {
      x = bb.maxX + 40;
      y = 0;
      z = bb.minZ;
    }

    ensureProject3dFields(proj);
    proj.parts.push(newPart);
    const instId = `${newPart.id}__1`;
    proj.assembly3d[instId] = { x, y, z, orient };
    selected3dIds = new Set([instId]);

    closeModal();
    persistAndRender();
    showToast(`Added "${newPart.name}" to 3D & cutlist`);
  });
}

// ---------- VIEW 2: LAYOUTS (Cut Diagrams) ----------
function renderLayoutsView(proj, plan) {
  const unit = proj.settings.unit;
  const activeMaterials = [
    ...plan.sheetResults.filter((r) => r.sheets.length > 0).map((r) => ({ id: r.stockId, name: r.stockName, count: `${r.sheets.length} sh` })),
    ...plan.lumberResults.filter((r) => r.boards.length > 0).map((r) => ({ id: r.stockId, name: r.stockName, count: `${r.boards.length} bd` })),
  ];

  const filterChips = activeMaterials.length > 1
    ? `<div class="preset-chips no-print" style="margin-bottom:16px;">
         <button class="chip ${layoutMaterialFilter === 'all' ? 'btn-primary' : ''}" data-mat-filter="all">All Materials</button>
         ${activeMaterials.map((m) => `<button class="chip ${layoutMaterialFilter === m.id ? 'btn-primary' : ''}" data-mat-filter="${esc(m.id)}">${esc(m.name)} (${m.count})</button>`).join('')}
       </div>`
    : '';

  const unplacedHtml = plan.unplacedAll.length > 0
    ? `<div class="alert alert-warn">
         <strong>⚠️ Unplaced Pieces (${plan.unplacedAll.length}):</strong>
         <ul style="margin:6px 0 0; padding-left:18px;">
           ${plan.unplacedAll.map((u) => `<li><strong>${esc(u.name)}</strong> (${esc(fmtDim(u.length, proj))}${u.width ? ` × ${esc(fmtDim(u.width, proj))}` : ''}) on ${esc(u.stockName)} — ${esc(u.reason)}</li>`).join('')}
         </ul>
       </div>`
    : '';

  // 2D Sheet Diagrams
  let sheetsHtml = '';
  for (const sr of plan.sheetResults) {
    if (sr.sheets.length === 0) continue;
    if (layoutMaterialFilter !== 'all' && layoutMaterialFilter !== sr.stockId) continue;

    for (const sh of sr.sheets) {
      const svg = renderSheetSvg(sh, {
        unit,
        fractionPrecision: proj.settings.fractionPrecision,
        completedCuts: proj.completedCuts,
        selectedPartId,
        interactive: true,
      });

      const offcutSummary = sh.offcuts.length > 0
        ? `Reusable offcuts: ${sh.offcuts.slice(0, 3).map((o) => `${fmtDim(o.w, proj)} × ${fmtDim(o.h, proj)}`).join(', ')}`
        : 'No large offcuts remaining';

      sheetsHtml += `
        <article class="diagram-card">
          <div class="diagram-head">
            <div>
              <strong>${esc(sr.stockName)} — Sheet ${sh.sheetIndex} of ${sr.sheets.length}</strong>
              <span style="margin-left:8px; color:var(--ink-muted); font-size:13px;">${esc(fmtDim(sh.sheetLength, proj))} × ${esc(fmtDim(sh.sheetWidth, proj))}</span>
            </div>
            <div style="display:flex; gap:8px; align-items:center;">
              <span class="pill pill-sheet">${sh.placements.length} parts</span>
              <span class="pill pill-lumber">${sh.yieldPct.toFixed(1)}% yield</span>
            </div>
          </div>
          <div class="diagram-canvas">${svg}</div>
          <div class="diagram-foot">
            <span><span class="legend-dot"></span>Edge Banding</span>
            <span>·</span>
            <span>Kerf: ${esc(fmtDim(proj.settings.kerf, proj))}</span>
            <span>·</span>
            <span>${esc(offcutSummary)}</span>
          </div>
        </article>`;
    }
  }

  // 1D Lumber Diagrams
  let lumberHtml = '';
  for (const lr of plan.lumberResults) {
    if (lr.boards.length === 0) continue;
    if (layoutMaterialFilter !== 'all' && layoutMaterialFilter !== lr.stockId) continue;

    const boardsSvgHtml = lr.boards.map((b) => `
      <div style="margin-bottom:12px;">
        <div style="display:flex; justify-content:space-between; font-size:13px; margin-bottom:4px; padding:0 4px;">
          <strong>Board #${b.boardIndex}</strong>
          <span style="color:var(--ink-soft);">${b.cuts.length} cuts · ${b.yieldPct.toFixed(1)}% used · offcut ${esc(fmtDim(b.offcut, proj))}</span>
        </div>
        ${renderBoardSvg(b, {
          unit,
          fractionPrecision: proj.settings.fractionPrecision,
          completedCuts: proj.completedCuts,
          selectedPartId,
          interactive: true,
        })}
      </div>`).join('');

    lumberHtml += `
      <article class="diagram-card">
        <div class="diagram-head">
          <div>
            <strong>${esc(lr.stockName)} — ${lr.boards.length} Board${lr.boards.length === 1 ? '' : 's'}</strong>
            <span style="margin-left:8px; color:var(--ink-muted); font-size:13px;">${esc(formatLinearTotal(lr.totalStockLength, unit))} total</span>
          </div>
          <span class="pill pill-lumber">${lr.yieldPct.toFixed(1)}% yield</span>
        </div>
        <div class="diagram-canvas">${boardsSvgHtml}</div>
      </article>`;
  }

  const hasAny = sheetsHtml || lumberHtml;

  return `
    <div class="page-header">
      <div>
        <h1>Cut Diagrams</h1>
        <p>Optimized 2D guillotine sheet layouts and 1D linear board cuts. Tap any piece to highlight matching parts.</p>
      </div>
      <div class="header-actions no-print">
        <button class="btn" id="btn-print-layouts">🖨️ Print Cut Sheets</button>
        <button class="btn btn-primary" id="btn-go-shop">✅ Open Shop Mode</button>
      </div>
    </div>

    ${unplacedHtml}
    ${filterChips}

    ${hasAny ? `${sheetsHtml}${lumberHtml}` : `
      <div class="card">
        <div class="empty-state">
          <p>No cuts to display yet. Add materials and parts in <strong>Parts & Stock</strong>.</p>
          <button class="btn btn-primary" id="btn-back-build">Go to Parts & Stock</button>
        </div>
      </div>`}
  `;
}

function bindLayoutsEvents() {
  document.getElementById('btn-print-layouts')?.addEventListener('click', () => window.print());
  document.getElementById('btn-go-shop')?.addEventListener('click', () => {
    activeView = 'shop';
    render();
  });
  document.getElementById('btn-back-build')?.addEventListener('click', () => {
    activeView = 'build';
    render();
  });

  mainEl.querySelectorAll('[data-mat-filter]').forEach((btn) => {
    btn.addEventListener('click', () => {
      layoutMaterialFilter = btn.dataset.matFilter;
      render();
    });
  });

  // Tap any SVG piece to highlight all copies of that part
  mainEl.querySelectorAll('.svg-part').forEach((g) => {
    g.addEventListener('click', () => {
      const pid = g.dataset.partId;
      selectedPartId = selectedPartId === pid ? null : pid;
      render();
    });
  });
}

// ---------- VIEW 3: SHOP MODE (Workbench Checklist) ----------
function renderShopView(proj, plan) {
  const unit = proj.settings.unit;
  const total = plan.summary.totalCutInstances;
  const done = plan.summary.completedCount;
  const pct = total > 0 ? Math.round((done / total) * 100) : 0;

  const filterItem = (instanceId) => {
    const isDone = Boolean(proj.completedCuts[instanceId]);
    if (shopFilter === 'remaining') return !isDone;
    if (shopFilter === 'done') return isDone;
    return true;
  };

  let groupsHtml = '';

  // Sheet groups
  for (const sr of plan.sheetResults) {
    for (const sh of sr.sheets) {
      const visible = sh.placements.filter((p) => filterItem(p.instanceId));
      if (visible.length === 0 && shopFilter !== 'all') continue;

      const sheetDone = sh.placements.filter((p) => proj.completedCuts[p.instanceId]).length;
      const miniSvg = renderSheetSvg(sh, {
        unit,
        fractionPrecision: proj.settings.fractionPrecision,
        completedCuts: proj.completedCuts,
        interactive: true,
        compact: true,
      });

      const rows = visible.map((p) => {
        const isDone = Boolean(proj.completedCuts[p.instanceId]);
        const title = p.copyTotal > 1 ? `${p.name} (${p.copyIndex}/${p.copyTotal})` : p.name;
        return `
          <button class="shop-cut-row ${isDone ? 'is-done' : ''}" data-toggle-cut="${esc(p.instanceId)}">
            <span class="shop-check">${isDone ? '✓' : ''}</span>
            <div class="shop-cut-info">
              <div class="shop-cut-name">${esc(title)}</div>
              <div style="font-size:12.5px; color:var(--ink-soft); display:flex; flex-wrap:wrap; gap:6px; align-items:center; margin-top:2px;">
                <span>${p.rotated ? '↻ Rotated 90°' : '→ Along grain'}</span>
                ${edgeBandingBadges(p.edgeBanding)}
                ${p.notes ? `<span>· ${esc(p.notes)}</span>` : ''}
              </div>
            </div>
            <div class="shop-cut-dim">${esc(fmtDim(p.placedW, proj))} × ${esc(fmtDim(p.placedH, proj))}</div>
          </button>`;
      }).join('');

      groupsHtml += `
        <section class="card">
          <div class="card-header">
            <h2 class="card-title">${esc(sr.stockName)} · Sheet ${sh.sheetIndex}</h2>
            <span class="pill ${sheetDone === sh.placements.length ? 'pill-lumber' : 'pill-sheet'}">${sheetDone}/${sh.placements.length} cut</span>
          </div>
          <div class="diagram-canvas" style="padding:10px 12px 4px;">${miniSvg}</div>
          <div class="shop-cut-list">${rows}</div>
        </section>`;
    }
  }

  // Lumber groups
  for (const lr of plan.lumberResults) {
    for (const b of lr.boards) {
      const visible = b.cuts.filter((c) => filterItem(c.instanceId));
      if (visible.length === 0 && shopFilter !== 'all') continue;

      const boardDone = b.cuts.filter((c) => proj.completedCuts[c.instanceId]).length;
      const miniSvg = renderBoardSvg(b, {
        unit,
        fractionPrecision: proj.settings.fractionPrecision,
        completedCuts: proj.completedCuts,
        interactive: true,
      });

      const rows = visible.map((c) => {
        const isDone = Boolean(proj.completedCuts[c.instanceId]);
        const title = c.copyTotal > 1 ? `${c.name} (${c.copyIndex}/${c.copyTotal})` : c.name;
        return `
          <button class="shop-cut-row ${isDone ? 'is-done' : ''}" data-toggle-cut="${esc(c.instanceId)}">
            <span class="shop-check">${isDone ? '✓' : ''}</span>
            <div class="shop-cut-info">
              <div class="shop-cut-name">${esc(title)}</div>
              ${c.notes ? `<div style="font-size:12.5px; color:var(--ink-soft); margin-top:2px;">${esc(c.notes)}</div>` : ''}
            </div>
            <div class="shop-cut-dim">${esc(fmtDim(c.length, proj))}</div>
          </button>`;
      }).join('');

      groupsHtml += `
        <section class="card">
          <div class="card-header">
            <h2 class="card-title">${esc(lr.stockName)} · Board #${b.boardIndex}</h2>
            <span class="pill pill-lumber">${boardDone}/${b.cuts.length} cut</span>
          </div>
          <div class="diagram-canvas" style="padding:10px 12px 2px;">${miniSvg}</div>
          <div class="shop-cut-list">${rows}</div>
        </section>`;
    }
  }

  const awakeActive = Boolean(wakeLockSentinel);

  return `
    <div class="page-header">
      <div>
        <h1>Shop Mode</h1>
        <p>Tap any cut row or diagram piece to mark it cut. Great on a phone or tablet at the saw.</p>
      </div>
      <div class="header-actions no-print">
        ${'wakeLock' in navigator ? `<button class="btn ${awakeActive ? 'btn-success' : ''}" id="btn-wakelock">${awakeActive ? '🔆 Screen Awake ON' : '🔆 Keep Screen Awake'}</button>` : ''}
        <button class="btn" id="btn-reset-checks">↺ Reset Progress</button>
      </div>
    </div>

    <div class="progress-wrap">
      <div style="display:flex; justify-content:space-between; align-items:center;">
        <strong>Cutting Progress: ${done} of ${total} pieces</strong>
        <strong style="color:var(--accent-2);">${pct}%</strong>
      </div>
      <div class="progress-bar-track">
        <div class="progress-bar-fill" style="width:${pct}%;"></div>
      </div>
      <div class="preset-chips" style="margin-top:12px;">
        <button class="chip ${shopFilter === 'remaining' ? 'btn-primary' : ''}" data-shop-filter="remaining">Remaining (${total - done})</button>
        <button class="chip ${shopFilter === 'all' ? 'btn-primary' : ''}" data-shop-filter="all">All (${total})</button>
        <button class="chip ${shopFilter === 'done' ? 'btn-primary' : ''}" data-shop-filter="done">Completed (${done})</button>
      </div>
    </div>

    ${groupsHtml || `<div class="card"><div class="empty-state">${total === 0 ? 'Add parts to build your cutting checklist.' : (shopFilter === 'remaining' ? '🎉 All cuts completed! Time for glue-up.' : 'No cuts in this filter.')}</div></div>`}
  `;
}

function bindShopEvents(proj) {
  const toggleInstance = (instanceId) => {
    if (!instanceId) return;
    if (proj.completedCuts[instanceId]) {
      delete proj.completedCuts[instanceId];
    } else {
      proj.completedCuts[instanceId] = true;
    }
    persistAndRender();
  };

  mainEl.querySelectorAll('[data-toggle-cut]').forEach((btn) => {
    btn.addEventListener('click', () => toggleInstance(btn.dataset.toggleCut));
  });

  // Also allow tapping directly on the diagram pieces in Shop Mode!
  mainEl.querySelectorAll('.svg-part').forEach((g) => {
    g.addEventListener('click', () => toggleInstance(g.dataset.instanceId));
  });

  mainEl.querySelectorAll('[data-shop-filter]').forEach((btn) => {
    btn.addEventListener('click', () => {
      shopFilter = btn.dataset.shopFilter;
      render();
    });
  });

  document.getElementById('btn-reset-checks')?.addEventListener('click', () => {
    if (Object.keys(proj.completedCuts).length === 0) return;
    if (!confirm('Clear all completed cut checkmarks for this project?')) return;
    proj.completedCuts = {};
    persistAndRender();
    showToast('Shop checklist reset');
  });

  document.getElementById('btn-wakelock')?.addEventListener('click', toggleWakeLock);
}

async function toggleWakeLock() {
  try {
    if (wakeLockSentinel) {
      await wakeLockSentinel.release();
      wakeLockSentinel = null;
      showToast('Screen wake lock turned off');
    } else {
      wakeLockSentinel = await navigator.wakeLock.request('screen');
      wakeLockSentinel.addEventListener('release', () => {
        wakeLockSentinel = null;
        if (activeView === 'shop' || activeView === 'planner') render();
      });
      showToast('Screen will stay awake while building');
    }
    render();
  } catch (err) {
    showToast('Could not activate wake lock on this browser');
  }
}

// ---------- VIEW 4: BOM & EXPORT ----------
function renderExportView(proj, plan) {
  const unit = proj.settings.unit;

  const sheetBomRows = plan.sheetResults
    .filter((r) => r.sheets.length > 0)
    .map((r) => `
      <tr>
        <td><strong>${esc(r.stockName)}</strong><div style="font-size:12px;color:var(--ink-muted);">${esc(fmtDim(r.sheetLength, proj))} × ${esc(fmtDim(r.sheetWidth, proj))}</div></td>
        <td>Sheet (2D)</td>
        <td class="dim-mono">${r.sheets.length} sheet${r.sheets.length === 1 ? '' : 's'}</td>
        <td class="dim-mono">${esc(formatArea(r.totalSheetArea, unit))} (${r.yieldPct.toFixed(0)}% yield)</td>
        <td class="dim-mono">${fmtMoney(r.costPerSheet)}</td>
        <td class="dim-mono"><strong>${fmtMoney(r.totalCost)}</strong></td>
      </tr>`).join('');

  const lumberBomRows = plan.lumberResults
    .filter((r) => r.boards.length > 0)
    .map((r) => `
      <tr>
        <td><strong>${esc(r.stockName)}</strong><div style="font-size:12px;color:var(--ink-muted);">${esc(fmtDim(r.stockLength, proj))} stock</div></td>
        <td>Lumber (1D)</td>
        <td class="dim-mono">${r.boards.length} board${r.boards.length === 1 ? '' : 's'}</td>
        <td class="dim-mono">${esc(formatLinearTotal(r.totalStockLength, unit))} (${r.yieldPct.toFixed(0)}% yield)</td>
        <td class="dim-mono">${fmtMoney(r.costPerBoard)}</td>
        <td class="dim-mono"><strong>${fmtMoney(r.totalCost)}</strong></td>
      </tr>`).join('');

  const ebRow = plan.summary.edgeBandingNetMm > 0
    ? `<tr>
         <td><strong>Edge Banding</strong><div style="font-size:12px;color:var(--ink-muted);">Net ${esc(formatLinearTotal(plan.summary.edgeBandingNetMm, unit))} + ${proj.settings.edgeBandingOveragePct}% overage</div></td>
         <td>Trim</td>
         <td class="dim-mono">${esc(formatLinearTotal(plan.summary.edgeBandingWithOverageMm, unit))}</td>
         <td class="dim-mono">—</td>
         <td class="dim-mono">${fmtMoney(proj.settings.edgeBandingCostPerFoot)}/ft</td>
         <td class="dim-mono"><strong>${fmtMoney(plan.summary.edgeBandingCost)}</strong></td>
       </tr>`
    : '';

  return `
    <div class="page-header">
      <div>
        <h1>Bill of Materials & Import / Export</h1>
        <p>Shopping list, cost estimate, printable workshop sheets, and moving projects between devices.</p>
      </div>
      <div class="header-actions no-print">
        <button class="btn btn-primary" id="btn-print-bom">🖨️ Print Shop Sheet</button>
      </div>
    </div>

    <section class="card">
      <div class="card-header">
        <h2 class="card-title">Bill of Materials — ${esc(proj.name)}</h2>
        <strong style="font-size:17px; color:var(--accent);">Total Est. ${fmtMoney(plan.summary.grandTotalCost)}</strong>
      </div>
      <div class="card-body" style="padding:0;">
        <div class="table-wrap">
          <table class="parts-table">
            <thead>
              <tr>
                <th>Material</th>
                <th>Type</th>
                <th>Buy Qty</th>
                <th>Total Area / Length</th>
                <th>Unit Cost</th>
                <th>Subtotal</th>
              </tr>
            </thead>
            <tbody>
              ${sheetBomRows}${lumberBomRows}${ebRow}
              ${!sheetBomRows && !lumberBomRows ? `<tr><td colspan="6" class="empty-state">No materials calculated yet.</td></tr>` : ''}
            </tbody>
          </table>
        </div>
      </div>
    </section>

    <section class="card no-print">
      <div class="card-header">
        <h2 class="card-title">Import & Export Projects</h2>
      </div>
      <div class="card-body">
        <p style="margin:0 0 14px; color:var(--ink-soft); font-size:13.5px;">
          Projects auto-save locally in this browser. To move a project between devices, use <strong>either</strong> a <code>.json</code> file <strong>or</strong> text (Share Link, Share Code, or JSON) — you only need one.
        </p>
        <div style="font-size:11.5px; font-weight:700; text-transform:uppercase; color:var(--ink-muted); margin-bottom:6px;">Import</div>
        <div style="display:flex; flex-wrap:wrap; gap:8px; margin-bottom:14px;">
          <button class="btn btn-primary" id="btn-sync-repo">🔄 Sync from Repo</button>
          <button class="btn" id="btn-paste-json">📥 Import from Text (Link / Code / JSON)</button>
          <button class="btn" id="btn-import-json">📂 Import .json File</button>
        </div>
        <div style="font-size:11.5px; font-weight:700; text-transform:uppercase; color:var(--ink-muted); margin-bottom:6px;">Export & Share</div>
        <div style="display:flex; flex-wrap:wrap; gap:8px;">
          <button class="btn" id="btn-copy-share-link">🔗 Copy Share Link</button>
          <button class="btn" id="btn-copy-project-json">📋 Copy Project JSON</button>
          <button class="btn" id="btn-export-project">⬇️ Download Project (.json)</button>
          <button class="btn" id="btn-export-all">📦 Download All (.json)</button>
          <button class="btn" id="btn-export-csv">📊 Download Cutlist (.csv)</button>
          ${navigator.share ? `<button class="btn" id="btn-share-json">📤 Share File</button>` : ''}
        </div>
      </div>
    </section>

    <!-- Print-only full diagrams so printing from BOM produces a complete workshop packet -->
    <div class="print-only-diagrams" style="margin-top:20px;">
      ${plan.sheetResults.flatMap((sr) => sr.sheets.map((sh) => `
        <article class="diagram-card">
          <div class="diagram-head">
            <strong>${esc(sr.stockName)} — Sheet ${sh.sheetIndex} of ${sr.sheets.length}</strong>
            <span>${sh.yieldPct.toFixed(1)}% yield · ${sh.placements.length} parts</span>
          </div>
          <div class="diagram-canvas">
            ${renderSheetSvg(sh, { unit, fractionPrecision: proj.settings.fractionPrecision, completedCuts: proj.completedCuts, interactive: false })}
          </div>
        </article>`)).join('')}
      ${plan.lumberResults.filter((lr) => lr.boards.length > 0).map((lr) => `
        <article class="diagram-card">
          <div class="diagram-head">
            <strong>${esc(lr.stockName)} — ${lr.boards.length} Boards</strong>
            <span>${lr.yieldPct.toFixed(1)}% yield</span>
          </div>
          <div class="diagram-canvas">
            ${lr.boards.map((b) => renderBoardSvg(b, { unit, fractionPrecision: proj.settings.fractionPrecision, completedCuts: proj.completedCuts, interactive: false })).join('')}
          </div>
        </article>`).join('')}
    </div>
  `;
}

function downloadFile(filename, content, mimeType) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

function slugify(name) {
  return String(name || 'project').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'project';
}

async function copyTextWithFallback(text, label) {
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(text);
      showToast(`${label} copied to clipboard!`);
      return;
    }
  } catch {
    // Fall through to modal display
  }
  openModal(`
    <div class="modal-head">
      <h2>Copy ${esc(label)}</h2>
      <button class="btn btn-icon" id="modal-close">✕</button>
    </div>
    <div class="modal-body">
      <textarea class="input" id="copy-fallback-ta" rows="6" readonly style="font-family:var(--font-mono);font-size:12px;">${esc(text)}</textarea>
      <span class="field-hint">Select all and copy, then paste on your other device.</span>
    </div>
    <div class="modal-foot">
      <button class="btn btn-primary" id="modal-cancel">Done</button>
    </div>
  `);
  document.getElementById('modal-close').onclick = closeModal;
  document.getElementById('modal-cancel').onclick = closeModal;
  document.getElementById('copy-fallback-ta')?.select();
}

async function copyProjectShareLink(proj) {
  const payload = buildProjectExportPayload(proj);
  const token = await encodeShareToken(payload);
  const base = `${window.location.origin}${window.location.pathname}`;
  const url = `${base}#import=${token}`;
  await copyTextWithFallback(url, 'Project Share Link');
}

function openPasteImportModal() {
  openModal(`
    <div class="modal-head">
      <h2>Import from Text</h2>
      <button class="btn btn-icon" id="modal-close">✕</button>
    </div>
    <form id="paste-import-form">
      <div class="modal-body">
        <div class="field">
          <label for="paste-import-ta">Paste a Share Link, Share Code (<code>z.…</code>), or Project JSON</label>
          <textarea class="input" id="paste-import-ta" rows="7" required placeholder="Paste a https://.../#import=... Share Link, a z.... Share Code, or raw JSON" style="font-family:var(--font-mono);font-size:12px;"></textarea>
        </div>
      </div>
      <div class="modal-foot">
        <button type="button" class="btn" id="modal-cancel">Cancel</button>
        <button type="submit" class="btn btn-primary">Import Project</button>
      </div>
    </form>
  `);
  document.getElementById('modal-close').onclick = closeModal;
  document.getElementById('modal-cancel').onclick = closeModal;

  document.getElementById('paste-import-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const raw = document.getElementById('paste-import-ta').value.trim();
    if (!raw) return;
    try {
      let jsonText = raw;
      const hashIdx = raw.indexOf('#import=');
      if (hashIdx >= 0) {
        jsonText = await decodeShareToken(raw.slice(hashIdx + '#import='.length));
      } else if (raw.startsWith('z.') || raw.startsWith('p.')) {
        jsonText = await decodeShareToken(raw);
      }
      const imported = parseImportedJson(jsonText);
      let added = 0;
      let updated = 0;
      let lastProj = null;
      for (const imp of imported) {
        const res = upsertProjectFromImport(state, imp, { mode: 'merge' });
        lastProj = res.project;
        if (res.action === 'updated') updated++;
        else added++;
      }
      if (lastProj) state.activeProjectId = lastProj.id;
      layoutMaterialFilter = 'all';
      selected3dIds.clear();
      fitOnNext3dMount = true;
      closeModal();
      persistAndRender();
      showToast(`Imported: ${added} added, ${updated} updated (checkmarks preserved)`);
    } catch (err) {
      showToast(`Import failed: ${err.message}`);
    }
  });
}

function bindExportEvents(proj) {
  document.getElementById('btn-print-bom')?.addEventListener('click', () => window.print());
  document.getElementById('btn-sync-repo')?.addEventListener('click', () => openSyncRepoModal());

  document.getElementById('btn-copy-share-link')?.addEventListener('click', () => copyProjectShareLink(proj));

  document.getElementById('btn-copy-project-json')?.addEventListener('click', () => {
    copyTextWithFallback(buildProjectExportPayload(proj), 'Project JSON');
  });

  document.getElementById('btn-paste-json')?.addEventListener('click', () => openPasteImportModal());

  document.getElementById('btn-export-project')?.addEventListener('click', () => {
    downloadFile(`${slugify(proj.name)}.kerfcraft.json`, buildProjectExportPayload(proj), 'application/json');
    showToast('Project JSON downloaded');
  });

  document.getElementById('btn-export-all')?.addEventListener('click', () => {
    downloadFile(`kerfcraft-backup-${new Date().toISOString().slice(0, 10)}.json`, buildAllProjectsBackupPayload(state.projects), 'application/json');
    showToast('All projects backup downloaded');
  });

  document.getElementById('btn-import-json')?.addEventListener('click', () => {
    jsonFileInput.value = '';
    jsonFileInput.click();
  });

  document.getElementById('btn-export-csv')?.addEventListener('click', () => {
    const csv = buildCsvExport(proj, (mm) => fmtDim(mm, proj));
    downloadFile(`${slugify(proj.name)}-cutlist.csv`, csv, 'text/csv');
    showToast('CSV cutlist downloaded');
  });

  document.getElementById('btn-share-json')?.addEventListener('click', async () => {
    try {
      const payload = buildProjectExportPayload(proj);
      const file = new File([payload], `${slugify(proj.name)}.kerfcraft.json`, { type: 'application/json' });
      if (navigator.canShare && navigator.canShare({ files: [file] })) {
        await navigator.share({ title: proj.name, text: `KerfCraft cutlist: ${proj.name}`, files: [file] });
      } else {
        await navigator.share({ title: proj.name, text: payload });
      }
    } catch (err) {
      if (err.name !== 'AbortError') showToast('Share canceled or unavailable');
    }
  });
}

// ---------- MODALS ----------
function openModal(html) {
  modalDirty = false;
  modalBox.innerHTML = html;
  modalBackdrop.classList.add('open');
  modalBackdrop.setAttribute('aria-hidden', 'false');
}

function closeModal() {
  modalDirty = false;
  modalBackdrop.classList.remove('open');
  modalBackdrop.setAttribute('aria-hidden', 'true');
  modalBox.innerHTML = '';
}

function nudgeModal() {
  modalBox.classList.remove('nudge');
  void modalBox.offsetWidth; // restart animation
  modalBox.classList.add('nudge');
}

modalBox.addEventListener('input', () => { modalDirty = true; });
modalBox.addEventListener('change', () => { modalDirty = true; });

// Do NOT close modals on accidental backdrop clicks (prevents losing form progress!)
modalBackdrop.addEventListener('click', (e) => {
  if (e.target === modalBackdrop) {
    nudgeModal();
  }
});

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && modalBackdrop.classList.contains('open')) {
    if (!modalDirty || confirm('Discard unsaved changes?')) {
      closeModal();
    }
    return;
  }
  // Cmd/Ctrl+Z undo in 3D Assembly view (when not typing inside an input)
  if (
    activeView === 'assembly3d' &&
    !modalBackdrop.classList.contains('open') &&
    (e.metaKey || e.ctrlKey) &&
    !e.shiftKey &&
    e.key.toLowerCase() === 'z' &&
    !['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName)
  ) {
    e.preventDefault();
    performUndo3d();
  }
});

// Stock Add/Edit Modal
function openStockModal(existing) {
  const proj = getActiveProject();
  const unit = proj.settings.unit;
  const isEdit = Boolean(existing);

  const initial = existing || {
    type: 'sheet',
    name: '3/4" Baltic Birch (4×8)',
    length: 96 * MM_PER_INCH,
    width: 48 * MM_PER_INCH,
    thickness: 0.75 * MM_PER_INCH,
    cost: 180,
    altLengths: [],
  };

  let activeAltLengths = Array.isArray(initial.altLengths) ? structuredClone(initial.altLengths) : [];
  let presetTab = 'plywood'; // 'plywood' | 'hardwood' | 'standard'
  let hardwoodLenFt = 8;     // 8 | 4
  const hasPlacedPartsForStock = isEdit && proj.parts.some((p) => {
    if (p.stockId !== existing.id) return false;
    const qty = Math.max(0, Math.floor(Number(p.qty) || 0));
    for (let i = 1; i <= qty; i++) {
      const pl = proj.assembly3d?.[`${p.id}__${i}`];
      if (pl && Number.isFinite(pl.x) && Number.isFinite(pl.y) && Number.isFinite(pl.z)) return true;
    }
    return false;
  });

  openModal(`
    <div class="modal-head">
      <h2>${isEdit ? 'Edit Material' : 'Add Stock Material'}</h2>
      <button class="btn btn-icon" id="modal-close">✕</button>
    </div>
    <form id="stock-form">
      <div class="modal-body">
        ${!isEdit ? `
          <div style="background:var(--bg); border:1px solid var(--border); border-radius:var(--radius-sm); padding:10px 12px;">
            <div style="display:flex; flex-wrap:wrap; justify-content:space-between; align-items:center; gap:6px; margin-bottom:8px;">
              <div class="preset-chips" id="preset-cat-tabs">
                <button type="button" class="chip is-active" data-preset-tab="plywood">Baltic Birch</button>
                <button type="button" class="chip" data-preset-tab="hardwood">4/4 Hardwoods</button>
                <button type="button" class="chip" data-preset-tab="standard">Standard</button>
              </div>
              <div class="preset-chips" id="hardwood-len-toggle" style="display:none;">
                <button type="button" class="chip is-active" data-hw-len="8">8' Board</button>
                <button type="button" class="chip" data-hw-len="4">4' Board</button>
              </div>
            </div>
            <div class="preset-chips" id="preset-list-host"></div>
            <div class="field-hint" id="preset-cat-hint" style="margin-top:6px;">Baltic Birch 4'×8' full & 4'×4' half sheets.</div>
          </div>` : ''}

        <div class="form-grid-2">
          <div class="field">
            <label for="stk-type">Stock Type</label>
            <select class="select" id="stk-type">
              <option value="sheet" ${initial.type === 'sheet' ? 'selected' : ''}>Sheet Goods (2D)</option>
              <option value="lumber" ${initial.type === 'lumber' ? 'selected' : ''}>Dimensional Lumber (1D)</option>
            </select>
          </div>
          <div class="field">
            <label for="stk-cost">Cost per Sheet/Board ($)</label>
            <input class="input" id="stk-cost" type="number" step="0.01" min="0" value="${initial.cost}" />
          </div>
        </div>

        <div class="field">
          <label for="stk-name">Material Name</label>
          <input class="input" id="stk-name" required value="${esc(initial.name)}" placeholder="e.g. 3/4&quot; Baltic Birch or 4/4 Cherry" />
        </div>

        <div class="form-grid-2">
          <div class="field">
            <label for="stk-len" id="stk-len-label">${initial.type === 'sheet' ? 'Sheet Length (Grain)' : 'Board Length'}</label>
            <input class="input" id="stk-len" required value="${esc(fmtDim(initial.length, proj))}" placeholder="${unitPlaceholder(unit)}" />
          </div>
          <div class="field">
            <label for="stk-wid" id="stk-wid-label">${initial.type === 'sheet' ? 'Sheet Width' : 'Board Width'}</label>
            <input class="input" id="stk-wid" required value="${esc(fmtDim(initial.width, proj))}" placeholder="${unitPlaceholder(unit)}" />
          </div>
        </div>

        <div class="field">
          <div style="display:flex; align-items:center; justify-content:space-between; gap:8px;">
            <label for="stk-thk" style="margin:0;">Thickness</label>
            <div class="preset-chips" id="stk-thk-chips" style="display:${initial.type === 'sheet' ? 'flex' : 'none'};">
              <button type="button" class="chip" data-quick-thk="${0.25 * MM_PER_INCH}">1/4"</button>
              <button type="button" class="chip" data-quick-thk="${0.5 * MM_PER_INCH}">1/2"</button>
              <button type="button" class="chip" data-quick-thk="${0.75 * MM_PER_INCH}">3/4"</button>
            </div>
          </div>
          <input class="input" id="stk-thk" required value="${esc(fmtDim(initial.thickness, proj))}" placeholder="e.g. 3/4&quot; or 18mm" />
          <span class="field-hint" id="stk-alt-note">Tip: You can type fractions (96, 48, 3/4), feet (8'), or metric (2440mm) anytime.</span>
        </div>

        ${hasPlacedPartsForStock ? `
          <div style="background:var(--bg); border:1px solid var(--border); border-radius:var(--radius-sm); padding:10px 12px;">
            <label style="display:flex; align-items:flex-start; gap:8px; cursor:pointer; font-size:13px; font-weight:600; color:var(--ink);">
              <input type="checkbox" id="stk-keep-outer" checked style="margin-top:2px; width:16px; height:16px; accent-color:var(--accent);" />
              <span>Keep outer assembly dimensions when thickness changes</span>
            </label>
            <div class="field-hint" id="stk-keep-outer-hint" style="margin:4px 0 0 24px;">
              Automatically adjusts mating part sizes &amp; 3D placements to keep overall dimensions flush.
            </div>
          </div>` : ''}
      </div>
      <div class="modal-foot">
        <button type="button" class="btn" id="modal-cancel">Cancel</button>
        <button type="submit" class="btn btn-primary">${isEdit ? 'Save Changes' : 'Add Material'}</button>
      </div>
    </form>
  `);

  document.getElementById('modal-close').onclick = closeModal;
  document.getElementById('modal-cancel').onclick = closeModal;

  const typeSel = document.getElementById('stk-type');
  const thkInput = document.getElementById('stk-thk');
  const thkChips = document.getElementById('stk-thk-chips');
  const keepOuterCb = document.getElementById('stk-keep-outer');
  const keepOuterHint = document.getElementById('stk-keep-outer-hint');

  const syncThicknessUi = () => {
    const curMm = parseDimension(thkInput?.value || '', unit);
    if (thkChips) {
      thkChips.style.display = typeSel.value === 'sheet' ? 'flex' : 'none';
      thkChips.querySelectorAll('[data-quick-thk]').forEach((btn) => {
        const val = Number(btn.dataset.quickThk);
        btn.classList.toggle('is-active', curMm !== null && Math.abs(curMm - val) < 0.2);
      });
    }
    if (keepOuterHint && isEdit) {
      if (curMm !== null && Math.abs(curMm - existing.thickness) > 0.05) {
        if (keepOuterCb?.checked) {
          keepOuterHint.textContent = `Thickness changing ${fmtDim(existing.thickness, proj)} → ${fmtDim(curMm, proj)} — mating part sizes & 3D joints will auto-adjust to keep outer dimensions.`;
        } else {
          keepOuterHint.textContent = `Thickness changing ${fmtDim(existing.thickness, proj)} → ${fmtDim(curMm, proj)} — mating parts & 3D positions will stay as-is.`;
        }
      } else {
        keepOuterHint.textContent = 'Automatically adjusts mating part sizes & 3D placements to keep overall dimensions flush.';
      }
    }
  };

  thkChips?.querySelectorAll('[data-quick-thk]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const val = Number(btn.dataset.quickThk);
      thkInput.value = fmtDim(val, proj);
      modalDirty = true;
      syncThicknessUi();
    });
  });
  thkInput?.addEventListener('input', syncThicknessUi);
  keepOuterCb?.addEventListener('change', syncThicknessUi);

  const syncLabels = () => {
    const isSh = typeSel.value === 'sheet';
    document.getElementById('stk-len-label').textContent = isSh ? 'Sheet Length (Grain)' : 'Board Length';
    document.getElementById('stk-wid-label').textContent = isSh ? 'Sheet Width' : 'Board Width';
    const altNote = document.getElementById('stk-alt-note');
    if (altNote) {
      if (!isSh && activeAltLengths.length > 0) {
        altNote.textContent = `1D optimizer will also auto-use ${activeAltLengths.map((a) => `${fmtDim(a.length, proj)} ($${a.cost.toFixed(2)})`).join(', ')} for short remainders.`;
      } else {
        altNote.textContent = "Tip: You can type fractions (96, 48, 3/4), feet (8'), or metric (2440mm) anytime.";
      }
    }
    syncThicknessUi();
  };
  typeSel.addEventListener('change', () => {
    if (typeSel.value === 'sheet') activeAltLengths = [];
    syncLabels();
  });

  const renderPresetList = () => {
    const host = document.getElementById('preset-list-host');
    const hwToggle = document.getElementById('hardwood-len-toggle');
    const hint = document.getElementById('preset-cat-hint');
    if (!host) return;

    if (hwToggle) hwToggle.style.display = presetTab === 'hardwood' ? 'flex' : 'none';
    if (hint) {
      if (presetTab === 'plywood') hint.textContent = "Shop Baltic Birch: 1/2\" & 3/4\" in 4'×8' full or 4'×4' half sheets.";
      else if (presetTab === 'hardwood') hint.textContent = `4/4 rough boards (6"–8" wide, defaults to 7" — editable below). ${hardwoodLenFt === 8 ? "8' presets auto-pair with 4' boards for short remainders." : "4' board pricing selected."}`;
      else hint.textContent = 'Common workshop sheet goods and dimensional lumber.';
    }

    const filtered = STOCK_PRESETS
      .map((pr, idx) => ({ pr, idx }))
      .filter(({ pr }) => {
        if (pr.category !== presetTab) return false;
        if (presetTab === 'hardwood' && pr.boardFtLen !== hardwoodLenFt) return false;
        return true;
      });

    host.innerHTML = filtered
      .map(({ pr, idx }) => `<button type="button" class="chip" data-preset="${idx}">${esc(pr.label)}</button>`)
      .join('');

    host.querySelectorAll('[data-preset]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const pr = STOCK_PRESETS[Number(btn.dataset.preset)];
        document.getElementById('stk-type').value = pr.type;
        document.getElementById('stk-name').value = pr.name;
        document.getElementById('stk-len').value = fmtDim(pr.length, proj);
        document.getElementById('stk-wid').value = fmtDim(pr.width, proj);
        document.getElementById('stk-thk').value = fmtDim(pr.thickness, proj);
        document.getElementById('stk-cost').value = pr.cost;
        activeAltLengths = Array.isArray(pr.altLengths) ? structuredClone(pr.altLengths) : [];
        modalDirty = true;
        syncLabels();
      });
    });
  };

  modalBox.querySelectorAll('[data-preset-tab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      presetTab = btn.dataset.presetTab;
      modalBox.querySelectorAll('[data-preset-tab]').forEach((b) => b.classList.toggle('is-active', b.dataset.presetTab === presetTab));
      renderPresetList();
    });
  });

  modalBox.querySelectorAll('[data-hw-len]').forEach((btn) => {
    btn.addEventListener('click', () => {
      hardwoodLenFt = Number(btn.dataset.hwLen);
      modalBox.querySelectorAll('[data-hw-len]').forEach((b) => b.classList.toggle('is-active', Number(b.dataset.hwLen) === hardwoodLenFt));
      renderPresetList();
    });
  });

  renderPresetList();
  syncLabels();

  document.getElementById('stock-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const lenMm = parseDimension(document.getElementById('stk-len').value, unit);
    const widMm = parseDimension(document.getElementById('stk-wid').value, unit);
    const thkMm = parseDimension(document.getElementById('stk-thk').value, unit);
    if (!lenMm || !widMm || !thkMm) {
      showToast('Please enter valid dimensions (e.g. 96", 8\', or 2440mm)');
      return;
    }
    const payload = {
      id: existing ? existing.id : uid('stk'),
      type: typeSel.value,
      name: document.getElementById('stk-name').value.trim(),
      length: lenMm,
      width: widMm,
      thickness: thkMm,
      cost: Math.max(0, parseFloat(document.getElementById('stk-cost').value) || 0),
      ...(typeSel.value === 'lumber' && activeAltLengths.length > 0 ? { altLengths: activeAltLengths } : {}),
    };
    let toastMsg = isEdit ? 'Material updated' : 'Material added';
    if (isEdit) {
      const idx = proj.stocks.findIndex((s) => s.id === existing.id);
      if (idx >= 0) {
        const shouldKeepOuter = Boolean(keepOuterCb?.checked) && Math.abs(thkMm - existing.thickness) > 0.05;
        if (shouldKeepOuter) {
          pushUndo3d(proj);
          proj.stocks[idx] = { ...payload, thickness: existing.thickness };
          const res = applyStockThicknessChange(proj, existing.id, thkMm);
          if (res.adjustedParts > 0 || res.movedInstances > 0) {
            toastMsg = `Material updated — kept outer dimensions (${res.adjustedParts} part${res.adjustedParts === 1 ? '' : 's'} resized, ${res.movedInstances} piece${res.movedInstances === 1 ? '' : 's'} shifted)`;
          }
        } else {
          proj.stocks[idx] = payload;
        }
      }
    } else {
      proj.stocks.push(payload);
    }
    closeModal();
    persistAndRender();
    showToast(toastMsg);
  });
}

// Part Add/Edit Modal
function openPartModal(existing) {
  const proj = getActiveProject();
  const unit = proj.settings.unit;
  if (proj.stocks.length === 0) {
    showToast('Add a stock material first!');
    openStockModal(null);
    return;
  }

  const isEdit = Boolean(existing);
  const initial = existing || {
    name: '',
    stockId: proj.stocks[0].id,
    length: 24 * MM_PER_INCH,
    width: 12 * MM_PER_INCH,
    qty: 1,
    grainLocked: true,
    edgeBanding: { top: false, bottom: false, left: false, right: false },
    notes: '',
    colorIndex: proj.parts.length % PART_PALETTE.length,
  };

  const ebState = { ...initial.edgeBanding };

  openModal(`
    <div class="modal-head">
      <h2>${isEdit ? 'Edit Part' : 'Add Cutlist Part'}</h2>
      <button class="btn btn-icon" id="modal-close">✕</button>
    </div>
    <form id="part-form">
      <div class="modal-body">
        <div class="field">
          <label for="pt-name">Part Name</label>
          <input class="input" id="pt-name" required value="${esc(initial.name)}" placeholder="e.g. Side Panel, Shelf, Door Stile" autofocus />
        </div>

        <div class="form-grid-2">
          <div class="field">
            <label for="pt-stock">Material</label>
            <select class="select" id="pt-stock">
              ${proj.stocks.map((s) => `<option value="${esc(s.id)}" ${s.id === initial.stockId ? 'selected' : ''}>${esc(s.name)} (${s.type === 'sheet' ? '2D' : '1D'})</option>`).join('')}
            </select>
          </div>
          <div class="field">
            <label for="pt-qty">Quantity</label>
            <input class="input" id="pt-qty" type="number" min="1" max="500" required value="${initial.qty}" />
          </div>
        </div>

        <div class="form-grid-2">
          <div class="field">
            <label for="pt-len" id="pt-len-label">Length (Along Grain)</label>
            <input class="input" id="pt-len" required value="${isEdit ? esc(fmtDim(initial.length, proj)) : ''}" placeholder="${unitPlaceholder(unit)}" />
            <span class="field-hint" id="pt-len-preview"></span>
          </div>
          <div class="field" id="pt-wid-wrap">
            <label for="pt-wid">Width (Across Grain)</label>
            <input class="input" id="pt-wid" value="${isEdit ? esc(fmtDim(initial.width, proj)) : ''}" placeholder="${unitPlaceholder(unit)}" />
            <span class="field-hint" id="pt-wid-preview"></span>
          </div>
        </div>

        <div id="pt-sheet-options" style="display:flex; flex-wrap:wrap; justify-content:space-between; align-items:center; gap:14px; padding:10px 12px; background:var(--bg); border-radius:var(--radius-sm); border:1px solid var(--border);">
          <label style="display:flex; align-items:center; gap:8px; font-weight:600; cursor:pointer;">
            <input type="checkbox" id="pt-grain" ${initial.grainLocked ? 'checked' : ''} />
            <span>Lock Grain Direction</span>
          </label>
          <div style="display:flex; align-items:center; gap:10px;">
            <span style="font-size:12px; font-weight:700; color:var(--ink-muted); text-transform:uppercase;">Edge Banding</span>
            <div class="eb-box" id="eb-picker">
              <span></span>
              <button type="button" class="eb-btn ${ebState.top ? 'active' : ''}" data-eb="top" title="Top edge (along length)">T</button>
              <span></span>
              <button type="button" class="eb-btn ${ebState.left ? 'active' : ''}" data-eb="left" title="Left edge (along width)">L</button>
              <div class="eb-center"></div>
              <button type="button" class="eb-btn ${ebState.right ? 'active' : ''}" data-eb="right" title="Right edge (along width)">R</button>
              <span></span>
              <button type="button" class="eb-btn ${ebState.bottom ? 'active' : ''}" data-eb="bottom" title="Bottom edge (along length)">B</button>
              <span></span>
            </div>
          </div>
        </div>

        <div class="field">
          <label for="pt-notes">Shop Notes (optional)</label>
          <input class="input" id="pt-notes" value="${esc(initial.notes)}" placeholder="e.g. 1/4&quot; dado on inside face, bevel 45°" />
        </div>
      </div>
      <div class="modal-foot">
        <button type="button" class="btn" id="modal-cancel">Cancel</button>
        <button type="submit" class="btn btn-primary">${isEdit ? 'Save Part' : 'Add Part'}</button>
      </div>
    </form>
  `);

  document.getElementById('modal-close').onclick = closeModal;
  document.getElementById('modal-cancel').onclick = closeModal;

  const stockSel = document.getElementById('pt-stock');
  const widWrap = document.getElementById('pt-wid-wrap');
  const sheetOpts = document.getElementById('pt-sheet-options');
  const lenLabel = document.getElementById('pt-len-label');

  const syncStockType = () => {
    const stk = proj.stocks.find((s) => s.id === stockSel.value);
    const isSheet = stk?.type === 'sheet';
    widWrap.style.display = isSheet ? '' : 'none';
    sheetOpts.style.display = isSheet ? 'flex' : 'none';
    lenLabel.textContent = isSheet ? 'Length (Along Grain)' : 'Cut Length';
  };
  stockSel.addEventListener('change', syncStockType);
  syncStockType();

  // Live fractional/metric parser preview
  const wirePreview = (inputId, previewId) => {
    const inp = document.getElementById(inputId);
    const prev = document.getElementById(previewId);
    const update = () => {
      if (!inp.value.trim()) {
        prev.textContent = '';
        inp.classList.remove('is-invalid');
        return;
      }
      const mm = parseDimension(inp.value, unit);
      if (mm === null || mm <= 0) {
        prev.textContent = 'Invalid measurement';
        inp.classList.add('is-invalid');
      } else {
        inp.classList.remove('is-invalid');
        const other = unit.startsWith('in')
          ? formatDimension(mm, 'mm')
          : formatDimension(mm, 'in-frac', 16);
        prev.textContent = `= ${fmtDim(mm, proj)} (${other})`;
      }
    };
    inp.addEventListener('input', update);
    update();
  };
  wirePreview('pt-len', 'pt-len-preview');
  wirePreview('pt-wid', 'pt-wid-preview');

  // Edge banding toggle buttons
  modalBox.querySelectorAll('[data-eb]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const side = btn.dataset.eb;
      ebState[side] = !ebState[side];
      btn.classList.toggle('active', ebState[side]);
    });
  });

  document.getElementById('part-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const stk = proj.stocks.find((s) => s.id === stockSel.value);
    const isSheet = stk?.type === 'sheet';
    const lenMm = parseDimension(document.getElementById('pt-len').value, unit);
    const widMm = isSheet
      ? parseDimension(document.getElementById('pt-wid').value, unit)
      : (stk?.width || 3.5 * MM_PER_INCH);

    if (!lenMm || lenMm <= 0 || (isSheet && (!widMm || widMm <= 0))) {
      showToast('Enter valid positive dimensions (e.g. 24 3/8 or 610mm)');
      return;
    }

    const payload = {
      id: existing ? existing.id : uid('pt'),
      name: document.getElementById('pt-name').value.trim(),
      stockId: stockSel.value,
      length: lenMm,
      width: widMm,
      qty: Math.max(1, parseInt(document.getElementById('pt-qty').value, 10) || 1),
      grainLocked: isSheet ? document.getElementById('pt-grain').checked : true,
      edgeBanding: isSheet ? { ...ebState } : { top: false, bottom: false, left: false, right: false },
      notes: document.getElementById('pt-notes').value.trim(),
      colorIndex: initial.colorIndex,
    };

    if (isEdit) {
      const idx = proj.parts.findIndex((p) => p.id === existing.id);
      if (idx >= 0) proj.parts[idx] = payload;
    } else {
      proj.parts.push(payload);
    }
    closeModal();
    persistAndRender();
    showToast(isEdit ? 'Part updated' : 'Part added to cutlist');
  });
}

// Manage Projects Modal
function openProjectsModal() {
  const proj = getActiveProject();
  openModal(`
    <div class="modal-head">
      <h2>Manage Projects</h2>
      <button class="btn btn-icon" id="modal-close">✕</button>
    </div>
    <div class="modal-body">
      <div class="field">
        <label for="proj-rename">Current Project Name</label>
        <input class="input" id="proj-rename" value="${esc(proj.name)}" />
      </div>
      <div class="field">
        <label for="proj-notes">Project Description / Notes</label>
        <input class="input" id="proj-notes" value="${esc(proj.notes)}" placeholder="Cabinet dimensions, finish, joinery notes..." />
      </div>
      <div style="display:flex; flex-wrap:wrap; gap:8px; margin-top:4px;">
        <button class="btn btn-primary" id="btn-save-proj-meta">Save Name & Notes</button>
        <button class="btn" id="btn-dup-proj">⧉ Duplicate Project</button>
        <button class="btn btn-danger" id="btn-del-proj" ${state.projects.length <= 1 ? 'disabled' : ''}>Delete Project</button>
      </div>
      <hr style="border:none; border-top:1px solid var(--border); width:100%; margin:8px 0;" />
      <div style="display:flex; flex-wrap:wrap; gap:8px;">
        <button class="btn btn-primary" id="btn-new-blank">+ New Blank Project</button>
        <button class="btn" id="btn-new-sample">+ Load Sample Bookcase</button>
      </div>
      <hr style="border:none; border-top:1px solid var(--border); width:100%; margin:8px 0;" />
      <div style="font-size:11.5px; font-weight:700; text-transform:uppercase; color:var(--ink-muted);">Import & Export</div>
      <div style="display:flex; flex-wrap:wrap; gap:8px;">
        <button class="btn" id="btn-modal-paste">📥 Import from Text</button>
        <button class="btn" id="btn-modal-import">📂 Import .json File</button>
        <button class="btn" id="btn-modal-share-link">🔗 Copy Share Link</button>
        <button class="btn" id="btn-modal-copy-project">📋 Copy Project JSON</button>
      </div>
    </div>
    <div class="modal-foot">
      <button class="btn" id="modal-cancel">Close</button>
    </div>
  `);

  document.getElementById('modal-close').onclick = closeModal;
  document.getElementById('modal-cancel').onclick = closeModal;

  document.getElementById('btn-save-proj-meta').onclick = () => {
    const newName = document.getElementById('proj-rename').value.trim();
    if (!newName) return showToast('Project name cannot be empty');
    proj.name = newName;
    proj.notes = document.getElementById('proj-notes').value.trim();
    closeModal();
    persistAndRender();
    showToast('Project updated');
  };

  document.getElementById('btn-new-blank').onclick = () => {
    const fresh = createBlankProject(`Project ${state.projects.length + 1}`);
    state.projects.unshift(fresh);
    state.activeProjectId = fresh.id;
    layoutMaterialFilter = 'all';
    selected3dIds.clear();
    fitOnNext3dMount = true;
    closeModal();
    persistAndRender();
    showToast('Created blank project');
  };

  document.getElementById('btn-new-sample').onclick = () => {
    const sample = createSampleProject();
    state.projects.unshift(sample);
    state.activeProjectId = sample.id;
    layoutMaterialFilter = 'all';
    selected3dIds.clear();
    fitOnNext3dMount = true;
    closeModal();
    persistAndRender();
    showToast('Loaded sample bookcase project');
  };

  document.getElementById('btn-dup-proj').onclick = () => {
    const copy = structuredClone(proj);
    copy.id = uid('proj');
    copy.name = `${proj.name} (Copy)`;
    copy.completedCuts = {};
    if (copy.buildPlan) {
      copy.buildPlan.packedItems = {};
      if (Array.isArray(copy.buildPlan.steps)) {
        for (const s of copy.buildPlan.steps) s.done = false;
      }
    }
    state.projects.unshift(copy);
    state.activeProjectId = copy.id;
    closeModal();
    persistAndRender();
    showToast('Project duplicated');
  };

  document.getElementById('btn-del-proj').onclick = () => {
    if (state.projects.length <= 1) return;
    if (!confirm(`Delete "${proj.name}"? This cannot be undone.`)) return;
    state.projects = state.projects.filter((p) => p.id !== proj.id);
    state.activeProjectId = state.projects[0].id;
    closeModal();
    persistAndRender();
    showToast('Project deleted');
  };

  document.getElementById('btn-modal-share-link').onclick = () => {
    closeModal();
    copyProjectShareLink(proj);
  };

  document.getElementById('btn-modal-copy-project').onclick = () => {
    closeModal();
    copyTextWithFallback(buildProjectExportPayload(proj), 'Project JSON');
  };

  document.getElementById('btn-modal-paste').onclick = () => {
    closeModal();
    openPasteImportModal();
  };

  document.getElementById('btn-modal-import').onclick = () => {
    closeModal();
    jsonFileInput.value = '';
    jsonFileInput.click();
  };
}

// ---------- Global Event Wiring ----------
document.querySelectorAll('[data-view]').forEach((btn) => {
  btn.addEventListener('click', () => {
    activeView = btn.dataset.view;
    render();
    window.scrollTo({ top: 0, behavior: 'instant' });
  });
});

[desktopProjSel, mobileProjSel].forEach((sel) => {
  sel.addEventListener('change', (e) => {
    state.activeProjectId = e.target.value;
    layoutMaterialFilter = 'all';
    selectedPartId = null;
    selected3dIds.clear();
    fitOnNext3dMount = true;
    persistAndRender();
  });
});

document.getElementById('btn-manage-projects').addEventListener('click', openProjectsModal);
document.getElementById('btn-manage-projects-mobile').addEventListener('click', openProjectsModal);

document.querySelectorAll('.unit-pill').forEach((btn) => {
  btn.addEventListener('click', () => {
    getActiveProject().settings.unit = btn.dataset.unit;
    persistAndRender();
  });
});

document.getElementById('btn-unit-cycle').addEventListener('click', () => {
  const order = ['in-frac', 'in-dec', 'mm', 'cm'];
  const proj = getActiveProject();
  const next = order[(order.indexOf(proj.settings.unit) + 1) % order.length];
  proj.settings.unit = next;
  persistAndRender();
});

const toggleTheme = () => {
  state.theme = state.theme === 'dark' ? 'light' : 'dark';
  saveState(state);
  applyTheme();
  if (viewer3d) {
    viewer3d.setData({ theme: state.theme });
  }
};
document.getElementById('btn-theme-desktop').addEventListener('click', toggleTheme);
document.getElementById('btn-theme-mobile').addEventListener('click', toggleTheme);

// JSON Import handler
jsonFileInput.addEventListener('change', async (e) => {
  const file = e.target.files?.[0];
  if (!file) return;
  try {
    const text = await file.text();
    const imported = parseImportedJson(text);
    let added = 0;
    let updated = 0;
    let lastProj = null;
    for (const imp of imported) {
      const res = upsertProjectFromImport(state, imp, { mode: 'merge' });
      lastProj = res.project;
      if (res.action === 'updated') updated++;
      else added++;
    }
    if (lastProj) state.activeProjectId = lastProj.id;
    layoutMaterialFilter = 'all';
    persistAndRender();
    showToast(`Imported: ${added} added, ${updated} updated (checkmarks preserved)`);
  } catch (err) {
    showToast(`Import failed: ${err.message}`);
  }
});

// PWA Install Prompt
window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  deferredInstallPrompt = e;
  const installBtn = document.getElementById('btn-install-pwa');
  if (installBtn) installBtn.style.display = 'inline-flex';
});

document.getElementById('btn-install-pwa')?.addEventListener('click', async () => {
  if (!deferredInstallPrompt) return;
  deferredInstallPrompt.prompt();
  const choice = await deferredInstallPrompt.userChoice;
  if (choice.outcome === 'accepted') {
    showToast('KerfCraft installed!');
    document.getElementById('btn-install-pwa').style.display = 'none';
  }
  deferredInstallPrompt = null;
});

// Service Worker Registration for Offline Workshop Support
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch((err) => {
      console.warn('SW registration failed:', err);
    });
  });
}

// Auto-import shared project link from URL hash (#import=<token>)
async function checkHashImport() {
  const hash = window.location.hash || '';
  if (!hash.startsWith('#import=')) return;
  const token = hash.slice('#import='.length);
  if (!token) return;
  try {
    const jsonText = await decodeShareToken(token);
    const imported = parseImportedJson(jsonText);
    if (imported.length > 0) {
      let added = 0;
      let updated = 0;
      let lastProj = null;
      for (const imp of imported) {
        const res = upsertProjectFromImport(state, imp, { mode: 'merge' });
        lastProj = res.project;
        if (res.action === 'updated') updated++;
        else added++;
      }
      if (lastProj) state.activeProjectId = lastProj.id;
      layoutMaterialFilter = 'all';
      selected3dIds.clear();
      fitOnNext3dMount = true;
      history.replaceState(null, '', window.location.pathname + window.location.search);
      persistAndRender();
      showToast(`Shared link: ${added} added, ${updated} updated ("${lastProj.name}")`);
    }
  } catch (err) {
    showToast(`Could not load shared link: ${err.message}`);
  }
}

async function openSyncRepoModal() {
  openModal(`
    <div class="modal-head">
      <h2>🔄 Sync Projects from Repo</h2>
      <button type="button" class="btn btn-icon" id="modal-close">✕</button>
    </div>
    <div class="modal-body" id="sync-repo-body">
      <div class="transport-empty" style="padding:12px;">Loading <code>projects/index.json</code>…</div>
    </div>
    <div class="modal-foot">
      <button type="button" class="btn" id="modal-cancel">Cancel</button>
      <button type="button" class="btn btn-primary" id="btn-do-sync" disabled>Sync Selected</button>
    </div>
  `);
  document.getElementById('modal-close').onclick = closeModal;
  document.getElementById('modal-cancel').onclick = closeModal;

  const bodyEl = document.getElementById('sync-repo-body');
  const syncBtn = document.getElementById('btn-do-sync');

  try {
    const resp = await fetch(`./projects/index.json?t=${Date.now()}`, { cache: 'no-store' });
    if (!resp.ok) throw new Error(`HTTP ${resp.status} — push projects/index.json first`);
    const manifest = await resp.json();
    const list = Array.isArray(manifest?.projects) ? manifest.projects : [];
    if (list.length === 0) {
      bodyEl.innerHTML = `<div class="transport-empty">No projects found in <code>projects/index.json</code>.</div>`;
      return;
    }

    const rows = list.map((entry, idx) => {
      const match = findMatchingProject(state.projects, { sourceId: entry.sourceId, name: entry.name });
      let statusBadge = `<span class="pill pill-sheet">New</span>`;
      let checked = true;
      if (match) {
        const repoTime = Date.parse(entry.updatedAt || '') || 0;
        const localTime = Date.parse(match.updatedAt || '') || 0;
        const repoHasNewPlan = entry.hasBuildPlan && !match.buildPlan?.steps?.length;
        if (repoTime > localTime + 1000 || repoHasNewPlan) {
          statusBadge = `<span class="pill pill-warn">Update</span>`;
          checked = true;
        } else {
          statusBadge = `<span class="pill pill-muted">In App</span>`;
          checked = false;
        }
      }
      const meta = entry.hasBuildPlan
        ? `${entry.stepCount} steps · ${entry.hardwareCount} shopping`
        : `${entry.partsCount} parts · no build plan yet`;
      return `
        <label class="stock-origin-row" style="cursor:pointer;">
          <div style="display:flex; align-items:flex-start; gap:8px; min-width:0;">
            <input type="checkbox" data-sync-idx="${idx}" ${checked ? 'checked' : ''} style="margin-top:3px; accent-color:var(--accent);" />
            <div style="min-width:0;">
              <div style="font-size:13px; font-weight:700;">${esc(entry.name)}</div>
              <div style="font-size:11.5px; color:var(--ink-muted);">${esc(meta)} · <code>${esc(entry.file)}</code></div>
            </div>
          </div>
          ${statusBadge}
        </label>`;
    }).join('');

    bodyEl.innerHTML = `
      <p style="margin:0; font-size:13px; color:var(--ink-soft);">
        Pulls verified <code>.kerfcraft.json</code> files from the repo. Updating an existing project <strong>preserves your checkmarks, packing checks, bought shopping items, and quick bullets</strong>.
      </p>
      <div style="display:flex; justify-content:space-between; align-items:center; gap:8px;">
        <button type="button" class="btn btn-sm" id="btn-sync-select-all">Select All</button>
        <button type="button" class="btn btn-sm" id="btn-sync-select-none">Select None</button>
      </div>
      <div style="display:flex; flex-direction:column; gap:6px; max-height:340px; overflow-y:auto;">${rows}</div>`;

    syncBtn.disabled = false;
    document.getElementById('btn-sync-select-all').onclick = () => {
      bodyEl.querySelectorAll('[data-sync-idx]').forEach((cb) => { cb.checked = true; });
    };
    document.getElementById('btn-sync-select-none').onclick = () => {
      bodyEl.querySelectorAll('[data-sync-idx]').forEach((cb) => { cb.checked = false; });
    };

    syncBtn.onclick = async () => {
      const selected = [...bodyEl.querySelectorAll('[data-sync-idx]:checked')].map((cb) => list[Number(cb.dataset.syncIdx)]);
      if (selected.length === 0) return showToast('Select at least one project');
      syncBtn.disabled = true;
      syncBtn.textContent = 'Syncing…';

      let added = 0;
      let updated = 0;
      let failed = 0;
      let lastProj = null;

      for (const entry of selected) {
        try {
          const r = await fetch(`${entry.path}?t=${Date.now()}`, { cache: 'no-store' });
          if (!r.ok) throw new Error(`HTTP ${r.status}`);
          const text = await r.text();
          const parsed = parseImportedJson(text);
          for (const imp of parsed) {
            const res = upsertProjectFromImport(state, imp, { mode: 'merge' });
            lastProj = res.project;
            if (res.action === 'updated') updated++;
            else added++;
          }
        } catch (err) {
          console.warn('Sync failed for', entry.file, err);
          failed++;
        }
      }

      if (lastProj) state.activeProjectId = lastProj.id;
      layoutMaterialFilter = 'all';
      closeModal();
      persistAndRender();
      showToast(`Synced: ${added} added, ${updated} updated${failed ? `, ${failed} failed` : ''}`);
    };
  } catch (err) {
    bodyEl.innerHTML = `<div class="alert alert-warn" style="margin:0;">Could not load repo manifest: ${esc(err.message)}</div>`;
  }
}

window.addEventListener('hashchange', checkHashImport);

// Request durable browser storage (prevents Android/Chrome from evicting saved projects)
requestPersistentStorage();

// Initial Render + check for shared link import
render();
checkHashImport();
