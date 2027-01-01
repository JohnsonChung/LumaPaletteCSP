import { createWheel, WHEEL_RADIUS } from "./wheel.js";
import { SliderRenderer } from "./slider.js";
import { updateInfoBar } from "./ui.js";
import { hexToRgb, rgbToHex } from "./oklch.js";
import {
  measurePaletteLogicalSize,
  computeEffectivePhysicalScale,
  toPhysicalPaletteSize,
  compensateOuterPhysicalSize,
  computeViewportShortfallPhysicalSize,
  computePalettePlacement,
} from "./palette-layout.js";

const { invoke } = window.__TAURI__.core;
const { listen } = window.__TAURI__.event;
const {
  getCurrentWindow,
  LogicalSize,
  PhysicalSize,
  PhysicalPosition,
  availableMonitors,
} = window.__TAURI__.window;

const wheelCanvas = document.getElementById("wheel");
let wheel = createWheel(wheelCanvas, "oklch");
const slider = new SliderRenderer(document.getElementById("slider"));
const info = document.getElementById("info");
const swatch = document.getElementById("swatch");
const gamutBtn = document.getElementById("gamut-btn");

// Opt-in trace (LUMA_DEBUG_LOG env var); see src-tauri/src/diag.rs.
let debugTrace = false;
const dlog = (msg) => {
  if (debugTrace) invoke("debug_log", { msg }).catch(() => {});
};

let currentHex = "#808080";
let currentL = 0.65;
let lastCspSend = 0;
let currentWheelType = "oklch";
let paletteOffset = "bottom-right";
let language = "en";
let currentSlot = 0; // 0 = main, 1 = sub
let infoMode = { kind: "status", key: "waitingCsp" };
let gamutWarning = true;

const EDGE_GAP = 30;

function setColor(hex, { sync = true, markerAt = null } = {}) {
  currentHex = hex;
  wheel.setCurrentColor(hex, markerAt);
  if (swatch) swatch.style.background = hex;
  infoMode = { kind: "color" };
  updateInfoBar(info, hex, currentSlot, language);
  if (sync) {
    const [r, g, b] = hexToRgb(hex);
    currentL = wheel.rgbToAxis(r, g, b);
    slider.render(currentL);
  }
}

function setPaletteStatus(key) {
  infoMode = { kind: "status", key };
  info.textContent = paletteText(key);
}

function refreshPaletteInfo() {
  if (infoMode.kind === "color") {
    updateInfoBar(info, currentHex, currentSlot, language);
  } else {
    info.textContent = paletteText(infoMode.key);
  }
}

function wheelSupportsGamutWarning() {
  return currentWheelType === "oklch" || currentWheelType === "lab";
}

function updateGamutButton() {
  const supported = wheelSupportsGamutWarning();
  gamutBtn.disabled = !supported;
  gamutBtn.classList.toggle("active", supported && gamutWarning);
  gamutBtn.title = supported
    ? (language === "zh-TW" ? "切換色域警告" : "Toggle gamut warning")
    : (language === "zh-TW" ? "HSV / HSL 不需要色域警告" : "HSV / HSL stay inside sRGB");
}

function applyGamutWarningState() {
  updateGamutButton();
  const supported = wheelSupportsGamutWarning();
  wheel.setGamutWarning(supported && gamutWarning);
}

function renderWheel() {
  wheel.setGamutWarning(wheelSupportsGamutWarning() && gamutWarning, false);
  wheel.render(currentL);
  updateGamutButton();
}

function swapWheel(type) {
  currentWheelType = type || "oklch";
  wheel = createWheel(wheelCanvas, currentWheelType);
  const [r, g, b] = hexToRgb(currentHex);
  currentL = wheel.rgbToAxis(r, g, b);
  wheel.setCurrentColor(currentHex);
  renderWheel();
  slider.render(currentL);
}

function sendColorNow(hex) {
  invoke("set_csp_color", { hex }).catch((e) => console.warn("set_csp_color:", e));
  lastCspSend = performance.now();
}

function sendColorThrottled(hex) {
  if (performance.now() - lastCspSend >= 500) sendColorNow(hex);
}

