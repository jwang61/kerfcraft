/**
 * viewer-3d.js — Zero-dependency interactive 3D woodworking assembly viewer.
 *
 * Architecture:
 * - Primary 3D mesh pass: Native WebGL1 with hardware per-pixel Depth Buffer (Z-buffer),
 *   gl.POLYGON_OFFSET_FILL for crisp artifact-free architectural edges, and depth-tested floor grid.
 *   Guarantees 100% exact occlusion from EVERY camera angle (even for overlapping/rabbeted joints).
 * - Automatic Canvas2D fallback if WebGL is unavailable in an environment.
 * - Overlay 2D Canvas pass: Ultra-crisp HiDPI dimension rulers, multi-select combined bounds,
 *   interior clearance gap callouts, tape-measure snap dots, 3D Extrude handles, and Move gizmos.
 * - Exact 3D Ray-AABB intersection for frontmost piece picking.
 */

import { formatDimension, MM_PER_INCH } from './units.js';
import { PART_PALETTE } from './store.js';
import {
  computeBoundingBox,
  computeClearanceBetween,
  applyFaceExtrude,
  snapAxisPosition,
  sortBoxesBackToFront,
} from './assembly-math.js';

const AXIS_COLORS = {
  x: '#dc2626', // Red = Width (X)
  y: '#16a34a', // Green = Height (Y)
  z: '#2563eb', // Blue = Depth (Z)
};

function hexToRgb01(hex) {
  const m = /^#?([a-f\d]{2})([a-f\d]{2})([a-f\d]{2})$/i.exec(hex);
  if (!m) return [0.82, 0.69, 0.53];
  return [
    parseInt(m[1], 16) / 255,
    parseInt(m[2], 16) / 255,
    parseInt(m[3], 16) / 255,
  ];
}

function hexToRgb255(hex) {
  const m = /^#?([a-f\d]{2})([a-f\d]{2})([a-f\d]{2})$/i.exec(hex);
  if (!m) return [210, 175, 135];
  return [parseInt(m[1], 16), parseInt(m[2], 16), parseInt(m[3], 16)];
}

function shadeCss(hex, factor, alpha = 1) {
  const [r, g, b] = hexToRgb255(hex);
  const cr = Math.max(0, Math.min(255, Math.round(r * factor)));
  const cg = Math.max(0, Math.min(255, Math.round(g * factor)));
  const cb = Math.max(0, Math.min(255, Math.round(b * factor)));
  return alpha < 1 ? `rgba(${cr},${cg},${cb},${alpha})` : `rgb(${cr},${cg},${cb})`;
}

// 6 faces of a unit box [0..1]^3 in CCW outward winding
const BOX_FACES = [
  { name: '+y', axis: 'y', dir:  1, n: [0,  1,  0], shade: 1.07, verts: [[0,1,0],[0,1,1],[1,1,1],[1,1,0]] },
  { name: '-y', axis: 'y', dir: -1, n: [0, -1,  0], shade: 0.62, verts: [[0,0,0],[1,0,0],[1,0,1],[0,0,1]] },
  { name: '+z', axis: 'z', dir:  1, n: [0,  0,  1], shade: 0.96, verts: [[0,0,1],[1,0,1],[1,1,1],[0,1,1]] },
  { name: '-z', axis: 'z', dir: -1, n: [0,  0, -1], shade: 0.72, verts: [[1,0,0],[0,0,0],[0,1,0],[1,1,0]] },
  { name: '+x', axis: 'x', dir:  1, n: [1,  0,  0], shade: 0.85, verts: [[1,0,1],[1,0,0],[1,1,0],[1,1,1]] },
  { name: '-x', axis: 'x', dir: -1, n: [-1, 0,  0], shade: 0.78, verts: [[0,0,0],[0,0,1],[0,1,1],[0,1,0]] },
];

// 12 edges of a unit box [0..1]^3
const BOX_EDGES = [
  [[0,0,0],[1,0,0]], [[1,0,0],[1,0,1]], [[1,0,1],[0,0,1]], [[0,0,1],[0,0,0]],
  [[0,1,0],[1,1,0]], [[1,1,0],[1,1,1]], [[1,1,1],[0,1,1]], [[0,1,1],[0,1,0]],
  [[0,0,0],[0,1,0]], [[1,0,0],[1,1,0]], [[1,0,1],[1,1,1]], [[0,0,1],[0,1,1]],
];

// Exact Ray vs Axis-Aligned Bounding Box (slab method)
function rayIntersectAABB(orig, dir, box) {
  let tmin = -Infinity;
  let tmax = Infinity;

  const axes = [
    [orig.x, dir.x, box.x, box.x + box.dx],
    [orig.y, dir.y, box.y, box.y + box.dy],
    [orig.z, dir.z, box.z, box.z + box.dz],
  ];

  for (const [o, d, bmin, bmax] of axes) {
    if (Math.abs(d) < 1e-8) {
      if (o < bmin || o > bmax) return null;
    } else {
      let t1 = (bmin - o) / d;
      let t2 = (bmax - o) / d;
      if (t1 > t2) { const tmp = t1; t1 = t2; t2 = tmp; }
      tmin = Math.max(tmin, t1);
      tmax = Math.min(tmax, t2);
      if (tmin > tmax) return null;
    }
  }
  return tmax >= 0 ? (tmin >= 0 ? tmin : tmax) : null;
}

// Column-major 4x4 matrix multiply (WebGL convention)
function mat4Mul(a, b) {
  const out = new Float32Array(16);
  for (let col = 0; col < 4; col++) {
    for (let row = 0; row < 4; row++) {
      out[col * 4 + row] =
        a[0 * 4 + row] * b[col * 4 + 0] +
        a[1 * 4 + row] * b[col * 4 + 1] +
        a[2 * 4 + row] * b[col * 4 + 2] +
        a[3 * 4 + row] * b[col * 4 + 3];
    }
  }
  return out;
}

function mat4Perspective(fovDeg, aspect, near, far) {
  const f = 1 / Math.tan(((fovDeg * Math.PI) / 180) / 2);
  const nf = 1 / (near - far);
  const m = new Float32Array(16);
  m[0] = f / aspect;
  m[5] = f;
  m[10] = (far + near) * nf;
  m[11] = -1;
  m[14] = 2 * far * near * nf;
  return m;
}

function mat4LookAt(cam) {
  // WebGL camera looks along -Z, so basis zAxis = -forward
  const rx = cam.right.x, ry = cam.right.y, rz = cam.right.z;
  const ux = cam.up.x, uy = cam.up.y, uz = cam.up.z;
  const zx = -cam.forward.x, zy = -cam.forward.y, zz = -cam.forward.z;
  const ex = cam.camPos.x, ey = cam.camPos.y, ez = cam.camPos.z;

  const m = new Float32Array(16);
  m[0] = rx;  m[4] = ry;  m[8]  = rz;  m[12] = -(rx * ex + ry * ey + rz * ez);
  m[1] = ux;  m[5] = uy;  m[9]  = uz;  m[13] = -(ux * ex + uy * ey + uz * ez);
  m[2] = zx;  m[6] = zy;  m[10] = zz;  m[14] = -(zx * ex + zy * ey + zz * ez);
  m[3] = 0;   m[7] = 0;   m[11] = 0;   m[15] = 1;
  return m;
}

