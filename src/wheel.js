import {
  oklch2rgb,
  gamutClamp,
  rgb2oklch,
  MAX_CHROMA,
  rgbToHex,
  hexToRgb,
} from "./oklch.js";
import { hsv2rgb, rgb2hsv, hsl2rgb, rgb2hsl } from "./color-models.js";
import { lab2rgb, lab2rgbRaw, rgb2lab } from "./lab.js";
import { createGlSurface } from "./wheel-gl.js";

export const WHEEL_RADIUS = 140;

// -------- common helpers --------

const BG = [30, 30, 32];
const LAB_AB_RANGE = 256;
const LAB_AB_MIN = -128;
const LAB_AB_MAX = 128;

// Screen-angle → hue mapping. Chosen so that blue sits at the bottom of the
// wheel, matching the OKLCH formula (and loosely CSP's own color-circle
// orientation: yellow near the top, blue near the bottom).
const HUE_OFFSET_DEG = 150;

function screenAngleDegToHue360(angleDeg) {
  return (((HUE_OFFSET_DEG - angleDeg) % 360) + 360) % 360;
}
function hue360ToScreenAngleRad(h360) {
  return ((HUE_OFFSET_DEG - h360) * Math.PI) / 180;
}

const clamp01 = (value) => Math.max(0, Math.min(1, value));

function pointFromMarker(marker) {
  if (Array.isArray(marker)) return { x: marker[0], y: marker[1] };
  return { x: marker.x, y: marker.y };
}

function pointForPolar(hue360, radius) {
  const angle = hue360ToScreenAngleRad(hue360);
  return {
    x: WHEEL_RADIUS + radius * Math.cos(angle),
    y: WHEEL_RADIUS - radius * Math.sin(angle),
  };
}

function selectedPointArray(point) {
  return [point.x, point.y];
}

// Compute (dx, dy, dist, angleDeg) for pixel (x,y) once.
function polar(x, y) {
  const dx = x - WHEEL_RADIUS;
  const dy = y - WHEEL_RADIUS;
  const dist = Math.sqrt(dx * dx + dy * dy);
  const angle = (Math.atan2(-dy, dx) * 180) / Math.PI;
  return [dx, dy, dist, angle];
}

function putPx(d, i, r, g, b) {
  d[i] = Math.max(0, Math.min(255, Math.round(r * 255)));
  d[i + 1] = Math.max(0, Math.min(255, Math.round(g * 255)));
  d[i + 2] = Math.max(0, Math.min(255, Math.round(b * 255)));
  d[i + 3] = 255;
}

function putBg(d, i) {
  d[i] = BG[0];
  d[i + 1] = BG[1];
  d[i + 2] = BG[2];
  d[i + 3] = 255;
}

function createImageBuffer(ctx, size) {
  if (ctx && typeof ctx.createImageData === "function") {
    return ctx.createImageData(size, size);
  }
  return new ImageData(size, size);
}

function labAtPoint(x, y) {
  const size = WHEEL_RADIUS * 2;
  const a = (x / (size - 1)) * LAB_AB_RANGE + LAB_AB_MIN;
  const b = LAB_AB_MAX - (y / (size - 1)) * LAB_AB_RANGE;
  return [a, b];
}

function pointForLab(a, b) {
  const size = WHEEL_RADIUS * 2;
  const clamp = (v) => Math.max(0, Math.min(size - 1, v));
  return {
    x: clamp(((a - LAB_AB_MIN) / LAB_AB_RANGE) * (size - 1)),
    y: clamp(((LAB_AB_MAX - b) / LAB_AB_RANGE) * (size - 1)),
  };
}

// -------- CPU fallback surface (headless tests & WebGL-disabled policies) --------