// A pen reports pointermove far faster than the screen refreshes; coalesce
// wheel redraws to one per animation frame while marker and slider update immediately.
let wheelRenderQueued = false;
function scheduleWheelRender() {
  if (wheelRenderQueued) return;
  wheelRenderQueued = true;
  requestAnimationFrame(() => {
    wheelRenderQueued = false;
    renderWheel();
  });
}

function setLightness(L) {
  currentL = L;
  const selectedPoint = wheel.getSelectedPoint();
  const hex = wheel.colorAtAxis(L);
  setColor(hex, { sync: false, markerAt: selectedPoint });
  scheduleWheelRender();
  slider.render(L);
  return hex;
}

function makePhysicalSize(width, height) {
  if (typeof PhysicalSize === "function") {
    return new PhysicalSize(width, height);
  }
  return new LogicalSize(width, height).toPhysical(1);
}

function readCssViewport() {
  return {
    width:
      window.visualViewport?.width ||
      window.innerWidth ||
      document.documentElement?.clientWidth ||
      0,
    height:
      window.visualViewport?.height ||
      window.innerHeight ||
      document.documentElement?.clientHeight ||
      0,
  };
}

async function resolveWinScaleFactor(win, monitor) {
  try {
    const winScale = await win.scaleFactor();
    if (Number.isFinite(winScale) && winScale > 0) return winScale;
  } catch (e) {
    console.warn("win.scaleFactor:", e);
  }
  if (Number.isFinite(monitor?.scaleFactor) && monitor.scaleFactor > 0) {
    return monitor.scaleFactor;
  }
  return 1;
}

async function applyVerifiedPhysicalSize(win, targetPhysical) {
  await win.setSize(makePhysicalSize(targetPhysical.width, targetPhysical.height));
  let finalSize = targetPhysical;
  try {
    const actualInner = await win.innerSize();
    const compensated = compensateOuterPhysicalSize(
      targetPhysical,
      actualInner,
      targetPhysical,
    );
    if (
      compensated.width !== targetPhysical.width ||
      compensated.height !== targetPhysical.height
    ) {
      await win.setSize(makePhysicalSize(compensated.width, compensated.height));
      finalSize = compensated;
    }
  } catch (e) {
    console.warn("win.innerSize:", e);
  }
  return finalSize;
}

