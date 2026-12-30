export const MIN_PALETTE_W = 340;
export const MIN_PALETTE_H = 324;

function elementHeight(el) {
  return Math.max(
    el?.scrollHeight || 0,
    el?.offsetHeight || 0,
    el?.getBoundingClientRect?.().height || 0,
  );
}

export function measurePaletteLogicalSize(topbar, container) {
  const width = Math.max(
    MIN_PALETTE_W,
    Math.ceil(topbar?.scrollWidth || 0),
    Math.ceil(container?.scrollWidth || 0),
  );
  const height = Math.max(
    MIN_PALETTE_H,
    Math.ceil(elementHeight(topbar) + elementHeight(container)),
  );
  return { width, height };
}

export function computeEffectivePhysicalScale({
  targetWinScale = 1,
  preMoveWinScale = targetWinScale,
  devicePixelRatio = 1,
  actualInnerWidth = 0,
  cssViewportWidth = 0,
} = {}) {
  const winScale =
    Number.isFinite(targetWinScale) && targetWinScale > 0 ? targetWinScale : 1;
  const baseWinScale =
    Number.isFinite(preMoveWinScale) && preMoveWinScale > 0
      ? preMoveWinScale
      : winScale;
  const dpr =
    Number.isFinite(devicePixelRatio) && devicePixelRatio > 0
      ? devicePixelRatio
      : baseWinScale;

  // Captures any extra Chromium/WebView2 scale on top of Win32 monitor DPI,
  // such as Windows 11 Accessibility Text Size (e.g. 110% -> 1.10x while Win32 DPI is 1.00x).
  const measuredCssScale =
    actualInnerWidth > 0 && cssViewportWidth > 0
      ? actualInnerWidth / cssViewportWidth
      : 0;
  const preMoveCssScale = Math.max(dpr, measuredCssScale);
  const webviewMultiplier =
    preMoveCssScale > 0 ? Math.max(1, preMoveCssScale / baseWinScale) : 1;

  return winScale * webviewMultiplier;
}

function ceilScaled(px, scale) {
  return Math.ceil(Math.round(px * scale * 1e6) / 1e6);
}

export function toPhysicalPaletteSize(logicalSize, scaleFactor = 1) {
  const scale = Number.isFinite(scaleFactor) && scaleFactor > 0 ? scaleFactor : 1;
  return {
    width: ceilScaled(logicalSize.width, scale),
    height: ceilScaled(logicalSize.height, scale),
  };
}

export function compensateOuterPhysicalSize(
  targetInner,
  actualInner,
  requestedOuter = targetInner,
) {
  if (!actualInner || !(actualInner.width > 0) || !(actualInner.height > 0)) {
    return { width: requestedOuter.width, height: requestedOuter.height };
  }
  const missingW = Math.max(0, targetInner.width - actualInner.width);
  const missingH = Math.max(0, targetInner.height - actualInner.height);
  return {
    width: requestedOuter.width + missingW,
    height: requestedOuter.height + missingH,
  };
}

export function computeViewportShortfallPhysicalSize(
  logicalSize,
  cssViewport,
  appliedPhysical,
  devicePixelRatio = 1,
) {
  const vpW = cssViewport?.width || 0;
  const vpH = cssViewport?.height || 0;
  if (!(vpW > 0) || !(vpH > 0)) {
    return { width: appliedPhysical.width, height: appliedPhysical.height };
  }
  // Allow tiny subpixel float tolerance (0.5 CSS px) before triggering expansion.
  if (vpW >= logicalSize.width - 0.5 && vpH >= logicalSize.height - 0.5) {
    return { width: appliedPhysical.width, height: appliedPhysical.height };
  }
  const baseDpr =
    Number.isFinite(devicePixelRatio) && devicePixelRatio > 0
      ? devicePixelRatio
      : 1;
  const liveScaleX = Math.max(baseDpr, appliedPhysical.width / vpW);
  const liveScaleY = Math.max(baseDpr, appliedPhysical.height / vpH);
  return {
    width: Math.max(
      appliedPhysical.width,
      ceilScaled(logicalSize.width, liveScaleX),
    ),
    height: Math.max(
      appliedPhysical.height,
      ceilScaled(logicalSize.height, liveScaleY),
    ),
  };
}

export function clampWindowAxis(pos, size, min, max) {
  if (size >= max - min) return min;
  return Math.max(min, Math.min(pos, max - size));
}

export function computePalettePlacement(
  x,
  y,
  pw,
  ph,
  bounds,
  paletteOffset = "bottom-right",
  edgeGap = 30,
) {
  let wx;
  let wy;
  switch (paletteOffset) {
    case "bottom-left":
      wx = x - pw - edgeGap;
      wy = y + edgeGap;
      break;
    case "top-right":
      wx = x + edgeGap;
      wy = y - ph - edgeGap;
      break;
    case "top-left":
      wx = x - pw - edgeGap;
      wy = y - ph - edgeGap;
      break;
    case "center":
      wx = x - Math.round(pw / 2);
      wy = y - Math.round(ph / 2);
      break;
    case "bottom-right":
    default:
      wx = x + edgeGap;
      wy = y + edgeGap;
      break;
  }

  // Flip to the opposite side if we'd spill off the monitor the cursor is on.
  if (wx + pw > bounds.right) wx = x - pw - edgeGap;
  if (wx < bounds.left) wx = x + edgeGap;
  if (wy + ph > bounds.bottom) wy = y - ph - edgeGap;
  if (wy < bounds.top) wy = y + edgeGap;

  wx = clampWindowAxis(wx, pw, bounds.left, bounds.right);
  wy = clampWindowAxis(wy, ph, bounds.top, bounds.bottom);

  return { x: wx, y: wy };
}