export class AssemblyViewer3D {
  /**
   * @param {HTMLCanvasElement} overlayCanvas — Interactive top canvas (handles pointer events & 2D rulers/gizmos)
   * @param {object} callbacks
   * @param {HTMLCanvasElement|null} glCanvas — Optional underlying WebGL canvas for hardware Z-buffer rendering
   */
  constructor(overlayCanvas, callbacks = {}, glCanvas = null) {
    this.canvas = overlayCanvas;
    this.ctx = overlayCanvas.getContext('2d');
    this.glCanvas = glCanvas;
    this.gl = null;
    this._glProg = null;
    this.cb = callbacks;

    this._initWebGL();

    this.boxes = [];
    this.selectedIds = new Set();
    this.rulers = [];

    this.unit = 'in-frac';
    this.fractionPrecision = 16;
    this.theme = 'light';

    // Modes & Display options
    this.toolMode = 'extrude'; // 'extrude' | 'move' | 'ruler'
    this.multiSelectMode = false;
    this.showOverallRulers = true;
    this.xray = false;
    this.explode = 0; // 0..1

    // Camera state (mm space)
    this.yaw = 0.62;
    this.pitch = 0.36;
    this.distance = 2400;
    this.target = { x: 450, y: 760, z: 150 };
    this.fov = 42;

    // Interactive state
    this.activeDrag = null;
    this.hoverHandle = null;
    this.hoverSnapPoint = null;
    this.pendingRulerStart = null;
    this.liveHudText = null;
    this.liveHudPos = null;

    this._hitHandles = [];
    this._snapPoints = [];
    this._activePointers = new Map();
    this._pinchStartDist = null;
    this._pinchStartCamDist = null;
    this._pinchLastMid = null;
    this._downPos = null;
    this._movedSinceDown = false;

    this._bindEvents();
    this.resize();
  }

  _initWebGL() {
    if (!this.glCanvas) return;
    const gl =
      this.glCanvas.getContext('webgl', { antialias: true, alpha: true, preserveDrawingBuffer: true }) ||
      this.glCanvas.getContext('experimental-webgl', { antialias: true, alpha: true, preserveDrawingBuffer: true });
    if (!gl) return;

    const vsSrc = `
      attribute vec3 aPos;
      attribute vec4 aColor;
      uniform mat4 uMVP;
      varying vec4 vColor;
      void main() {
        gl_Position = uMVP * vec4(aPos, 1.0);
        vColor = aColor;
      }
    `;
    const fsSrc = `
      precision mediump float;
      varying vec4 vColor;
      void main() {
        gl_FragColor = vColor;
      }
    `;

    const compile = (type, src) => {
      const sh = gl.createShader(type);
      gl.shaderSource(sh, src);
      gl.compileShader(sh);
      if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
        console.warn('WebGL shader error:', gl.getShaderInfoLog(sh));
        gl.deleteShader(sh);
        return null;
      }
      return sh;
    };

    const vs = compile(gl.VERTEX_SHADER, vsSrc);
    const fs = compile(gl.FRAGMENT_SHADER, fsSrc);
    if (!vs || !fs) return;