async function showPaletteAt(x, y, r, g, b, slot) {
  if (slot != null) currentSlot = slot;
  if (r != null && g != null && b != null) {
    const hex = rgbToHex(r / 255, g / 255, b / 255);
    setColor(hex, { sync: true });
    renderWheel();
  }
  const win = getCurrentWindow();
  const monitor = await monitorForPoint(x, y);
  const bounds = monitorBounds(monitor);
  const logicalSize = measurePaletteLogicalSize(
    document.querySelector(".topbar"),
    document.querySelector(".container"),
  );

  const preMoveWinScale = await resolveWinScaleFactor(win, monitor);
  const preMoveInner = await win.innerSize().catch(() => null);
  const preMoveViewport = readCssViewport();
  const targetMonitorScale =
    Number.isFinite(monitor?.scaleFactor) && monitor.scaleFactor > 0
      ? monitor.scaleFactor
      : preMoveWinScale;

  const initialScale = computeEffectivePhysicalScale({
    targetWinScale: targetMonitorScale,
    preMoveWinScale,
    devicePixelRatio: window.devicePixelRatio || 1,
    actualInnerWidth: preMoveInner?.width || 0,
    cssViewportWidth: preMoveViewport.width,
  });
  const initialPhysical = toPhysicalPaletteSize(logicalSize, initialScale);
  let pos = computePalettePlacement(
    x,
    y,
    initialPhysical.width,
    initialPhysical.height,
    bounds,
    paletteOffset,
    EDGE_GAP,
  );

  // Move to the target monitor first so Win32/WebView2 adopt that monitor's DPI
  // context before sizing, then verify innerSize before showing the popup.
  await win.setPosition(new PhysicalPosition(pos.x, pos.y));

  const activeWinScale = await resolveWinScaleFactor(win, monitor);
  const targetScale = computeEffectivePhysicalScale({
    targetWinScale: activeWinScale,
    preMoveWinScale,
    devicePixelRatio: window.devicePixelRatio || 1,
    actualInnerWidth: preMoveInner?.width || 0,
    cssViewportWidth: preMoveViewport.width,
  });
  const targetPhysical = toPhysicalPaletteSize(logicalSize, targetScale);
  let appliedSize = await applyVerifiedPhysicalSize(win, targetPhysical);

  if (
    appliedSize.width !== initialPhysical.width ||
    appliedSize.height !== initialPhysical.height
  ) {
    const adjustedPos = computePalettePlacement(
      x,
      y,
      appliedSize.width,
      appliedSize.height,
      bounds,
      paletteOffset,
      EDGE_GAP,
    );
    if (adjustedPos.x !== pos.x || adjustedPos.y !== pos.y) {
      pos = adjustedPos;
      await win.setPosition(new PhysicalPosition(pos.x, pos.y));
    }
  }

  await win.show();
  await invoke("mark_palette_shown").catch((e) =>
    console.warn("mark_palette_shown:", e),
  );

  // Closed-loop check against the live visible WebView2 CSS viewport (catches
  // Windows Accessibility TextScaleFactor / custom DPR even on first show).
  const liveViewport = readCssViewport();
  const viewportCorrected = computeViewportShortfallPhysicalSize(
    logicalSize,
    liveViewport,
    appliedSize,
    window.devicePixelRatio || 1,
  );
  if (
    viewportCorrected.width > appliedSize.width ||
    viewportCorrected.height > appliedSize.height
  ) {
    const correctedPos = computePalettePlacement(
      x,
      y,
      viewportCorrected.width,
      viewportCorrected.height,
      bounds,
      paletteOffset,
      EDGE_GAP,
    );
    if (correctedPos.x !== pos.x || correctedPos.y !== pos.y) {
      pos = correctedPos;
      await win.setPosition(new PhysicalPosition(pos.x, pos.y));
    }
    appliedSize = await applyVerifiedPhysicalSize(win, viewportCorrected);
  }

  dlog(`palette shown x=${pos.x} y=${pos.y} w=${appliedSize.width} h=${appliedSize.height}`);
}

async function preparePaletteWindow() {
  const win = getCurrentWindow();
  let monitor = null;
  try {
    monitor = (await availableMonitors())[0] || null;
  } catch (e) {
    console.warn("prepare availableMonitors:", e);
  }
  const logicalSize = measurePaletteLogicalSize(
    document.querySelector(".topbar"),
    document.querySelector(".container"),
  );
  const winScale = await resolveWinScaleFactor(win, monitor);
  const actualInner = await win.innerSize().catch(() => null);
  const cssViewport = readCssViewport();
  const effectiveScale = computeEffectivePhysicalScale({
    targetWinScale: monitor?.scaleFactor || winScale,
    preMoveWinScale: winScale,
    devicePixelRatio: window.devicePixelRatio || 1,
    actualInnerWidth: actualInner?.width || 0,
    cssViewportWidth: cssViewport.width,
  });
  const targetPhysical = toPhysicalPaletteSize(logicalSize, effectiveScale);
  await applyVerifiedPhysicalSize(win, targetPhysical);
}

async function monitorForPoint(x, y) {
  try {
    const monitors = await availableMonitors();
    const containing = monitors.find((monitor) => {
      const bounds = monitorBounds(monitor);
      return x >= bounds.left && x < bounds.right && y >= bounds.top && y < bounds.bottom;
    });
    if (containing) return containing;

    return monitors
      .map((monitor) => ({ monitor, distance: distanceToMonitor(monitor, x, y) }))
      .sort((a, b) => a.distance - b.distance)[0]?.monitor || null;
  } catch (e) {
    console.warn("availableMonitors:", e);
    return null;
  }
}

function monitorBounds(monitor) {
  const area = monitor?.workArea || monitor;
  const hasFlatRect =
    Number.isFinite(area?.x) &&
    Number.isFinite(area?.y) &&
    Number.isFinite(area?.width) &&
    Number.isFinite(area?.height);
  const position = hasFlatRect ? { x: area.x, y: area.y } : (area?.position || { x: 0, y: 0 });
  const size = hasFlatRect
    ? { width: area.width, height: area.height }
    : (area?.size || { width: 1920, height: 1080 });
  return {
    left: position.x,
    top: position.y,
    right: position.x + size.width,
    bottom: position.y + size.height,
  };
}

