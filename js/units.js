/**
 * units.js — Woodworking measurement parsing, formatting, and unit conversions.
 * Canonical internal storage unit: millimeters (mm).
 */

export const MM_PER_INCH = 25.4;
export const MM_PER_FOOT = 304.8;
export const MM_PER_CM = 10;
export const MM_PER_M = 1000;

/**
 * Parse a human-entered woodworking dimension into millimeters.
 * Supports:
 *  - Fractional inches: "12 3/8", "12-3/8\"", "3/4\"", "12 3/8 in"
 *  - Feet & inches: "2' 6 1/2\"", "8'", "4' 0\""
 *  - Decimal inches: "12.375", "12.5\""
 *  - Metric: "610mm", "61cm", "1.2m", "610" (when defaultSystem is 'mm' or 'cm')
 *
 * @param {string|number} input
 * @param {'in-frac'|'in-dec'|'mm'|'cm'} defaultUnit
 * @returns {number|null} value in mm, or null if invalid
 */
export function parseDimension(input, defaultUnit = 'in-frac') {
  if (typeof input === 'number') {
    if (!Number.isFinite(input) || input < 0) return null;
    return valueInUnitToMm(input, defaultUnit);
  }
  if (typeof input !== 'string') return null;

  const raw = input.trim().toLowerCase();
  if (!raw) return null;

  // Check metric explicit units first
  const mmMatch = raw.match(/^([0-9]*\.?[0-9]+)\s*mm$/);
  if (mmMatch) return parseFloat(mmMatch[1]);

  const cmMatch = raw.match(/^([0-9]*\.?[0-9]+)\s*cm$/);
  if (cmMatch) return parseFloat(cmMatch[1]) * MM_PER_CM;

  const mMatch = raw.match(/^([0-9]*\.?[0-9]+)\s*m$/);
  if (mMatch) return parseFloat(mMatch[1]) * MM_PER_M;

  // Feet and optional inches: e.g., 8', 2' 6", 2' 6 1/2", 2'6-1/2", 4ft 2in
  const ftInMatch = raw.match(
    /^([0-9]*\.?[0-9]+)\s*(?:'|ft|feet)\s*(?:([0-9]*\.?[0-9]+)?\s*(?:[-\s]+([0-9]+)\s*\/\s*([0-9]+))?\s*(?:"|in|inch|inches)?)?$/
  );
  if (ftInMatch) {
    const feet = parseFloat(ftInMatch[1]);
    let inches = ftInMatch[2] ? parseFloat(ftInMatch[2]) : 0;
    if (ftInMatch[3] && ftInMatch[4]) {
      const den = parseFloat(ftInMatch[4]);
      if (den === 0) return null;
      inches += parseFloat(ftInMatch[3]) / den;
    }
    return feet * MM_PER_FOOT + inches * MM_PER_INCH;
  }

  // Feet + pure fraction inches: e.g., 2' 3/4"
  const ftFracMatch = raw.match(
    /^([0-9]*\.?[0-9]+)\s*(?:'|ft|feet)\s+([0-9]+)\s*\/\s*([0-9]+)\s*(?:"|in|inch|inches)?$/
  );
  if (ftFracMatch) {
    const feet = parseFloat(ftFracMatch[1]);
    const den = parseFloat(ftFracMatch[3]);
    if (den === 0) return null;
    const inches = parseFloat(ftFracMatch[2]) / den;
    return feet * MM_PER_FOOT + inches * MM_PER_INCH;
  }

  // Whole + fraction inches: "12 3/8", "12-3/8\"", "12 3/8 in"
  const mixedFracMatch = raw.match(
    /^([0-9]+)\s*[-\s]+\s*([0-9]+)\s*\/\s*([0-9]+)\s*(?:"|in|inch|inches)?$/
  );
  if (mixedFracMatch) {
    const whole = parseInt(mixedFracMatch[1], 10);
    const num = parseInt(mixedFracMatch[2], 10);
    const den = parseInt(mixedFracMatch[3], 10);
    if (den === 0) return null;
    return (whole + num / den) * MM_PER_INCH;
  }

  // Pure fraction inches: "3/4", "1/8\""
  const pureFracMatch = raw.match(/^([0-9]+)\s*\/\s*([0-9]+)\s*(?:"|in|inch|inches)?$/);
  if (pureFracMatch) {
    const num = parseInt(pureFracMatch[1], 10);
    const den = parseInt(pureFracMatch[2], 10);
    if (den === 0) return null;
    return (num / den) * MM_PER_INCH;
  }

  // Explicit decimal inches: "12.5\"", "12 in"
  const explicitInMatch = raw.match(/^([0-9]*\.?[0-9]+)\s*(?:"|in|inch|inches)$/);
  if (explicitInMatch) {
    return parseFloat(explicitInMatch[1]) * MM_PER_INCH;
  }

  // Bare number: interpret in defaultUnit
  const bareMatch = raw.match(/^([0-9]*\.?[0-9]+)$/);
  if (bareMatch) {
    return valueInUnitToMm(parseFloat(bareMatch[1]), defaultUnit);
  }

  return null;
}

export function valueInUnitToMm(val, unit) {
  switch (unit) {
    case 'mm':
      return val;
    case 'cm':
      return val * MM_PER_CM;
    case 'in-dec':
    case 'in-frac':
    default:
      return val * MM_PER_INCH;
  }
}

function gcd(a, b) {
  let x = Math.abs(a);
  let y = Math.abs(b);
  while (y !== 0) {
    const t = y;
    y = x % y;
    x = t;
  }
  return x || 1;
}

/**
 * Format millimeters for display in the active unit system.
 * @param {number} mm
 * @param {'in-frac'|'in-dec'|'mm'|'cm'} unit
 * @param {number} fractionPrecision e.g. 16 or 32
 * @param {boolean} compact omit unit suffix if needed
 */
export function formatDimension(mm, unit = 'in-frac', fractionPrecision = 16, compact = false) {
  if (!Number.isFinite(mm)) return '—';
  const clamped = Math.max(0, mm);

  if (unit === 'mm') {
    const rounded = Math.round(clamped * 10) / 10;
    const str = Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1);
    return compact ? str : `${str} mm`;
  }

  if (unit === 'cm') {
    const cm = Math.round((clamped / MM_PER_CM) * 100) / 100;
    const str = parseFloat(cm.toFixed(2)).toString();
    return compact ? str : `${str} cm`;
  }

  const inches = clamped / MM_PER_INCH;

  if (unit === 'in-dec') {
    const dec = parseFloat(inches.toFixed(3)).toString();
    return compact ? dec : `${dec}"`;
  }

  // Fractional inches
  const denom = fractionPrecision || 16;
  const totalTicks = Math.round(inches * denom);
  const whole = Math.floor(totalTicks / denom);
  const rem = totalTicks % denom;

  if (rem === 0) {
    return compact ? `${whole}` : `${whole}"`;
  }
  const divisor = gcd(rem, denom);
  const n = rem / divisor;
  const d = denom / divisor;
  const suffix = compact ? '' : '"';
  if (whole === 0) {
    return `${n}/${d}${suffix}`;
  }
  return `${whole} ${n}/${d}${suffix}`;
}

/**
 * Format an area (in mm^2) as sq ft (for imperial) or m^2 (for metric).
 */
export function formatArea(mm2, unit = 'in-frac') {
  if (unit === 'mm' || unit === 'cm') {
    const m2 = mm2 / 1_000_000;
    return `${m2.toFixed(2)} m²`;
  }
  const sqft = mm2 / (MM_PER_FOOT * MM_PER_FOOT);
  return `${sqft.toFixed(2)} sq ft`;
}

/**
 * Format a linear length (in mm) as feet (for imperial) or meters (for metric).
 */
export function formatLinearTotal(mm, unit = 'in-frac') {
  if (unit === 'mm' || unit === 'cm') {
    const m = mm / MM_PER_M;
    return `${m.toFixed(2)} m`;
  }
  const ft = mm / MM_PER_FOOT;
  return `${ft.toFixed(1)} ft`;
}

/**
 * Compute board feet for dimensional lumber: (T_in * W_in * L_in) / 144
 */
export function computeBoardFeet(thicknessMm, widthMm, lengthMm) {
  const tIn = thicknessMm / MM_PER_INCH;
  const wIn = widthMm / MM_PER_INCH;
  const lIn = lengthMm / MM_PER_INCH;
  return (tIn * wIn * lIn) / 144;
}

export function unitPlaceholder(unit = 'in-frac') {
  switch (unit) {
    case 'mm': return 'e.g. 610';
    case 'cm': return 'e.g. 61.5';
    case 'in-dec': return 'e.g. 24.375';
    case 'in-frac':
    default:
      return 'e.g. 24 3/8';
  }
}