    const prog = gl.createProgram();
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
      console.warn('WebGL link error:', gl.getProgramInfoLog(prog));
      return;
    }

    this.gl = gl;
    this._glProg = prog;
    this._aPos = gl.getAttribLocation(prog, 'aPos');
    this._aColor = gl.getAttribLocation(prog, 'aColor');
    this._uMVP = gl.getUniformLocation(prog, 'uMVP');
    this._vbo = gl.createBuffer();
  }

  setData({ boxes, selectedIds, rulers, unit, fractionPrecision, theme }) {
    this.boxes = boxes || [];
    if (selectedIds) this.selectedIds = new Set(selectedIds);
    if (rulers) this.rulers = rulers;
    if (unit) this.unit = unit;
    if (fractionPrecision) this.fractionPrecision = fractionPrecision;
    if (theme) this.theme = theme;
    this.render();
  }

  setOptions(opts = {}) {
    if (opts.toolMode !== undefined) {
      this.toolMode = opts.toolMode;
      if (this.toolMode !== 'ruler') {
        this.pendingRulerStart = null;
        this.hoverSnapPoint = null;
      }
    }
    if (opts.multiSelectMode !== undefined) this.multiSelectMode = opts.multiSelectMode;
    if (opts.showOverallRulers !== undefined) this.showOverallRulers = opts.showOverallRulers;
    if (opts.xray !== undefined) this.xray = opts.xray;
    if (opts.explode !== undefined) this.explode = opts.explode;
    this.render();
  }

  setCameraPreset(preset) {
    if (preset === 'iso') {
      this.yaw = 0.62;
      this.pitch = 0.36;
    } else if (preset === 'front') {
      this.yaw = 0;
      this.pitch = 0.04;
    } else if (preset === 'side') {
      this.yaw = Math.PI / 2;
      this.pitch = 0.04;
    } else if (preset === 'top') {
      this.yaw = 0.001;
      this.pitch = 1.48;
    }
    this.fitToScene();
  }

  fitToScene() {
    if (this.boxes.length === 0) {
      this.target = { x: 400, y: 400, z: 200 };
      this.distance = 2200;
      this.render();
      return;
    }
    const bb = computeBoundingBox(this.boxes);
    this.target = {
      x: (bb.minX + bb.maxX) / 2,
      y: (bb.minY + bb.maxY) / 2,
      z: (bb.minZ + bb.maxZ) / 2,
    };
    const radius = Math.max(300, Math.hypot(bb.dx, bb.dy, bb.dz) * 0.58);
    const fovRad = (this.fov * Math.PI) / 180;
    this.distance = Math.max(500, (radius / Math.sin(fovRad / 2)) * 1.25);
    this.render();
  }

  zoomBy(factor) {
    this.distance = Math.max(250, Math.min(14000, this.distance * factor));
    this.render();
  }

  resize() {
    const rect = this.canvas.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.max(200, Math.floor(rect.width));
    const h = Math.max(220, Math.floor(rect.height));
    if (this.canvas.width !== w * dpr || this.canvas.height !== h * dpr) {
      this.canvas.width = w * dpr;
      this.canvas.height = h * dpr;
    }
    if (this.glCanvas && (this.glCanvas.width !== w * dpr || this.glCanvas.height !== h * dpr)) {
      this.glCanvas.width = w * dpr;
      this.glCanvas.height = h * dpr;
    }
    this._width = w;
    this._height = h;
    this._dpr = dpr;
    this.render();
  }

  destroy() {
    if (this._ro) this._ro.disconnect();
  }

  // ---------- Camera Math ----------
  _getCameraBasis() {
    const cp = Math.cos(this.pitch);
    const sp = Math.sin(this.pitch);
    const cy = Math.cos(this.yaw);
    const sy = Math.sin(this.yaw);

    const camPos = {
      x: this.target.x + this.distance * cp * sy,
      y: this.target.y + this.distance * sp,
      z: this.target.z + this.distance * cp * cy,
    };

    let fx = this.target.x - camPos.x;
    let fy = this.target.y - camPos.y;
    let fz = this.target.z - camPos.z;
    const fl = Math.hypot(fx, fy, fz) || 1;
    fx /= fl; fy /= fl; fz /= fl;

    let rx = -fz;
    let ry = 0;
    let rz = fx;
    const rl = Math.hypot(rx, ry, rz) || 1;
    rx /= rl; ry /= rl; rz /= rl;

    const ux = ry * fz - rz * fy;
    const uy = rz * fx - rx * fz;
    const uz = rx * fy - ry * fx;

    const focal = (this._height / 2) / Math.tan(((this.fov * Math.PI) / 180) / 2);

    return {
      camPos,
      forward: { x: fx, y: fy, z: fz },
      right: { x: rx, y: ry, z: rz },
      up: { x: ux, y: uy, z: uz },
      focal,
    };
  }

  _project(pt, cam) {
    const dx = pt.x - cam.camPos.x;
    const dy = pt.y - cam.camPos.y;
    const dz = pt.z - cam.camPos.z;

    const zCam = dx * cam.forward.x + dy * cam.forward.y + dz * cam.forward.z;
    if (zCam <= 10) return null;

    const xCam = dx * cam.right.x + dy * cam.right.y + dz * cam.right.z;
    const yCam = dx * cam.up.x + dy * cam.up.y + dz * cam.up.z;

    return {
      x: this._width / 2 + (xCam * cam.focal) / zCam,
      y: this._height / 2 - (yCam * cam.focal) / zCam,
      depth: zCam,
    };
  }

  _screenToRay(sx, sy, cam) {
    const ndcX = (sx - this._width / 2) / cam.focal;
    const ndcY = (this._height / 2 - sy) / cam.focal;
    let dx = cam.forward.x + cam.right.x * ndcX + cam.up.x * ndcY;
    let dy = cam.forward.y + cam.right.y * ndcX + cam.up.y * ndcY;
    let dz = cam.forward.z + cam.right.z * ndcX + cam.up.z * ndcY;
    const len = Math.hypot(dx, dy, dz) || 1;
    return {
      origin: cam.camPos,
      dir: { x: dx / len, y: dy / len, z: dz / len },
    };
  }

  _getDisplayBoxes() {
    if (this.explode <= 0.001 || this.boxes.length <= 1) {
      return this.boxes;
    }
    const bb = computeBoundingBox(this.boxes);
    const cx = (bb.minX + bb.maxX) / 2;
    const cy = (bb.minY + bb.maxY) / 2;
    const cz = (bb.minZ + bb.maxZ) / 2;
    const scale = this.explode * 0.42;

    return this.boxes.map((b) => {
      const bcx = b.x + b.dx / 2;
      const bcy = b.y + b.dy / 2;
      const bcz = b.z + b.dz / 2;
      return {
        ...b,
        x: b.x + (bcx - cx) * scale,
        y: b.y + (bcy - cy) * scale,
        z: b.z + (bcz - cz) * scale,
      };
    });
  }

  // ---------- Main Render ----------
  render() {
    const ctx = this.ctx;
    if (!ctx || !this._width) return;

    const isDark = this.theme === 'dark';
    const cam = this._getCameraBasis();
    const displayBoxes = this._getDisplayBoxes();

    // 1. Render 3D scene via WebGL Z-Buffer (or fallback to Canvas2D if WebGL unavailable)
    if (this.gl) {
      this._renderWebGL(displayBoxes, cam, isDark);
      ctx.save();
      ctx.scale(this._dpr, this._dpr);
      ctx.clearRect(0, 0, this._width, this._height);
    } else {
      ctx.save();
      ctx.scale(this._dpr, this._dpr);
      const bgGrad = ctx.createLinearGradient(0, 0, 0, this._height);
      if (isDark) {
        bgGrad.addColorStop(0, '#1c1815');
        bgGrad.addColorStop(1, '#26201c');
      } else {
        bgGrad.addColorStop(0, '#f4efe7');
        bgGrad.addColorStop(1, '#e8e0d4');
      }
      ctx.fillStyle = bgGrad;
      ctx.fillRect(0, 0, this._width, this._height);
      this._drawFloorGrid2D(ctx, cam, isDark);
      const sorted = sortBoxesBackToFront(displayBoxes, cam.camPos);
      for (const box of sorted) {
        this._drawBox2D(ctx, box, cam, isDark);
      }
    }

    // 2. Render crisp 2D HUD overlays (Rulers, Clearance Gaps, Handles, Gizmos)
    this._hitHandles = [];

    if (this.showOverallRulers && displayBoxes.length > 0) {
      const bb = computeBoundingBox(displayBoxes);
      this._drawBoundingRulers(ctx, bb, cam, {
        color: isDark ? '#d6c8b8' : '#4a3f35',
        badgeBg: isDark ? 'rgba(34,29,26,0.92)' : 'rgba(255,255,255,0.94)',
        badgeBorder: isDark ? '#6e5e50' : '#b8a996',
        prefix: '',
        offset: 70,
      });
    }

    const selBoxes = displayBoxes.filter((b) => this.selectedIds.has(b.instanceId));
    if (selBoxes.length >= 2) {
      const sbb = computeBoundingBox(selBoxes);
      this._drawDashedBox(ctx, sbb, cam, '#059669');
      this._drawBoundingRulers(ctx, sbb, cam, {
        color: '#059669',
        badgeBg: '#065f46',
        badgeText: '#ffffff',
        badgeBorder: '#34d399',
        prefix: 'Σ ',
        offset: 36,
      });
      if (selBoxes.length === 2) {
        this._drawClearanceRuler(ctx, selBoxes[0], selBoxes[1], cam);
      }
    }

    for (const r of this.rulers) {
      this._drawTapeRuler(ctx, r.a, r.b, cam, false);
    }

    if (this.toolMode === 'ruler') {
      this._computeSnapPoints(displayBoxes, cam);
      this._drawSnapPoints(ctx);
      if (this.pendingRulerStart && this.hoverSnapPoint) {
        this._drawTapeRuler(ctx, this.pendingRulerStart, this.hoverSnapPoint.world, cam, true);
      }
    } else if (selBoxes.length === 1 && this.explode < 0.01) {
      if (this.toolMode === 'extrude') {
        this._drawExtrudeHandles(ctx, selBoxes[0], cam);
      } else if (this.toolMode === 'move') {
        this._drawMoveGizmo(ctx, selBoxes[0], cam);
      }
    }

    if (this.liveHudText && this.liveHudPos) {
      this._drawPillLabel(ctx, this.liveHudPos.x, this.liveHudPos.y - 26, this.liveHudText, '#b8561e', '#ffffff', '#fff');
    }

    ctx.restore();
  }

  // ---------- Hardware WebGL1 Depth-Buffered 3D Renderer ----------
  _renderWebGL(boxes, cam, isDark) {
    const gl = this.gl;
    gl.viewport(0, 0, this.glCanvas.width, this.glCanvas.height);

    // Clear color + depth buffer (100% per-pixel accurate depth!)
    if (isDark) gl.clearColor(0.125, 0.106, 0.094, 1.0);
    else gl.clearColor(0.935, 0.910, 0.875, 1.0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);

    gl.useProgram(this._glProg);
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);

    const aspect = this._width / Math.max(1, this._height);
    const near = Math.max(10, this.distance * 0.02);
    const far = Math.max(12000, this.distance * 10);
    const proj = mat4Perspective(this.fov, aspect, near, far);
    const view = mat4LookAt(cam);
    const mvp = mat4Mul(proj, view);
    gl.uniformMatrix4fv(this._uMVP, false, mvp);

    const drawBuffer = (floats, mode) => {
      if (floats.length === 0) return;
      const arr = new Float32Array(floats);
      gl.bindBuffer(gl.ARRAY_BUFFER, this._vbo);
      gl.bufferData(gl.ARRAY_BUFFER, arr, gl.DYNAMIC_DRAW);
      const stride = 7 * 4;
      gl.enableVertexAttribArray(this._aPos);
      gl.vertexAttribPointer(this._aPos, 3, gl.FLOAT, false, stride, 0);
      gl.enableVertexAttribArray(this._aColor);
      gl.vertexAttribPointer(this._aColor, 4, gl.FLOAT, false, stride, 3 * 4);
      gl.drawArrays(mode, 0, arr.length / 7);
    };

    // 1. Floor Workshop Grid (Y = 0) with depth test enabled
    const gridVerts = [];
    const step = this.unit.startsWith('in') ? 6 * MM_PER_INCH : 200;
    const minX = -step * 3;
    const maxX = step * 11;
    const minZ = -step * 5;
    const maxZ = step * 9;
    const pushLine = (arr, x1, y1, z1, x2, y2, z2, r, g, b, a) => {
      arr.push(x1, y1, z1, r, g, b, a, x2, y2, z2, r, g, b, a);
    };

    for (let x = minX; x <= maxX; x += step) {
      const isOrigin = Math.abs(x) < 1;
      if (isOrigin) pushLine(gridVerts, x, 0, minZ, x, 0, maxZ, 0.15, 0.39, 0.92, 0.4);
      else if (isDark) pushLine(gridVerts, x, 0, minZ, x, 0, maxZ, 1, 1, 1, 0.08);
      else pushLine(gridVerts, x, 0, minZ, x, 0, maxZ, 0.28, 0.22, 0.16, 0.12);
    }
    for (let z = minZ; z <= maxZ; z += step) {
      const isOrigin = Math.abs(z) < 1;
      if (isOrigin) pushLine(gridVerts, minX, 0, z, maxX, 0, z, 0.86, 0.15, 0.15, 0.4);
      else if (isDark) pushLine(gridVerts, minX, 0, z, maxX, 0, z, 1, 1, 1, 0.08);
      else pushLine(gridVerts, minX, 0, z, maxX, 0, z, 0.28, 0.22, 0.16, 0.12);
    }
    drawBuffer(gridVerts, gl.LINES);

    // 2. Solid Box Triangles (depth-buffered, polygon offset so edges stay razor sharp)
    const triVerts = [];
    const edgeVerts = [];
    const selEdgeVerts = [];

    // In X-Ray mode, disable depth writes for translucent faces and sort back-to-front
    const renderList = this.xray ? sortBoxesBackToFront(boxes, cam.camPos) : boxes;

    for (const box of renderList) {
      const pal = PART_PALETTE[box.colorIndex % PART_PALETTE.length];
      const isSelected = this.selectedIds.has(box.instanceId);
      const alpha = this.xray ? (isSelected ? 0.58 : 0.26) : 1.0;

      for (const face of BOX_FACES) {
        const isHoveredFace =
          isSelected &&
          this.hoverHandle &&
          this.hoverHandle.axis === face.axis &&
          this.hoverHandle.dir === face.dir;

        const baseHex = isHoveredFace ? '#f59e0b' : pal.bg;
        const [br, bg, bb] = hexToRgb01(baseHex);
        const r = Math.min(1, br * face.shade);
        const g = Math.min(1, bg * face.shade);
        const b = Math.min(1, bb * face.shade);
        const fa = isHoveredFace ? 0.94 : alpha;

        const v = face.verts.map(([ix, iy, iz]) => [
          box.x + ix * box.dx,
          box.y + iy * box.dy,
          box.z + iz * box.dz,
        ]);

        // Two triangles per quad: (0,1,2) and (0,2,3)
        const idxs = [0, 1, 2, 0, 2, 3];
        for (const k of idxs) {
          triVerts.push(v[k][0], v[k][1], v[k][2], r, g, b, fa);
        }
      }

      // Crisp architectural box edges
      const [er, eg, eb] = isSelected
        ? [0.72, 0.34, 0.12]
        : isDark ? [0.10, 0.08, 0.06] : hexToRgb01(pal.border);
      const targetEdgeArr = isSelected ? selEdgeVerts : edgeVerts;
      for (const [pA, pB] of BOX_EDGES) {
        pushLine(
          targetEdgeArr,
          box.x + pA[0] * box.dx, box.y + pA[1] * box.dy, box.z + pA[2] * box.dz,
          box.x + pB[0] * box.dx, box.y + pB[1] * box.dy, box.z + pB[2] * box.dz,
          er, eg, eb, isSelected ? 1.0 : 0.85
        );
      }
    }

    gl.enable(gl.POLYGON_OFFSET_FILL);
    gl.polygonOffset(1.0, 1.5);
    if (this.xray) gl.depthMask(false);
    drawBuffer(triVerts, gl.TRIANGLES);
    if (this.xray) gl.depthMask(true);
    gl.disable(gl.POLYGON_OFFSET_FILL);

    // 3. Draw crisp depth-tested box edges (automatically hidden behind nearer boards!)
    gl.lineWidth(1);
    drawBuffer(edgeVerts, gl.LINES);
    if (selEdgeVerts.length) {
      drawBuffer(selEdgeVerts, gl.LINES);
    }
  }

  // ---------- Canvas2D Fallback (only if WebGL is unavailable) ----------
  _drawFloorGrid2D(ctx, cam, isDark) {
    const step = this.unit.startsWith('in') ? 6 * MM_PER_INCH : 200;
    const minX = -step * 2, maxX = step * 10, minZ = -step * 4, maxZ = step * 8;
    ctx.lineWidth = 1;
    for (let x = minX; x <= maxX; x += step) {
      const p1 = this._project({ x, y: 0, z: minZ }, cam);
      const p2 = this._project({ x, y: 0, z: maxZ }, cam);
      if (!p1 || !p2) continue;
      ctx.strokeStyle = Math.abs(x) < 1
        ? 'rgba(37, 99, 235, 0.35)'
        : isDark ? 'rgba(255,255,255,0.06)' : 'rgba(60,45,30,0.08)';
      ctx.beginPath(); ctx.moveTo(p1.x, p1.y); ctx.lineTo(p2.x, p2.y); ctx.stroke();
    }
    for (let z = minZ; z <= maxZ; z += step) {
      const p1 = this._project({ x: minX, y: 0, z }, cam);
      const p2 = this._project({ x: maxX, y: 0, z }, cam);
      if (!p1 || !p2) continue;
      ctx.strokeStyle = Math.abs(z) < 1
        ? 'rgba(220, 38, 38, 0.35)'
        : isDark ? 'rgba(255,255,255,0.06)' : 'rgba(60,45,30,0.08)';
      ctx.beginPath(); ctx.moveTo(p1.x, p1.y); ctx.lineTo(p2.x, p2.y); ctx.stroke();
    }
  }

  _drawBox2D(ctx, box, cam, isDark) {
    const pal = PART_PALETTE[box.colorIndex % PART_PALETTE.length];
    const isSelected = this.selectedIds.has(box.instanceId);
    const alpha = this.xray ? (isSelected ? 0.62 : 0.28) : 0.96;

    for (const face of BOX_FACES) {
      const fc = {
        x: box.x + (face.axis === 'x' ? (face.dir > 0 ? box.dx : 0) : box.dx / 2),
        y: box.y + (face.axis === 'y' ? (face.dir > 0 ? box.dy : 0) : box.dy / 2),
        z: box.z + (face.axis === 'z' ? (face.dir > 0 ? box.dz : 0) : box.dz / 2),
      };
      const dot = (cam.camPos.x - fc.x) * face.n[0] + (cam.camPos.y - fc.y) * face.n[1] + (cam.camPos.z - fc.z) * face.n[2];
      if (dot <= 0) continue;

      const pts = [];
      let clipped = false;
      for (const [ix, iy, iz] of face.verts) {
        const p = this._project({ x: box.x + ix * box.dx, y: box.y + iy * box.dy, z: box.z + iz * box.dz }, cam);
        if (!p) { clipped = true; break; }
        pts.push(p);
      }
      if (clipped) continue;

      ctx.beginPath();
      ctx.moveTo(pts[0].x, pts[0].y);
      ctx.lineTo(pts[1].x, pts[1].y);
      ctx.lineTo(pts[2].x, pts[2].y);
      ctx.lineTo(pts[3].x, pts[3].y);
      ctx.closePath();

      ctx.fillStyle = shadeCss(pal.bg, face.shade, alpha);
      ctx.fill();
      ctx.strokeStyle = isSelected ? '#b8561e' : isDark ? 'rgba(20,16,12,0.75)' : pal.border;
      ctx.lineWidth = isSelected ? 2 : 1;
      ctx.stroke();
    }
  }

  // ---------- 2D Overlay Handles, Gizmos & Rulers ----------
  _drawExtrudeHandles(ctx, box, cam) {
    for (const face of BOX_FACES) {
      const role = box.axisRole[face.axis];
      if (role === 'T') continue;
      if (box.stockType === 'lumber' && role === 'W') continue;

      const fc = {
        x: box.x + (face.axis === 'x' ? (face.dir > 0 ? box.dx : 0) : box.dx / 2),
        y: box.y + (face.axis === 'y' ? (face.dir > 0 ? box.dy : 0) : box.dy / 2),
        z: box.z + (face.axis === 'z' ? (face.dir > 0 ? box.dz : 0) : box.dz / 2),
      };
      const dot =
        (cam.camPos.x - fc.x) * face.n[0] +
        (cam.camPos.y - fc.y) * face.n[1] +
        (cam.camPos.z - fc.z) * face.n[2];
      if (dot < -50) continue;

      const stemLen = Math.max(40, this.distance * 0.045);
      const tip = {
        x: fc.x + face.n[0] * stemLen,
        y: fc.y + face.n[1] * stemLen,
        z: fc.z + face.n[2] * stemLen,
      };
      const pBase = this._project(fc, cam);
      const pTip = this._project(tip, cam);
      if (!pBase || !pTip) continue;

      const color = AXIS_COLORS[face.axis];
      const isHover = this.hoverHandle?.axis === face.axis && this.hoverHandle?.dir === face.dir;
      const r = isHover ? 11 : 8.5;

      ctx.strokeStyle = color;
      ctx.lineWidth = isHover ? 3.5 : 2.5;
      ctx.beginPath();
      ctx.moveTo(pBase.x, pBase.y);
      ctx.lineTo(pTip.x, pTip.y);
      ctx.stroke();

      ctx.fillStyle = isHover ? '#ffffff' : color;
      ctx.strokeStyle = isHover ? color : '#ffffff';
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      ctx.arc(pTip.x, pTip.y, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = isHover ? color : '#ffffff';
      ctx.font = 'bold 9.5px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(role, pTip.x, pTip.y + 0.5);

      this._hitHandles.push({
        type: 'extrude',
        instanceId: box.instanceId,
        axis: face.axis,
        dir: face.dir,
        role,
        originWorld: fc,
        screenX: pTip.x,
        screenY: pTip.y,
        radius: 18,
      });
    }
  }

  _drawMoveGizmo(ctx, box, cam) {
    const center = {
      x: box.x + box.dx / 2,
      y: box.y + box.dy / 2,
      z: box.z + box.dz / 2,
    };
    const pC = this._project(center, cam);
    if (!pC) return;

    const len = Math.max(120, this.distance * 0.11);
    const axes = [
      { axis: 'x', vec: [1, 0, 0], label: 'X' },
      { axis: 'y', vec: [0, 1, 0], label: 'Y' },
      { axis: 'z', vec: [0, 0, 1], label: 'Z' },
    ];

    for (const a of axes) {
      const tip = {
        x: center.x + a.vec[0] * len,
        y: center.y + a.vec[1] * len,
        z: center.z + a.vec[2] * len,
      };
      const pT = this._project(tip, cam);
      if (!pT) continue;

      const color = AXIS_COLORS[a.axis];
      const isHover = this.hoverHandle?.axis === a.axis;

      ctx.strokeStyle = color;
      ctx.lineWidth = isHover ? 4 : 3;
      ctx.beginPath();
      ctx.moveTo(pC.x, pC.y);
      ctx.lineTo(pT.x, pT.y);
      ctx.stroke();

      ctx.fillStyle = isHover ? '#fff' : color;
      ctx.strokeStyle = isHover ? color : '#fff';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(pT.x, pT.y, isHover ? 12 : 9.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = isHover ? color : '#fff';
      ctx.font = 'bold 10px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(a.label, pT.x, pT.y + 0.5);

      this._hitHandles.push({
        type: 'move',
        instanceId: box.instanceId,
        axis: a.axis,
        dir: 1,
        originWorld: center,
        screenX: pT.x,
        screenY: pT.y,
        radius: 20,
      });
    }
  }

  _drawDashedBox(ctx, bb, cam, color) {
    const pts = [
      { x: bb.minX, y: bb.minY, z: bb.minZ },
      { x: bb.maxX, y: bb.minY, z: bb.minZ },
      { x: bb.maxX, y: bb.maxY, z: bb.minZ },
      { x: bb.minX, y: bb.maxY, z: bb.minZ },
      { x: bb.minX, y: bb.minY, z: bb.maxZ },
      { x: bb.maxX, y: bb.minY, z: bb.maxZ },
      { x: bb.maxX, y: bb.maxY, z: bb.maxZ },
      { x: bb.minX, y: bb.maxY, z: bb.maxZ },
    ].map((p) => this._project(p, cam));

    const edges = [
      [0,1],[1,2],[2,3],[3,0],
      [4,5],[5,6],[6,7],[7,4],
      [0,4],[1,5],[2,6],[3,7],
    ];

    ctx.save();
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.6;
    ctx.setLineDash([5, 4]);
    for (const [i, j] of edges) {
      if (!pts[i] || !pts[j]) continue;
      ctx.beginPath();
      ctx.moveTo(pts[i].x, pts[i].y);
      ctx.lineTo(pts[j].x, pts[j].y);
      ctx.stroke();
    }
    ctx.restore();
  }

  _drawBoundingRulers(ctx, bb, cam, style) {
    const off = style.offset || 60;
    const fmt = (mm) => formatDimension(mm, this.unit, this.fractionPrecision);
    const badgeTextColor = style.badgeText || style.color;

    if (bb.dx > 0.5) {
      this._drawDimensionLine(
        ctx,
        { x: bb.minX, y: bb.minY, z: bb.maxZ + off },
        { x: bb.maxX, y: bb.minY, z: bb.maxZ + off },
        { x: bb.minX, y: bb.minY, z: bb.maxZ },
        { x: bb.maxX, y: bb.minY, z: bb.maxZ },
        cam,
        `${style.prefix}W ${fmt(bb.dx)}`,
        AXIS_COLORS.x,
        style.badgeBg,
        badgeTextColor,
        style.badgeBorder
      );
    }

    if (bb.dy > 0.5) {
      const sideX = cam.camPos.x >= (bb.minX + bb.maxX) / 2 ? bb.maxX + off : bb.minX - off;
      const anchorX = cam.camPos.x >= (bb.minX + bb.maxX) / 2 ? bb.maxX : bb.minX;
      this._drawDimensionLine(
        ctx,
        { x: sideX, y: bb.minY, z: bb.maxZ },
        { x: sideX, y: bb.maxY, z: bb.maxZ },
        { x: anchorX, y: bb.minY, z: bb.maxZ },
        { x: anchorX, y: bb.maxY, z: bb.maxZ },
        cam,
        `${style.prefix}H ${fmt(bb.dy)}`,
        AXIS_COLORS.y,
        style.badgeBg,
        badgeTextColor,
        style.badgeBorder
      );
    }

    if (bb.dz > 0.5) {
      const sideX = cam.camPos.x >= (bb.minX + bb.maxX) / 2 ? bb.maxX + off : bb.minX - off;
      const anchorX = cam.camPos.x >= (bb.minX + bb.maxX) / 2 ? bb.maxX : bb.minX;
      this._drawDimensionLine(
        ctx,
        { x: sideX, y: bb.minY, z: bb.minZ },
        { x: sideX, y: bb.minY, z: bb.maxZ },
        { x: anchorX, y: bb.minY, z: bb.minZ },
        { x: anchorX, y: bb.minY, z: bb.maxZ },
        cam,
        `${style.prefix}D ${fmt(bb.dz)}`,
        AXIS_COLORS.z,
        style.badgeBg,
        badgeTextColor,
        style.badgeBorder
      );
    }
  }

  _drawClearanceRuler(ctx, a, b, cam) {
    const clr = computeClearanceBetween(a, b);
    if (!clr) return;
    const fmt = (mm) => formatDimension(mm, this.unit, this.fractionPrecision);

    const midX = (Math.max(a.x, b.x) + Math.min(a.x + a.dx, b.x + b.dx)) / 2;
    const midY = (Math.max(a.y, b.y) + Math.min(a.y + a.dy, b.y + b.dy)) / 2;

    if (clr.y.gap > 1) {
      const x = Number.isFinite(midX) ? midX : (a.x + b.x) / 2;
      const z = Math.max(a.z + a.dz, b.z + b.dz) + 12;
      this._drawDimensionLine(
        ctx,
        { x, y: clr.y.from, z },
        { x, y: clr.y.to, z },
        null, null, cam,
        `Gap ${fmt(clr.y.gap)}`,
        '#059669', '#059669', '#ffffff', '#a7f3d0'
      );
    } else if (clr.x.gap > 1) {
      const y = Number.isFinite(midY) ? midY : (a.y + b.y) / 2;
      const z = Math.max(a.z + a.dz, b.z + b.dz) + 12;
      this._drawDimensionLine(
        ctx,
        { x: clr.x.from, y, z },
        { x: clr.x.to, y, z },
        null, null, cam,
        `Gap ${fmt(clr.x.gap)}`,
        '#059669', '#059669', '#ffffff', '#a7f3d0'
      );
    } else if (clr.z.gap > 1) {
      const x = Number.isFinite(midX) ? midX : (a.x + b.x) / 2;
      const y = Number.isFinite(midY) ? midY : (a.y + b.y) / 2;
      this._drawDimensionLine(
        ctx,
        { x, y, z: clr.z.from },
        { x, y, z: clr.z.to },
        null, null, cam,
        `Gap ${fmt(clr.z.gap)}`,
        '#059669', '#059669', '#ffffff', '#a7f3d0'
      );
    }
  }

  _drawDimensionLine(ctx, p1w, p2w, ext1w, ext2w, cam, label, lineColor, badgeBg, badgeText, badgeBorder) {
    const p1 = this._project(p1w, cam);
    const p2 = this._project(p2w, cam);
    if (!p1 || !p2) return;
    if (Math.hypot(p2.x - p1.x, p2.y - p1.y) < 16) return;

    ctx.save();
    if (ext1w && ext2w) {
      const e1 = this._project(ext1w, cam);
      const e2 = this._project(ext2w, cam);
      ctx.strokeStyle = lineColor;
      ctx.globalAlpha = 0.45;
      ctx.lineWidth = 1;
      ctx.setLineDash([3, 3]);
      if (e1) { ctx.beginPath(); ctx.moveTo(e1.x, e1.y); ctx.lineTo(p1.x, p1.y); ctx.stroke(); }
      if (e2) { ctx.beginPath(); ctx.moveTo(e2.x, e2.y); ctx.lineTo(p2.x, p2.y); ctx.stroke(); }
    }

    ctx.globalAlpha = 0.95;
    ctx.setLineDash([]);
    ctx.strokeStyle = lineColor;
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.moveTo(p1.x, p1.y);
    ctx.lineTo(p2.x, p2.y);
    ctx.stroke();

    const ang = Math.atan2(p2.y - p1.y, p2.x - p1.x);
    const perp = ang + Math.PI / 2;
    const tk = 5;
    for (const pt of [p1, p2]) {
      ctx.beginPath();
      ctx.moveTo(pt.x - Math.cos(perp) * tk, pt.y - Math.sin(perp) * tk);
      ctx.lineTo(pt.x + Math.cos(perp) * tk, pt.y + Math.sin(perp) * tk);
      ctx.stroke();
    }

    this._drawPillLabel(ctx, (p1.x + p2.x) / 2, (p1.y + p2.y) / 2, label, badgeBg, badgeText, badgeBorder);
    ctx.restore();
  }

  _drawTapeRuler(ctx, a, b, cam, isPreview) {
    const p1 = this._project(a, cam);
    const p2 = this._project(b, cam);
    if (!p1 || !p2) return;

    const dx = Math.abs(b.x - a.x);
    const dy = Math.abs(b.y - a.y);
    const dz = Math.abs(b.z - a.z);
    const dist = Math.hypot(dx, dy, dz);
    const fmt = (mm) => formatDimension(mm, this.unit, this.fractionPrecision);

    ctx.save();
    ctx.strokeStyle = isPreview ? '#f59e0b' : '#d9480f';
    ctx.lineWidth = 2.4;
    if (isPreview) ctx.setLineDash([6, 4]);
    ctx.beginPath();
    ctx.moveTo(p1.x, p1.y);
    ctx.lineTo(p2.x, p2.y);
    ctx.stroke();
    ctx.setLineDash([]);

    for (const pt of [p1, p2]) {
      ctx.fillStyle = '#fff';
      ctx.strokeStyle = '#d9480f';
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, 4.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }

    const parts = [];
    if (dx > 0.5 && (dy > 0.5 || dz > 0.5)) parts.push(`ΔX ${fmt(dx)}`);
    if (dy > 0.5 && (dx > 0.5 || dz > 0.5)) parts.push(`ΔY ${fmt(dy)}`);
    if (dz > 0.5 && (dx > 0.5 || dy > 0.5)) parts.push(`ΔZ ${fmt(dz)}`);
    const label = parts.length ? `📏 ${fmt(dist)} (${parts.join(', ')})` : `📏 ${fmt(dist)}`;

    this._drawPillLabel(ctx, (p1.x + p2.x) / 2, (p1.y + p2.y) / 2 - 12, label, '#d9480f', '#ffffff', '#fed7aa');
    ctx.restore();
  }

  _drawPillLabel(ctx, x, y, text, bg, textColor, borderColor) {
    ctx.save();
    ctx.font = '700 11px ui-monospace, SFMono-Regular, Menlo, monospace';
    const w = ctx.measureText(text).width + 12;
    const h = 20;
    const rx = x - w / 2;
    const ry = y - h / 2;

    ctx.fillStyle = bg;
    ctx.strokeStyle = borderColor || bg;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.roundRect(rx, ry, w, h, 5);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = textColor;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, x, y + 0.5);
    ctx.restore();
  }

  _computeSnapPoints(boxes, cam) {
    this._snapPoints = [];
    for (const b of boxes) {
      const xs = [b.x, b.x + b.dx];
      const ys = [b.y, b.y + b.dy];
      const zs = [b.z, b.z + b.dz];
      for (const x of xs) {
        for (const y of ys) {
          for (const z of zs) {
            const p = this._project({ x, y, z }, cam);
            if (p) this._snapPoints.push({ world: { x, y, z }, screen: p });
          }
        }
      }
      const faceCenters = [
        { x: b.x + b.dx / 2, y: b.y + b.dy, z: b.z + b.dz },
        { x: b.x + b.dx / 2, y: b.y, z: b.z + b.dz },
      ];
      for (const fc of faceCenters) {
        const p = this._project(fc, cam);
        if (p) this._snapPoints.push({ world: fc, screen: p });
      }
    }
  }

  _drawSnapPoints(ctx) {
    for (const sp of this._snapPoints) {
      const isHover = this.hoverSnapPoint === sp;
      ctx.fillStyle = isHover ? '#d9480f' : 'rgba(217, 72, 15, 0.45)';
      ctx.beginPath();
      ctx.arc(sp.screen.x, sp.screen.y, isHover ? 6 : 2.6, 0, Math.PI * 2);
      ctx.fill();
      if (isHover) {
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 2;
        ctx.stroke();
      }
    }
    if (this.pendingRulerStart) {
      const cam = this._getCameraBasis();
      const p = this._project(this.pendingRulerStart, cam);
      if (p) {
        ctx.fillStyle = '#d9480f';
        ctx.strokeStyle = '#fff';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(p.x, p.y, 6, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }
    }
  }

  // ---------- Exact Hit Testing ----------
  _findHandleAt(x, y) {
    let best = null;
    let bestD = Infinity;
    for (const h of this._hitHandles) {
      const d = Math.hypot(x - h.screenX, y - h.screenY);
      if (d <= h.radius && d < bestD) {
        bestD = d;
        best = h;
      }
    }
    return best;
  }

  _findPieceAt(x, y) {
    const cam = this._getCameraBasis();
    const ray = this._screenToRay(x, y, cam);
    const displayBoxes = this._getDisplayBoxes();

    let closestId = null;
    let closestT = Infinity;
    for (const box of displayBoxes) {
      const t = rayIntersectAABB(ray.origin, ray.dir, box);
      if (t !== null && t < closestT) {
        closestT = t;
        closestId = box.instanceId;
      }
    }
    return closestId;
  }

  _findSnapPointAt(x, y) {
    let best = null;
    let bestD = 26;
    for (const sp of this._snapPoints) {
      const d = Math.hypot(x - sp.screen.x, y - sp.screen.y);
      if (d < bestD) {
        bestD = d;
        best = sp;
      }
    }
    return best;
  }

  // ---------- Pointer / Touch Interaction ----------
  _localPos(e) {
    const rect = this.canvas.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  }

  _bindEvents() {
    this._ro = new ResizeObserver(() => this.resize());
    this._ro.observe(this.canvas);

    this.canvas.addEventListener('contextmenu', (e) => e.preventDefault());

    this.canvas.addEventListener('wheel', (e) => {
      e.preventDefault();
      const factor = e.deltaY > 0 ? 1.1 : 0.91;
      this.zoomBy(factor);
    }, { passive: false });

    this.canvas.addEventListener('pointerdown', (e) => {
      this.canvas.setPointerCapture(e.pointerId);
      const pos = this._localPos(e);
      this._activePointers.set(e.pointerId, pos);
      this._downPos = pos;
      this._movedSinceDown = false;

      if (this._activePointers.size === 2) {
        const pts = [...this._activePointers.values()];
        this._pinchStartDist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y) || 1;
        this._pinchStartCamDist = this.distance;
        this._pinchLastMid = { x: (pts[0].x + pts[1].x) / 2, y: (pts[0].y + pts[1].y) / 2 };
        this.activeDrag = null;
        return;
      }

      if (this.toolMode === 'ruler') {
        this.activeDrag = {
          type: 'orbit',
          startX: pos.x,
          startY: pos.y,
          startYaw: this.yaw,
          startPitch: this.pitch,
        };
        return;
      }

      if (e.button === 0) {
        const handle = this._findHandleAt(pos.x, pos.y);
        if (handle) {
          const box = this.boxes.find((b) => b.instanceId === handle.instanceId);
          if (box) {
            const cam = this._getCameraBasis();
            const axisVec = {
              x: handle.axis === 'x' ? 1 : 0,
              y: handle.axis === 'y' ? 1 : 0,
              z: handle.axis === 'z' ? 1 : 0,
            };
            const p0 = this._project(handle.originWorld, cam);
            const p1 = this._project({
              x: handle.originWorld.x + axisVec.x * 100,
              y: handle.originWorld.y + axisVec.y * 100,
              z: handle.originWorld.z + axisVec.z * 100,
            }, cam);
            if (p0 && p1) {
              const sx = p1.x - p0.x;
              const sy = p1.y - p0.y;
              const slen = Math.hypot(sx, sy) || 1;
              this.activeDrag = {
                type: handle.type,
                handle,
                startBox: { ...box },
                startX: pos.x,
                startY: pos.y,
                screenDirX: sx / slen,
                screenDirY: sy / slen,
                mmPerPx: 100 / slen,
              };
              if (this.cb.onDragStart) {
                this.cb.onDragStart(handle.type, box);
              }
              this.canvas.style.cursor = 'grabbing';
              return;
            }
          }
        }
      }

      if (e.button === 2 || e.shiftKey) {
        this.activeDrag = {
          type: 'pan',
          startX: pos.x,
          startY: pos.y,
          startTarget: { ...this.target },
        };
      } else {
        this.activeDrag = {
          type: 'orbit',
          startX: pos.x,
          startY: pos.y,
          startYaw: this.yaw,
          startPitch: this.pitch,
        };
      }
    });

    this.canvas.addEventListener('pointermove', (e) => {
      const pos = this._localPos(e);
      if (this._activePointers.has(e.pointerId)) {
        this._activePointers.set(e.pointerId, pos);
      }

      if (this._downPos && Math.hypot(pos.x - this._downPos.x, pos.y - this._downPos.y) > 5) {
        this._movedSinceDown = true;
      }

      if (this._activePointers.size === 2 && this._pinchStartDist) {
        const pts = [...this._activePointers.values()];
        const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y) || 1;
        this.distance = Math.max(250, Math.min(14000, this._pinchStartCamDist * (this._pinchStartDist / dist)));
        const mid = { x: (pts[0].x + pts[1].x) / 2, y: (pts[0].y + pts[1].y) / 2 };
        if (this._pinchLastMid) {
          this._panByPixels(mid.x - this._pinchLastMid.x, mid.y - this._pinchLastMid.y);
        }
        this._pinchLastMid = mid;
        this.render();
        return;
      }

      if (!this.activeDrag) {
        if (this.toolMode === 'ruler') {
          const sp = this._findSnapPointAt(pos.x, pos.y);
          if (sp !== this.hoverSnapPoint) {
            this.hoverSnapPoint = sp;
            this.canvas.style.cursor = sp ? 'crosshair' : 'default';
            this.render();
          }
          return;
        }
        const h = this._findHandleAt(pos.x, pos.y);
        if (h !== this.hoverHandle) {
          this.hoverHandle = h;
          this.canvas.style.cursor = h ? 'grab' : 'default';
          this.render();
        }
        return;
      }

      if (this.activeDrag.type === 'orbit') {
        const dx = pos.x - this.activeDrag.startX;
        const dy = pos.y - this.activeDrag.startY;
        this.yaw = this.activeDrag.startYaw - dx * 0.008;
        this.pitch = Math.max(-1.45, Math.min(1.5, this.activeDrag.startPitch + dy * 0.008));
        this.render();
      } else if (this.activeDrag.type === 'pan') {
        const dx = pos.x - this.activeDrag.startX;
        const dy = pos.y - this.activeDrag.startY;
        this.target = { ...this.activeDrag.startTarget };
        this._panByPixels(dx, dy);
        this.render();
      } else if (this.activeDrag.type === 'extrude') {
        const d = this.activeDrag;
        const projPx = (pos.x - d.startX) * d.screenDirX + (pos.y - d.startY) * d.screenDirY;
        const rawDeltaMm = projPx * d.mmPerPx;
        const step = this.unit.startsWith('in') ? 0.125 * MM_PER_INCH : 2;
        const snappedDelta = Math.round(rawDeltaMm / step) * step;

        const res = applyFaceExtrude(d.startBox, d.handle.axis, d.handle.dir, snappedDelta);
        if (res && this.cb.onExtrudeLive) {
          this.liveHudText = `${res.role === 'L' ? 'Length' : 'Width'}: ${formatDimension(res.newValue, this.unit, this.fractionPrecision)}`;
          this.liveHudPos = pos;
          this.cb.onExtrudeLive({
            instanceId: d.startBox.instanceId,
            partId: d.startBox.partId,
            axis: d.handle.axis,
            dir: d.handle.dir,
            role: res.role,
            startBox: d.startBox,
            deltaMm: res.newValue - (res.role === 'L' ? d.startBox.partLength : d.startBox.partWidth),
            newValue: res.newValue,
            newX: d.startBox.x + res.posShift.x,
            newY: d.startBox.y + res.posShift.y,
            newZ: d.startBox.z + res.posShift.z,
          });
        }
      } else if (this.activeDrag.type === 'move') {
        const d = this.activeDrag;
        const projPx = (pos.x - d.startX) * d.screenDirX + (pos.y - d.startY) * d.screenDirY;
        const rawDeltaMm = projPx * d.mmPerPx;
        const step = this.unit.startsWith('in') ? 0.125 * MM_PER_INCH : 2;
        const rawPos = d.startBox[d.handle.axis] + Math.round(rawDeltaMm / step) * step;
        const others = this.boxes.filter((b) => b.instanceId !== d.startBox.instanceId);
        const snappedPos = snapAxisPosition(rawPos, d.startBox[`d${d.handle.axis}`], d.handle.axis, others, 16);

        this.liveHudText = `${d.handle.axis.toUpperCase()}: ${formatDimension(snappedPos, this.unit, this.fractionPrecision)}`;
        this.liveHudPos = pos;
        if (this.cb.onMoveLive) {
          const next = { x: d.startBox.x, y: d.startBox.y, z: d.startBox.z };
          next[d.handle.axis] = snappedPos;
          this.cb.onMoveLive({
            instanceId: d.startBox.instanceId,
            ...next,
          });
        }
      }
    });

    const endPointer = (e) => {
      const pos = this._localPos(e);
      this._activePointers.delete(e.pointerId);
      if (this._activePointers.size < 2) {
        this._pinchStartDist = null;
        this._pinchLastMid = null;
      }

      const wasDragType = this.activeDrag?.type;
      this.activeDrag = null;
      this.liveHudText = null;
      this.liveHudPos = null;
      this.canvas.style.cursor = 'default';

      if (wasDragType === 'extrude' || wasDragType === 'move') {
        if (this.cb.onDragCommit) this.cb.onDragCommit();
        this.render();
        return;
      }

      if (!this._movedSinceDown) {
        if (this.toolMode === 'ruler') {
          const sp = this._findSnapPointAt(pos.x, pos.y);
          if (sp) {
            if (!this.pendingRulerStart) {
              this.pendingRulerStart = { ...sp.world };
            } else {
              if (this.cb.onAddRuler) {
                this.cb.onAddRuler(this.pendingRulerStart, { ...sp.world });
              }
              this.pendingRulerStart = null;
            }
            this.render();
          }
          return;
        }

        const hitId = this._findPieceAt(pos.x, pos.y);
        if (this.cb.onSelect) {
          this.cb.onSelect(hitId, e.shiftKey || this.multiSelectMode);
        }
      }
    };

    this.canvas.addEventListener('pointerup', endPointer);
    this.canvas.addEventListener('pointercancel', endPointer);
  }

  _panByPixels(dx, dy) {
    const cam = this._getCameraBasis();
    const scale = this.distance / cam.focal;
    this.target.x -= (cam.right.x * dx - cam.up.x * dy) * scale;
    this.target.y -= (cam.right.y * dx - cam.up.y * dy) * scale;
    this.target.z -= (cam.right.z * dx - cam.up.z * dy) * scale;
  }
}