function distanceToMonitor(monitor, x, y) {
  const bounds = monitorBounds(monitor);
  const cx = Math.max(bounds.left, Math.min(x, bounds.right));
  const cy = Math.max(bounds.top, Math.min(y, bounds.bottom));
  return (x - cx) ** 2 + (y - cy) ** 2;
}

async function bootstrap() {
  debugTrace = await invoke("debug_enabled").catch(() => false);
  renderWheel();
  slider.render(currentL);
  setColor(currentHex, { sync: false });
  setPaletteStatus("waitingCsp");
  await preparePaletteWindow().catch((e) => console.warn("preparePaletteWindow:", e));

  listen("connection-status", (evt) => {
    const { status } = evt.payload;
    if (status === "connected") {
      setPaletteStatus("connected");
      invoke("get_csp_color").catch(() => {});
    } else {
      setPaletteStatus("disconnected");
    }
  });

  listen("color-update", (evt) => {
    if (wheelPtrId !== null || sliderPtrId !== null) return;
    const { r, g, b, slot } = evt.payload;
    if (slot != null) currentSlot = slot;
    const hex = rgbToHex(r / 255, g / 255, b / 255);
    setColor(hex, { sync: true });
    renderWheel();
  });

  listen("show-palette", (evt) => {
    const { x, y, r, g, b, slot } = evt.payload;
    showPaletteAt(x, y, r, g, b, slot);
  });

  listen("palette-hidden", () => {
    dlog("palette-hidden");
  });

  listen("qr-scan-status", (evt) => {
    const { scanning, message } = evt.payload;
    if (scanning) {
      setPaletteStatus("scanning");
    } else if (message === "already connected") {
      setPaletteStatus("connected");
    } else if (message) {
      info.textContent = ` QR: ${message}`;
    }
  });

  listen("wheel-type-changed", (evt) => {
    swapWheel(evt.payload);
  });

  listen("csp-process-status", (evt) => {
    if (!evt.payload) setPaletteStatus("waitingLaunch");
  });

  // Apply persisted settings from Rust side.
  try {
    const settings = await invoke("get_settings");
    if (settings) {
      language = settings.language || "en";
      if (typeof settings.gamut_warning === "boolean") {
        gamutWarning = settings.gamut_warning;
      }
      if (settings.wheel_type) {
        swapWheel(settings.wheel_type);
      } else {
        applyGamutWarningState();
      }
      if (settings.palette_offset) {
        paletteOffset = settings.palette_offset;
      }
      setPaletteStatus("waitingCsp");
    }
  } catch (e) {
    console.warn("get_settings:", e);
  }

  listen("palette-offset-changed", (evt) => {
    paletteOffset = evt.payload;
  });

  listen("gamut-warning-changed", (evt) => {
    if (typeof evt.payload === "boolean") {
      gamutWarning = evt.payload;
      applyGamutWarningState();
    }
  });

  listen("settings-changed", (evt) => {
    const settings = evt.payload || {};
    language = settings.language || language;
    if (settings.palette_offset) paletteOffset = settings.palette_offset;
    if (typeof settings.gamut_warning === "boolean") {
      gamutWarning = settings.gamut_warning;
    }
    applyGamutWarningState();
    refreshPaletteInfo();
  });

  listen("language-changed", (evt) => {
    language = evt.payload || "en";
    applyGamutWarningState();
    refreshPaletteInfo();
  });

  try {
    const ok = await invoke("try_reconnect_session");
    if (!ok) {
      // If CSP isn't running yet, let the watcher drive the retry — don't
      // kick a scan (which would just log "skipped").
      setPaletteStatus("waitingLaunch");
      invoke("start_qr_scan").catch((e) => console.warn("start_qr_scan:", e));
    }
  } catch (e) {
    console.warn("try_reconnect_session:", e);
  }
}

