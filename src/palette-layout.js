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

export function toPhysicalPaletteSize(logicalSize, scaleFactor = 1) {
  const scale = Number.isFinite(scaleFactor) && scaleFactor > 0 ? scaleFactor : 1;
  return {
    width: Math.ceil(logicalSize.width * scale),
    height: Math.ceil(logicalSize.height * scale),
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