function renderCpuImage(type, { L, gamutWarning = true }, ctx) {
  const size = WHEEL_RADIUS * 2;
  const img = createImageBuffer(ctx, size);
  const d = img.data;

  if (type === "lab") {
    const labL = L * 100;
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const i = (y * size + x) * 4;
        const [a, b] = labAtPoint(x, y);
        const raw = lab2rgbRaw(labL, a, b);
        const fits = raw.every((v) => v >= -0.002 && v <= 1.002);
        if (!fits && gamutWarning) {
          d[i] = 78; d[i + 1] = 78; d[i + 2] = 82; d[i + 3] = 255;
          continue;
        }
        const [r, g, bl] = fits ? raw : lab2rgb(labL, a, b);
        putPx(d, i, r, g, bl);
      }
    }
    return img;
  }

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = (y * size + x) * 4;
      const [, , dist, angle] = polar(x, y);
      if (dist > WHEEL_RADIUS - 1) {
        putBg(d, i);
        continue;
      }
      if (type === "hsv") {
        const hue = screenAngleDegToHue360(angle) / 360;
        const sat = dist / WHEEL_RADIUS;
        putPx(d, i, ...hsv2rgb(hue, sat, L));
      } else if (type === "hsl") {
        const hue = screenAngleDegToHue360(angle) / 360;
        const sat = dist / WHEEL_RADIUS;
        putPx(d, i, ...hsl2rgb(hue, sat, L));
      } else {
        const hue = ((150 - angle) % 360 + 360) % 360;
        const chroma = (dist / WHEEL_RADIUS) * MAX_CHROMA;
        const [r0, g0, b0] = oklch2rgb(L, chroma, hue);
        const fits =
          r0 >= -0.002 && r0 <= 1.002 &&
          g0 >= -0.002 && g0 <= 1.002 &&
          b0 >= -0.002 && b0 <= 1.002;
        if (!fits && gamutWarning) {
          d[i] = 80; d[i + 1] = 80; d[i + 2] = 82; d[i + 3] = 255;
          continue;
        }
        const [r, g, b] = fits ? [r0, g0, b0] : gamutClamp(L, chroma, hue);
        putPx(d, i, r, g, b);
      }
    }
  }
  return img;
}

class CpuSurface {
  constructor(canvas) {
    const size = WHEEL_RADIUS * 2;
    canvas.width = size;
    canvas.height = size;
    if (canvas.style) {
      canvas.style.width = `${size}px`;
      canvas.style.height = `${size}px`;
    }
    this.ctx = canvas.getContext("2d");
    this.cachedImage = null;
  }
  renderImage(type, params) {
    this.cachedImage = renderCpuImage(type, params, this.ctx);
  }
  draw(paint) {
    if (this.cachedImage) this.ctx.putImageData(this.cachedImage, 0, 0);
    paint(this.ctx);
  }
  clearImage() {
    this.cachedImage = null;
  }
}

// One surface per canvas element, reused across wheel-type swaps so shader
// programs compile once.
const surfaces = new WeakMap();
function surfaceFor(canvas) {
  let surface = surfaces.get(canvas);
  if (!surface) {
    surface = createGlSurface(canvas, WHEEL_RADIUS * 2) || new CpuSurface(canvas);
    surfaces.set(canvas, surface);
  }
  surface.clearImage();
  return surface;
}

// Draw the selection marker ring for a wheel (current color itself is shown as
// the swatch in the top bar so it doesn't obscure low-chroma colors at center).
function drawOverlay(ctx, marker) {
  if (!marker) return;
  const cx = WHEEL_RADIUS;
  const cy = WHEEL_RADIUS;
  let mx, my;
  if (marker.x != null) {
    mx = marker.x;
    my = marker.y;
  } else {
    mx = cx + marker.distPx * Math.cos(marker.screenAngleRad);
    my = cy - marker.distPx * Math.sin(marker.screenAngleRad);
  }
  // Thin white ring with a faint dark halo so it reads on light colors too.
  ctx.beginPath();
  ctx.arc(mx, my, 4.5, 0, Math.PI * 2);
  ctx.strokeStyle = "rgba(0, 0, 0, 0.45)";
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(mx, my, 4, 0, Math.PI * 2);
  ctx.strokeStyle = "#fff";
  ctx.lineWidth = 1;
  ctx.stroke();
}

// -------- OKLCH wheel --------