// Clamp a (possibly outside-the-canvas) point to the wheel's rim so drags off
// the edge keep picking max-chroma colors at the pointed angle instead of
// freezing at the last on-canvas position.
function clampToWheel(x, y) {
  if (typeof wheel.clampPoint === "function") return wheel.clampPoint(x, y);
  const cx = WHEEL_RADIUS, cy = WHEEL_RADIUS;
  const dx = x - cx, dy = y - cy;
  const dist = Math.hypot(dx, dy);
  const maxR = WHEEL_RADIUS - 1.5;
  if (dist <= maxR) return [x, y];
  const k = maxR / dist;
  return [cx + dx * k, cy + dy * k];
}

function paletteText(key) {
  const zh = language === "zh-TW";
  const text = {
    waitingCsp: zh ? " 等待 CSP…" : " Waiting for CSP…",
    connected: zh ? " 已連線。" : " Connected.",
    disconnected: zh ? " 已中斷。" : " Disconnected.",
    scanning: zh ? " 正在掃描 CSP QR code…" : " Scanning for CSP QR code…",
    waitingLaunch: zh ? " 等待 Clip Studio Paint 啟動…" : " Waiting for CSP to launch…",
  };
  return text[key] || text.waitingCsp;
}

// Wheel interaction (pointer capture keeps mousemove flowing when dragging
// outside the canvas, which fixes the color/cursor desync). Handlers bind to
// the canvas element (stable) but always go through the live `wheel` ref so
// they keep working after a wheel-type swap.
let wheelPtrId = null;
wheelCanvas.addEventListener("pointerdown", (e) => {
  wheelCanvas.setPointerCapture(e.pointerId);
  wheelPtrId = e.pointerId;
  const [px, py] = clampToWheel(e.offsetX, e.offsetY);
  const hex = wheel.pickAt(px, py);
  if (hex) { setColor(hex, { sync: false, markerAt: [px, py] }); sendColorNow(hex); }
});
wheelCanvas.addEventListener("pointermove", (e) => {
  if (wheelPtrId !== e.pointerId) return;
  const [px, py] = clampToWheel(e.offsetX, e.offsetY);
  const hex = wheel.pickAt(px, py);
  if (hex) { setColor(hex, { sync: false, markerAt: [px, py] }); sendColorThrottled(hex); }
});
function endWheelDrag() {
  if (wheelPtrId === null) return;
  try { wheelCanvas.releasePointerCapture(wheelPtrId); } catch {}
  wheelPtrId = null;
  sendColorNow(currentHex);
}
wheelCanvas.addEventListener("pointerup", endWheelDrag);
wheelCanvas.addEventListener("pointercancel", endWheelDrag);

// Slider interaction (pointer capture too).
let sliderPtrId = null;
slider.canvas.addEventListener("pointerdown", (e) => {
  slider.canvas.setPointerCapture(e.pointerId);
  sliderPtrId = e.pointerId;
  sendColorNow(setLightness(slider.pickL(e.offsetY)));
});
slider.canvas.addEventListener("pointermove", (e) => {
  if (sliderPtrId !== e.pointerId) return;
  sendColorThrottled(setLightness(slider.pickL(e.offsetY)));
});
function endSliderDrag() {
  if (sliderPtrId === null) return;
  try { slider.canvas.releasePointerCapture(sliderPtrId); } catch {}
  sliderPtrId = null;
  sendColorNow(currentHex);
}
slider.canvas.addEventListener("pointerup", endSliderDrag);
slider.canvas.addEventListener("pointercancel", endSliderDrag);

// Gamut toggle
gamutBtn.addEventListener("click", () => {
  if (!wheelSupportsGamutWarning()) return;
  gamutWarning = !gamutWarning;
  applyGamutWarningState();
  invoke("set_gamut_warning", { enabled: gamutWarning }).catch((e) =>
    console.warn("set_gamut_warning:", e),
  );
});

// Prevent accidental Ctrl+wheel zoom gestures on the fixed-layout popup.
window.addEventListener(
  "wheel",
  (e) => {
    if (e.ctrlKey) e.preventDefault();
  },
  { passive: false },
);

bootstrap();
window.__luma = { wheel, slider, setColor, setLightness, invoke };
