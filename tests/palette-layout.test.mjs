import test from "node:test";
import assert from "node:assert/strict";

import {
  MIN_PALETTE_H,
  MIN_PALETTE_W,
  compensateOuterPhysicalSize,
  computePalettePlacement,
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
  const container = element({ width: 324, height: 288 });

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
  assert.deepEqual(toPhysicalPaletteSize({ width: 340, height: 324 }, 1.25), {
    width: 425,
    height: 405,
  });
  assert.deepEqual(toPhysicalPaletteSize({ width: 340, height: 324 }, 1.5), {
    width: 510,
    height: 486,
  });
  assert.deepEqual(toPhysicalPaletteSize({ width: 341, height: 325 }, 1.25), {
    width: 427,
    height: 407,
  });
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
