import test from "node:test";
import assert from "node:assert/strict";

import {
  MIN_PALETTE_H,
  MIN_PALETTE_W,
  compensateOuterPhysicalSize,
  computeEffectivePhysicalScale,
  computePalettePlacement,
  computeViewportShortfallPhysicalSize,
  measurePaletteLogicalSize,
  toPhysicalPaletteSize,
} from "../src/palette-layout.js";

function element({ width, height }) {
  return {
    scrollWidth: width,
    scrollHeight: height,
    getBoundingClientRect: () => ({ height }),
  };
}

test("intrinsic palette size defaults to safe 340x324 minimum in an oversized viewport", () => {
  const oversizedViewport = { scrollWidth: 380, scrollHeight: 360 };
  const topbar = element({ width: MIN_PALETTE_W, height: 32 });
  const container = element({ width: 336, height: 288 });

  const size = measurePaletteLogicalSize(topbar, container, oversizedViewport);

  assert.equal(MIN_PALETTE_H, 324);
  assert.deepEqual(size, { width: 340, height: 324 });
});

test("intrinsic content can grow beyond the minimum palette size", () => {
  const topbar = element({ width: 365, height: 36 });
  const container = element({ width: 350, height: 300 });

  assert.deepEqual(measurePaletteLogicalSize(topbar, container), {
    width: 365,
    height: 336,
  });
});

test("toPhysicalPaletteSize scales up with ceil for fractional Windows DPI", () => {
  assert.deepEqual(toPhysicalPaletteSize({ width: 340, height: 324 }, 1.1), {
    width: 374,
    height: 357,
  });
  assert.deepEqual(toPhysicalPaletteSize({ width: 340, height: 324 }, 1.25), {
    width: 425,
    height: 405,
  });
  assert.deepEqual(toPhysicalPaletteSize({ width: 340, height: 324 }, 1.5), {
    width: 510,
    height: 486,
  });
});

test("computeEffectivePhysicalScale captures 1.10x WebView2 scale when Win32 scaleFactor is 1.0", () => {
  const scale = computeEffectivePhysicalScale({
    targetWinScale: 1.0,
    preMoveWinScale: 1.0,
    devicePixelRatio: 1.1,
    actualInnerWidth: 340,
    cssViewportWidth: 340 / 1.1,
  });
  assert.ok(Math.abs(scale - 1.1) < 1e-6);
  assert.deepEqual(toPhysicalPaletteSize({ width: 340, height: 324 }, scale), {
    width: 374,
    height: 357,
  });

  // Moving from a 1.5x monitor to a 1.0x monitor without extra WebView zoom stays 1.0x
  const crossMonitorNormal = computeEffectivePhysicalScale({
    targetWinScale: 1.0,
    preMoveWinScale: 1.5,
    devicePixelRatio: 1.5,
    actualInnerWidth: 510,
    cssViewportWidth: 340,
  });
  assert.ok(Math.abs(crossMonitorNormal - 1.0) < 1e-6);
});

test("computeViewportShortfallPhysicalSize expands 340x324 window to 374x357 when CSS viewport is 309x295", () => {
  const expanded = computeViewportShortfallPhysicalSize(
    { width: 340, height: 324 },
    { width: 340 / 1.1, height: 324 / 1.1 },
    { width: 340, height: 324 },
    1.1,
  );
  assert.deepEqual(expanded, { width: 374, height: 357 });

  // No-op when CSS viewport already fits logicalSize
  assert.deepEqual(
    computeViewportShortfallPhysicalSize(
      { width: 340, height: 324 },
      { width: 340, height: 324 },
      { width: 374, height: 357 },
      1.1,
    ),
    { width: 374, height: 357 },
  );
});

test("compensateOuterPhysicalSize adds shortfall when Win32 innerSize is smaller than target", () => {
  assert.deepEqual(
    compensateOuterPhysicalSize(
      { width: 510, height: 486 },
      { width: 508, height: 478 },
    ),
    { width: 512, height: 494 },
  );
  assert.deepEqual(
    compensateOuterPhysicalSize(
      { width: 510, height: 486 },
      { width: 510, height: 486 },
    ),
    { width: 510, height: 486 },
  );
  assert.deepEqual(
    compensateOuterPhysicalSize({ width: 510, height: 486 }, null),
    { width: 510, height: 486 },
  );
});

test("computePalettePlacement flips above cursor when 150% DPI height would overflow monitor bottom", () => {
  const bounds = { left: 0, top: 0, right: 2560, bottom: 1400 };
  const size150 = toPhysicalPaletteSize({ width: 340, height: 324 }, 1.5);
  const pos = computePalettePlacement(
    1200,
    1000,
    size150.width,
    size150.height,
    bounds,
    "bottom-right",
    30,
  );

  // 1000 + 30 + 486 = 1516 > 1400, so it flips above cursor: 1000 - 486 - 30 = 484
  assert.deepEqual(pos, { x: 1230, y: 484 });
});