class OklchWheel {
  constructor(canvas) {
    this.canvas = canvas;
    this.surface = surfaceFor(canvas);
    this.currentL = 0.65;
    this.gamutWarning = true;
    this.currentHex = "#808080";
    this.selectedPoint = this._pointForHex(this.currentHex);
    this._rendered = false;
  }
  get cachedImage() {
    return this.surface.cachedImage || null;
  }
  render(L) {
    this.currentL = L;
    this.surface.renderImage("oklch", { L, gamutWarning: this.gamutWarning });
    this._rendered = true;
    this._draw();
  }
  setGamutWarning(on, rerender = true) {
    const next = Boolean(on);
    const changed = this.gamutWarning !== next;
    this.gamutWarning = next;
    if (rerender && (changed || !this._rendered)) this.render(this.currentL);
  }
  setCurrentColor(hex, markerAt) {
    this.currentHex = hex;
    this.selectedPoint = markerAt
      ? pointFromMarker(markerAt)
      : this._pointForHex(hex);
    this._draw();
  }
  _pointForHex(hex) {
    const [r, g, b] = hexToRgb(hex);
    const [, chroma, hue] = rgb2oklch(r, g, b);
    return pointForPolar(
      hue,
      Math.min(chroma / MAX_CHROMA, 1) * WHEEL_RADIUS,
    );
  }
  getSelectedPoint() { return selectedPointArray(this.selectedPoint); }
  colorAtAxis(L) {
    const [, , dist, angle] = polar(this.selectedPoint.x, this.selectedPoint.y);
    const hue = screenAngleDegToHue360(angle);
    const chroma = Math.min(dist / WHEEL_RADIUS, 1) * MAX_CHROMA;
    return rgbToHex(...gamutClamp(clamp01(L), chroma, hue));
  }
  _draw() {
    this.surface.draw((ctx) => drawOverlay(ctx, this.selectedPoint));
  }
  pickAt(x, y) {
    const [, , dist, angle] = polar(x, y);
    if (dist > WHEEL_RADIUS - 1) return null;
    this.selectedPoint = { x, y };
    const hue = ((150 - angle) % 360 + 360) % 360;
    const chroma = (dist / WHEEL_RADIUS) * MAX_CHROMA;
    const [r, g, b] = gamutClamp(this.currentL, chroma, hue);
    return rgbToHex(r, g, b);
  }
  rgbToAxis(r, g, b) { return rgb2oklch(r, g, b)[0]; }
}

// -------- HSV wheel (angle=hue, radial=saturation, L=value) --------

class HsvWheel {
  constructor(canvas) {
    this.canvas = canvas;
    this.surface = surfaceFor(canvas);
    this.currentL = 1.0; // "L" = V for HSV
    this.currentHex = "#ffffff";
    this.selectedPoint = this._pointForHex(this.currentHex);
  }
  get cachedImage() {
    return this.surface.cachedImage || null;
  }
  render(L) {
    this.currentL = L;
    this.surface.renderImage("hsv", { L });
    this._draw();
  }
  setGamutWarning(_on) {}
  setCurrentColor(hex, markerAt) {
    this.currentHex = hex;
    this.selectedPoint = markerAt
      ? pointFromMarker(markerAt)
      : this._pointForHex(hex);
    this._draw();
  }
  _pointForHex(hex) {
    const [r, g, b] = hexToRgb(hex);
    const [hue, saturation] = rgb2hsv(r, g, b);
    return pointForPolar(hue * 360, Math.min(saturation, 1) * WHEEL_RADIUS);
  }
  getSelectedPoint() { return selectedPointArray(this.selectedPoint); }
  colorAtAxis(V) {
    const [, , dist, angle] = polar(this.selectedPoint.x, this.selectedPoint.y);
    const hue = screenAngleDegToHue360(angle) / 360;
    const saturation = Math.min(dist / WHEEL_RADIUS, 1);
    return rgbToHex(...hsv2rgb(hue, saturation, clamp01(V)));
  }
  _draw() {
    this.surface.draw((ctx) => drawOverlay(ctx, this.selectedPoint));
  }
  pickAt(x, y) {
    const [, , dist, angle] = polar(x, y);
    if (dist > WHEEL_RADIUS - 1) return null;
    this.selectedPoint = { x, y };
    const hue = screenAngleDegToHue360(angle) / 360;
    const sat = Math.min(1, dist / WHEEL_RADIUS);
    const [r, g, b] = hsv2rgb(hue, sat, this.currentL);
    return rgbToHex(r, g, b);
  }
  rgbToAxis(r, g, b) { return rgb2hsv(r, g, b)[2]; }
}

// -------- HSL wheel (angle=hue, radial=saturation, L=lightness) --------

