/**
 * diagrams.js — Interactive SVG cut diagram renderers for 2D sheets and 1D lumber.
 * Supports grain lines, edge banding accents, kerf spacing, offcut dimensions,
 * hover/tap part highlighting, and Shop Mode cut-completion overlays.
 */

import { formatDimension } from './units.js';
import { PART_PALETTE } from './store.js';

function esc(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/**
 * Map a part's logical edge banding (top/bottom along length, left/right along width)
 * to screen-space edges when a piece is rotated 90° clockwise on the sheet.
 */
function getPlacedEdgeBanding(eb, rotated) {
  if (!eb) return { top: false, bottom: false, left: false, right: false };
  if (!rotated) return eb;
  // Rotated 90° clockwise: top -> right, right -> bottom, bottom -> left, left -> top
  return {
    top: Boolean(eb.left),
    right: Boolean(eb.top),
    bottom: Boolean(eb.right),
    left: Boolean(eb.bottom),
  };
}

/**
 * Render an interactive SVG diagram for a single 2D Sheet.
 */
export function renderSheetSvg(sheet, options = {}) {
  const {
    unit = 'in-frac',
    fractionPrecision = 16,
    completedCuts = {},
    selectedPartId = null,
    interactive = true,
    compact = false,
  } = options;

  const fmt = (mm) => formatDimension(mm, unit, fractionPrecision);

  const marginLeft = compact ? 38 : 54;
  const marginTop = compact ? 30 : 40;
  const marginRight = 18;
  const marginBottom = 20;

  // Target drawing box scaled proportionally to real mm dimensions
  const maxDrawW = compact ? 520 : 760;
  const scale = maxDrawW / Math.max(sheet.sheetLength, 1);
  const drawW = sheet.sheetLength * scale;
  const drawH = sheet.sheetWidth * scale;

  const svgW = Math.round(drawW + marginLeft + marginRight);
  const svgH = Math.round(drawH + marginTop + marginBottom);

  const patternId = `grain_${sheet.stockId}_${sheet.sheetIndex}`;

  let svg = `<svg class="cut-svg sheet-svg" viewBox="0 0 ${svgW} ${svgH}" width="100%" role="img" aria-label="${esc(sheet.stockName)} Sheet ${sheet.sheetIndex}">`;

  // Subtle wood grain pattern along sheet length (X axis)
  svg += `
    <defs>
      <pattern id="${patternId}" width="64" height="14" patternUnits="userSpaceOnUse">
        <path d="M0 4 Q16 2 32 4 T64 4" fill="none" stroke="currentColor" stroke-opacity="0.06" stroke-width="1"/>
        <path d="M0 11 Q20 13 40 11 T64 11" fill="none" stroke="currentColor" stroke-opacity="0.045" stroke-width="0.9"/>
      </pattern>
      <pattern id="hatch_waste" width="8" height="8" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
        <line x1="0" y1="0" x2="0" y2="8" stroke="currentColor" stroke-opacity="0.11" stroke-width="1.2"/>
      </pattern>
    </defs>`;

  // Overall sheet dimension rulers (Top = Length, Left = Width)
  svg += `
    <g class="dim-rulers">
      <line x1="${marginLeft}" y1="${marginTop - 12}" x2="${marginLeft + drawW}" y2="${marginTop - 12}" stroke="var(--ink-muted)" stroke-width="1"/>
      <line x1="${marginLeft}" y1="${marginTop - 16}" x2="${marginLeft}" y2="${marginTop - 8}" stroke="var(--ink-muted)" stroke-width="1"/>
      <line x1="${marginLeft + drawW}" y1="${marginTop - 16}" x2="${marginLeft + drawW}" y2="${marginTop - 8}" stroke="var(--ink-muted)" stroke-width="1"/>
      <text x="${marginLeft + drawW / 2}" y="${marginTop - 17}" text-anchor="middle" class="svg-dim-label">${esc(fmt(sheet.sheetLength))} → grain</text>

      <line x1="${marginLeft - 12}" y1="${marginTop}" x2="${marginLeft - 12}" y2="${marginTop + drawH}" stroke="var(--ink-muted)" stroke-width="1"/>
      <line x1="${marginLeft - 16}" y1="${marginTop}" x2="${marginLeft - 8}" y2="${marginTop}" stroke="var(--ink-muted)" stroke-width="1"/>
      <line x1="${marginLeft - 16}" y1="${marginTop + drawH}" x2="${marginLeft - 8}" y2="${marginTop + drawH}" stroke="var(--ink-muted)" stroke-width="1"/>
      <text x="${marginLeft - 18}" y="${marginTop + drawH / 2}" text-anchor="middle" class="svg-dim-label" transform="rotate(-90 ${marginLeft - 18} ${marginTop + drawH / 2})">${esc(fmt(sheet.sheetWidth))}</text>
    </g>`;

  // Raw sheet background (waste/kerf shows through here)
  svg += `
    <g transform="translate(${marginLeft}, ${marginTop})">
      <rect x="0" y="0" width="${drawW}" height="${drawH}" rx="2" fill="var(--sheet-bg)" stroke="var(--sheet-border)" stroke-width="1.5"/>
      <rect x="0" y="0" width="${drawW}" height="${drawH}" fill="url(#hatch_waste)"/>
      <rect x="0" y="0" width="${drawW}" height="${drawH}" fill="url(#${patternId})"/>`;

  // Trim margin boundary if trim > 0
  if (sheet.trim > 0) {
    const t = sheet.trim * scale;
    svg += `<rect x="${t}" y="${t}" width="${drawW - t * 2}" height="${drawH - t * 2}" fill="none" stroke="var(--ink-muted)" stroke-dasharray="4 3" stroke-width="0.9" opacity="0.65"/>`;
  }

  // Reusable offcuts
  for (const off of sheet.offcuts || []) {
    const ox = off.x * scale;
    const oy = off.y * scale;
    const ow = off.w * scale;
    const oh = off.h * scale;
    svg += `<rect x="${ox}" y="${oy}" width="${ow}" height="${oh}" fill="var(--offcut-bg)" stroke="var(--ink-muted)" stroke-dasharray="3 3" stroke-width="0.8"/>`;
    const offDimText = `${fmt(off.w)} × ${fmt(off.h)}`;
    const estW = offDimText.length * 6.0 + 10;
    const cx = ox + ow / 2;
    const cy = oy + oh / 2;
    if (ow >= estW && oh >= 28) {
      svg += `<text x="${cx}" y="${cy - 4}" text-anchor="middle" class="svg-offcut-title">Offcut</text>`;
      svg += `<text x="${cx}" y="${cy + 9}" text-anchor="middle" class="svg-offcut-dim">${esc(offDimText)}</text>`;
    } else if (oh >= estW && ow >= 24) {
      // Narrow vertical offcut: rotate label 90° so it never clips horizontally
      svg += `<g transform="rotate(-90 ${cx} ${cy})">`;
      svg += `<text x="${cx}" y="${cy - 3}" text-anchor="middle" class="svg-offcut-title">Offcut</text>`;
      svg += `<text x="${cx}" y="${cy + 9}" text-anchor="middle" class="svg-offcut-dim">${esc(offDimText)}</text>`;
      svg += `</g>`;
    }
  }

  // Placed parts
  for (const p of sheet.placements) {
    const px = p.x * scale;
    const py = p.y * scale;
    const pw = p.placedW * scale;
    const ph = p.placedH * scale;
    const pal = PART_PALETTE[p.colorIndex % PART_PALETTE.length];
    const isDone = Boolean(completedCuts[p.instanceId]);
    const isSelected = selectedPartId && selectedPartId === p.partId;
    const eb = getPlacedEdgeBanding(p.edgeBanding, p.rotated);

    const fill = isDone ? 'var(--done-fill)' : pal.bg;
    const stroke = isSelected ? 'var(--accent)' : isDone ? 'var(--done-border)' : pal.border;
    const strokeW = isSelected ? 2.6 : 1.3;
    const textFill = isDone ? 'var(--done-text)' : pal.text;

    const dataAttrs = interactive
      ? `data-instance-id="${esc(p.instanceId)}" data-part-id="${esc(p.partId)}" tabindex="0" role="button"`
      : '';

    svg += `<g class="svg-part ${isDone ? 'is-done' : ''} ${isSelected ? 'is-selected' : ''}" ${dataAttrs}>`;
    svg += `<rect x="${px}" y="${py}" width="${pw}" height="${ph}" rx="1.5" fill="${fill}" stroke="${stroke}" stroke-width="${strokeW}"/>`;

    // Edge banding visual bars (bright accent strip inset slightly on banded edges)
    const ebInset = 2.5;
    const ebColor = '#D9480F';
    if (eb.top) {
      svg += `<line x1="${px + 2}" y1="${py + ebInset}" x2="${px + pw - 2}" y2="${py + ebInset}" stroke="${ebColor}" stroke-width="3" stroke-linecap="round"/>`;
    }
    if (eb.bottom) {
      svg += `<line x1="${px + 2}" y1="${py + ph - ebInset}" x2="${px + pw - 2}" y2="${py + ph - ebInset}" stroke="${ebColor}" stroke-width="3" stroke-linecap="round"/>`;
    }
    if (eb.left) {
      svg += `<line x1="${px + ebInset}" y1="${py + 2}" x2="${px + ebInset}" y2="${py + ph - 2}" stroke="${ebColor}" stroke-width="3" stroke-linecap="round"/>`;
    }
    if (eb.right) {
      svg += `<line x1="${px + pw - ebInset}" y1="${py + 2}" x2="${px + pw - ebInset}" y2="${py + ph - 2}" stroke="${ebColor}" stroke-width="3" stroke-linecap="round"/>`;
    }

    // Labels fitted cleanly inside the piece (with automatic vertical rotation for tall narrow pieces)
    const cx = px + pw / 2;
    const cy = py + ph / 2;
    const labelText = p.copyTotal > 1 ? `${p.name} (${p.copyIndex}/${p.copyTotal})` : p.name;
    const dimText = `${fmt(p.placedW)} × ${fmt(p.placedH)}${p.rotated ? ' ↻' : ''}`;
    const verticalText = ph > pw * 1.45 && ph >= 52 && pw >= 16;
    const availW = verticalText ? ph : pw;
    const availH = verticalText ? pw : ph;

    if (availW >= 36 && availH >= 15) {
      const fontSize = Math.max(8.5, Math.min(12, availW / 11, availH / 2.6));
      const dimFontSize = Math.max(7.5, fontSize - 1.5);
      const maxChars = Math.max(4, Math.floor((availW - 10) / (fontSize * 0.6)));
      const prefix = isDone ? '✓ ' : '';
      const trimmedLabel =
        (prefix + labelText).length > maxChars
          ? `${(prefix + labelText).slice(0, Math.max(3, maxChars - 1))}…`
          : prefix + labelText;
      const dimFits = dimText.length * (dimFontSize * 0.58) <= availW - 8;

      if (verticalText) svg += `<g transform="rotate(-90 ${cx} ${cy})">`;
      if (availH >= 32 && dimFits) {
        svg += `<text x="${cx}" y="${cy - 2.5}" text-anchor="middle" fill="${textFill}" font-size="${fontSize}" font-weight="600" class="svg-part-name">${esc(trimmedLabel)}</text>`;
        svg += `<text x="${cx}" y="${cy + dimFontSize + 2}" text-anchor="middle" fill="${textFill}" fill-opacity="0.86" font-size="${dimFontSize}" class="svg-part-dim">${esc(dimText)}</text>`;
      } else {
        svg += `<text x="${cx}" y="${cy + fontSize * 0.34}" text-anchor="middle" fill="${textFill}" font-size="${fontSize}" font-weight="600" class="svg-part-name">${esc(trimmedLabel)}</text>`;
      }
      if (verticalText) svg += `</g>`;
    } else if (pw > 16 && ph > 12) {
      svg += `<text x="${cx}" y="${cy + 3}" text-anchor="middle" fill="${textFill}" font-size="8" font-weight="700">${isDone ? '✓' : esc(p.name.slice(0, 3))}</text>`;
    }

    svg += `<title>${esc(labelText)} — ${esc(fmt(p.length))} × ${esc(fmt(p.width))}${p.rotated ? ' (Rotated 90°)' : ''}${p.grainLocked ? ' [Grain Locked]' : ''}</title>`;
    svg += `</g>`;
  }

  svg += `</g></svg>`;
  return svg;
}

/**
 * Render an interactive SVG diagram for a single 1D Dimensional Lumber Board.
 */
export function renderBoardSvg(board, options = {}) {
  const {
    unit = 'in-frac',
    fractionPrecision = 16,
    completedCuts = {},
    selectedPartId = null,
    interactive = true,
  } = options;

  const fmt = (mm) => formatDimension(mm, unit, fractionPrecision);

  const svgW = 760;
  const padX = 16;
  const barY = 26;
  const barH = 44;
  const svgH = 88;
  const drawW = svgW - padX * 2;
  const scale = drawW / Math.max(board.stockLength, 1);

  let svg = `<svg class="cut-svg board-svg" viewBox="0 0 ${svgW} ${svgH}" width="100%" role="img" aria-label="${esc(board.stockName)} Board ${board.boardIndex}">`;

  // Top overall board dimension
  svg += `
    <line x1="${padX}" y1="14" x2="${padX + drawW}" y2="14" stroke="var(--ink-muted)" stroke-width="1"/>
    <line x1="${padX}" y1="10" x2="${padX}" y2="18" stroke="var(--ink-muted)" stroke-width="1"/>
    <line x1="${padX + drawW}" y1="10" x2="${padX + drawW}" y2="18" stroke="var(--ink-muted)" stroke-width="1"/>
    <text x="${padX + drawW / 2}" y="11" text-anchor="middle" class="svg-dim-label">${esc(fmt(board.stockLength))} stock board</text>`;

  // Base board track
  svg += `<rect x="${padX}" y="${barY}" width="${drawW}" height="${barH}" rx="3" fill="var(--sheet-bg)" stroke="var(--sheet-border)" stroke-width="1.4"/>`;

  // Cuts along the board
  for (const cut of board.cuts) {
    const cx = padX + cut.start * scale;
    const cw = Math.max(2, cut.length * scale);
    const pal = PART_PALETTE[cut.colorIndex % PART_PALETTE.length];
    const isDone = Boolean(completedCuts[cut.instanceId]);
    const isSelected = selectedPartId && selectedPartId === cut.partId;

    const fill = isDone ? 'var(--done-fill)' : pal.bg;
    const stroke = isSelected ? 'var(--accent)' : isDone ? 'var(--done-border)' : pal.border;
    const textFill = isDone ? 'var(--done-text)' : pal.text;

    const dataAttrs = interactive
      ? `data-instance-id="${esc(cut.instanceId)}" data-part-id="${esc(cut.partId)}" tabindex="0" role="button"`
      : '';

    const label = cut.copyTotal > 1 ? `${cut.name} (${cut.copyIndex}/${cut.copyTotal})` : cut.name;
    const dim = fmt(cut.length);

    svg += `<g class="svg-part ${isDone ? 'is-done' : ''} ${isSelected ? 'is-selected' : ''}" ${dataAttrs}>`;
    svg += `<rect x="${cx}" y="${barY}" width="${cw}" height="${barH}" rx="2" fill="${fill}" stroke="${stroke}" stroke-width="${isSelected ? 2.4 : 1.2}"/>`;

    if (cw > 52) {
      const maxChars = Math.max(4, Math.floor((cw - 10) / 6.8));
      const trimmed = label.length > maxChars ? `${label.slice(0, maxChars - 1)}…` : label;
      svg += `<text x="${cx + cw / 2}" y="${barY + 19}" text-anchor="middle" fill="${textFill}" font-size="11" font-weight="600">${isDone ? '✓ ' : ''}${esc(trimmed)}</text>`;
      svg += `<text x="${cx + cw / 2}" y="${barY + 34}" text-anchor="middle" fill="${textFill}" fill-opacity="0.85" font-size="10">${esc(dim)}</text>`;
    } else if (cw > 26) {
      svg += `<text x="${cx + cw / 2}" y="${barY + 26}" text-anchor="middle" fill="${textFill}" font-size="9.5" font-weight="600">${isDone ? '✓' : esc(dim)}</text>`;
    }

    svg += `<title>${esc(label)} — ${esc(dim)}</title>`;
    svg += `</g>`;
  }

  // Remaining offcut region
  if (board.offcut > 1) {
    const ox = padX + (board.stockLength - board.endTrim - board.offcut) * scale;
    const ow = Math.max(0, board.offcut * scale);
    if (ow > 36) {
      svg += `<text x="${ox + ow / 2}" y="${barY + 20}" text-anchor="middle" class="svg-offcut-title">Offcut</text>`;
      svg += `<text x="${ox + ow / 2}" y="${barY + 34}" text-anchor="middle" class="svg-offcut-dim">${esc(fmt(board.offcut))}</text>`;
    }
  }

  // Bottom ruler ticks at cut boundaries
  svg += `<text x="${padX}" y="${svgH - 4}" class="svg-offcut-dim">0</text>`;
  svg += `<text x="${padX + drawW}" y="${svgH - 4}" text-anchor="end" class="svg-offcut-dim">${esc(fmt(board.stockLength))}</text>`;

  svg += `</svg>`;
  return svg;
}
