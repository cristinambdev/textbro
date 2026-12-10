// Page-start marks follow A4 fragmentation, not a raw slice of the column.
// An unbreakable question moves wholly onto the next page. A heading that
// would otherwise sit alone at the bottom moves with it when both still fit.
// Affects: frontend/src/utils/printPageBreaks.ts and
// frontend/src/components/WorksheetPreview.tsx (.page-break-mark).

import { describe, expect, it } from "vitest";
import {
  measureSheetPageBreaks,
  pageStartOffsets,
  type FlowFragment,
} from "../utils/printPageBreaks";

// --- Helpers ---

// @param top Distance from the content origin.
// @param bottom Bottom of the box.
// @param flags Unbreakable and keep-with-next, both off unless set.
// @returns One fragment for pageStartOffsets.
function box(
  top: number,
  bottom: number,
  flags: { unbreakable?: boolean; keepWithNext?: boolean } = {},
): FlowFragment {
  return {
    top,
    bottom,
    unbreakable: flags.unbreakable ?? false,
    keepWithNext: flags.keepWithNext ?? false,
  };
}

// @param top Viewport top.
// @param bottom Viewport bottom.
// @returns A DOMRect-like box jsdom will not compute on its own.
function rect(top: number, bottom: number): DOMRect {
  return {
    top,
    bottom,
    left: 0,
    right: 700,
    width: 700,
    height: bottom - top,
    x: 0,
    y: top,
    toJSON() {
      return {};
    },
  };
}

//*******************************************************************************
// --- Pagination ---

describe("pageStartOffsets", () => {
  it("draws nothing when the column fits on one page", () => {
    expect(pageStartOffsets([box(0, 40)], 100)).toEqual([]);
  });

  it("cuts a splittable paragraph at the page edge", () => {
    expect(pageStartOffsets([box(0, 250)], 100)).toEqual([100, 200]);
  });

  it("moves a question that would be sliced onto the next page", () => {
    expect(
      pageStartOffsets(
        [box(0, 80), box(90, 140, { unbreakable: true })],
        100,
      ),
    ).toEqual([90]);
  });

  it("slices a box that is taller than a page even when it prefers to stay whole", () => {
    expect(pageStartOffsets([box(0, 250, { unbreakable: true })], 100)).toEqual([100, 200]);
  });

  it("keeps a heading with the question that starts the next page", () => {
    expect(
      pageStartOffsets(
        [
          box(80, 95, { unbreakable: true, keepWithNext: true }),
          box(100, 150, { unbreakable: true }),
        ],
        100,
      ),
    ).toEqual([80]);
  });

  it("leaves a heading in place when a paragraph still fills the bottom of the page", () => {
    expect(
      pageStartOffsets(
        [
          box(0, 20, { unbreakable: true, keepWithNext: true }),
          box(24, 90),
          box(100, 160, { unbreakable: true }),
        ],
        100,
      ),
    ).toEqual([100]);
  });

  it("does not pull a heading when it and the next box cannot share a page", () => {
    expect(
      pageStartOffsets(
        [
          box(70, 90, { unbreakable: true, keepWithNext: true }),
          box(92, 190, { unbreakable: true }),
        ],
        100,
      ),
    ).toEqual([92]);
  });

  it("pulls a stacked pair of headings with the block under them", () => {
    expect(
      pageStartOffsets(
        [
          box(50, 70, { unbreakable: true, keepWithNext: true }),
          box(74, 90, { unbreakable: true, keepWithNext: true }),
          box(94, 150, { unbreakable: true }),
        ],
        100,
      ),
    ).toEqual([50]);
  });
});

//*******************************************************************************
// --- Measuring a sheet ---

describe("measureSheetPageBreaks", () => {
  it("returns nothing when the preview is narrower than the printed column", () => {
    const sheet = document.createElement("article");
    document.body.appendChild(sheet);
    Object.defineProperty(sheet, "clientWidth", { value: 200 });
    expect(measureSheetPageBreaks(sheet)).toEqual([]);
    sheet.remove();
  });

  it("places the next page one printable A4 height below the content origin", () => {
    const sheet = document.createElement("article");
    sheet.style.padding = "10px 0 0";
    sheet.style.border = "0";
    const block = document.createElement("p");
    sheet.appendChild(block);
    document.body.appendChild(sheet);
    Object.defineProperty(sheet, "clientWidth", { value: 800 });
    sheet.getBoundingClientRect = () => rect(0, 4000);
    block.getBoundingClientRect = () => rect(10, 2510);

    const pageHeight = 269 * (96 / 25.4);
    const marks = measureSheetPageBreaks(sheet);

    expect(marks.map((mark) => mark.page)).toEqual([2, 3]);
    expect(marks[0].topPx).toBeCloseTo(10 + pageHeight, 0);
    expect(marks[1].topPx).toBeCloseTo(10 + pageHeight * 2, 0);
    sheet.remove();
  });
});