class HslWheel {
  constructor(canvas) {
    this.canvas = canvas;
    this.surface = surfaceFor(canvas);
    this.currentL = 0.5;
    this.currentHex = "#808080";
    this.selectedPoint = this._pointForHex(this.currentHex);
  }
  get cachedImage() {
    return this.surface.cachedImage || null;
  }
  render(L) {
    this.currentL = L;
    this.surface.renderImage("hsl", { L });
    this._draw();
  }
  setGamutWarning(_on) {}
  setCurrentColor(hex, markerAt) {
    this.currentHex = hex;
    this.selectedPoint = markerAt
      ? pointFromMarker(markerAt)
      : this._pointForHex(hex);
    this._draw();
  }
  _pointForHex(hex) {
    const [r, g, b] = hexToRgb(hex);
    const [hue, saturation] = rgb2hsl(r, g, b);
    return pointForPolar(hue * 360, Math.min(saturation, 1) * WHEEL_RADIUS);
  }
  getSelectedPoint() { return selectedPointArray(this.selectedPoint); }
  colorAtAxis(L) {
    const [, , dist, angle] = polar(this.selectedPoint.x, this.selectedPoint.y);
    const hue = screenAngleDegToHue360(angle) / 360;
    const saturation = Math.min(dist / WHEEL_RADIUS, 1);
    return rgbToHex(...hsl2rgb(hue, saturation, clamp01(L)));
  }
  _draw() {
    this.surface.draw((ctx) => drawOverlay(ctx, this.selectedPoint));
  }
  pickAt(x, y) {
    const [, , dist, angle] = polar(x, y);
    if (dist > WHEEL_RADIUS - 1) return null;
    this.selectedPoint = { x, y };
    const hue = screenAngleDegToHue360(angle) / 360;
    const sat = Math.min(1, dist / WHEEL_RADIUS);
    const [r, g, b] = hsl2rgb(hue, sat, this.currentL);
    return rgbToHex(r, g, b);
  }
  rgbToAxis(r, g, b) { return rgb2hsl(r, g, b)[2]; }
}

// -------- Photoshop-style Lab wheel (x=a, y=b, slider/current color=L) --------

class LabWheel {
  constructor(canvas) {
    this.canvas = canvas;
    this.surface = surfaceFor(canvas);
    this.currentL = 0.5;
    this.gamutWarning = true;
    this.currentHex = "#808080";
    this.selectedPoint = this._pointForHex(this.currentHex);
    this._rendered = false;
  }
  get cachedImage() {
    return this.surface.cachedImage || null;
  }
  render(L) {
    this.currentL = L;
    this.surface.renderImage("lab", { L, gamutWarning: this.gamutWarning });
    this._rendered = true;
    this._draw();
  }
  setGamutWarning(on, rerender = true) {
    const next = Boolean(on);
    const changed = this.gamutWarning !== next;
    this.gamutWarning = next;
    if (rerender && (changed || !this._rendered)) this.render(this.currentL);
  }
  setCurrentColor(hex, markerAt) {
    this.currentHex = hex;
    this.selectedPoint = markerAt
      ? pointFromMarker(markerAt)
      : this._pointForHex(hex);
    this._draw();
  }
  _pointForHex(hex) {
    const [r, g, b] = hexToRgb(hex);
    const [, a, labB] = rgb2lab(r, g, b);
    return pointForLab(a, labB);
  }
  getSelectedPoint() { return selectedPointArray(this.selectedPoint); }
  colorAtAxis(L) {
    const [a, b] = labAtPoint(this.selectedPoint.x, this.selectedPoint.y);
    return rgbToHex(...lab2rgb(clamp01(L) * 100, a, b));
  }
  _draw() {
    this.surface.draw((ctx) => drawOverlay(ctx, this.selectedPoint));
  }
  pickAt(x, y) {
    const size = WHEEL_RADIUS * 2;
    if (x < 0 || y < 0 || x >= size || y >= size) return null;
    this.selectedPoint = { x, y };
    const [a, b] = labAtPoint(x, y);
    const [r, g, bl] = lab2rgb(this.currentL * 100, a, b);
    return rgbToHex(r, g, bl);
  }
  clampPoint(x, y) {
    const max = WHEEL_RADIUS * 2 - 1;
    return [
      Math.max(0, Math.min(max, x)),
      Math.max(0, Math.min(max, y)),
    ];
  }
  rgbToAxis(r, g, b) { return Math.max(0, Math.min(1, rgb2lab(r, g, b)[0] / 100)); }
}

// -------- factory --------

export function createWheel(canvas, type) {
  switch (type) {
    case "hsv": return new HsvWheel(canvas);
    case "hsl": return new HslWheel(canvas);
    case "lab": return new LabWheel(canvas);
    case "oklch":
    default: return new OklchWheel(canvas);
  }
}

// Keep the old export name for backward compatibility.
export const WheelRenderer = OklchWheel;
