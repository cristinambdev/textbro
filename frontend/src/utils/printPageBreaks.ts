// Screen guides for where each following A4 page starts on the worksheet preview.
//
// Print paginates the sheet (@page A4, 14mm margin in index.css) and keeps
// glossary entries, chunks, questions, pictures, and blockquotes in one piece
// when they fit. The Ordlista itself may split between words. The preview is
// one continuous column, so this module
// measures that column and returns the y positions where the browser will
// start the next page. The marks are screen-only; .no-print hides them on paper.
//
// The side padding of .worksheet-sheet matches the 14mm page margin so the
// measured column wraps like the PDF. A squeezed preview is narrower than
// that column, and its marks would lie: measureSheetPageBreaks then returns
// nothing instead of a wrong line.
// Affects: frontend/src/components/WorksheetPreview.tsx (draws the marks) and
// frontend/src/index.css (.worksheet-sheet padding, .page-break-mark, @page).

// --- Page geometry ---

/** A4 long side, in millimetres. Matches `size: A4` in index.css. */
const A4_HEIGHT_MM = 297;

/** `@page` margin. The preview's side padding uses the same value. */
const PAGE_MARGIN_MM = 14;

/** Printable content height: A4 minus the top and bottom page margins. */
const PRINT_PAGE_CONTENT_MM = A4_HEIGHT_MM - PAGE_MARGIN_MM * 2;

/** Printable content width: A4 minus the left and right page margins. */
const PRINT_PAGE_CONTENT_WIDTH_MM = 210 - PAGE_MARGIN_MM * 2;

/**
 * Selectors that `@media print` marks `break-inside: avoid`.
 * A box taller than one page still splits, because the browser does too.
 * Affects: the matching rules in frontend/src/index.css.
 */
const AVOID_BREAK_SELECTOR = [
  ".glossary-item",
  ".chunk-block",
  ".question-item",
  ".worksheet-inline-gallery",
  ".worksheet-section-gallery",
  ".worksheet-figure",
  "blockquote",
].join(", ");

/** How far a heading may sit above the next box and still count as attached to it. */
const HEADING_GAP_PX = 48;

/** Sub-pixel noise from layout rounding. */
const EPS = 0.5;

/** A runaway sheet should still stop. Forty pages is far past a normal elevblad. */
const MAX_PAGES = 40;

let cachedPxPerMm: number | null = null;

// --- Types ---

/** One box in the preview column, measured from the top of the sheet's content. */
export interface FlowFragment {
  top: number;
  bottom: number;
  /** Print keeps this box whole when it fits on an empty page. */
  unbreakable: boolean;
  /** Heading: don't leave it as the last thing above a page break. */
  keepWithNext: boolean;
}

/** A screen-only mark. `topPx` is from the sheet's top padding edge (CSS `top`). */
export interface PageBreakMark {
  topPx: number;
  /** 2 for the first line, then 3, and so on. Page 1 has no mark. */
  page: number;
}

// --- Unit conversion ---

// CSS millimetres, in the same pixels the sheet is laid out with.
// A hidden probe is used so browser zoom matches the column. jsdom reports
// a zero probe; the CSS reference pixel (96dpi) is the fallback.
// @returns Pixels that correspond to one CSS millimetre.
function pxPerMm(): number {
  if (cachedPxPerMm !== null) return cachedPxPerMm;
  if (typeof document === "undefined") {
    cachedPxPerMm = 96 / 25.4;
    return cachedPxPerMm;
  }
  const probe = document.createElement("div");
  probe.style.cssText = "position:absolute;visibility:hidden;width:100mm;height:0;pointer-events:none";
  document.body.appendChild(probe);
  const width = probe.getBoundingClientRect().width;
  probe.remove();
  cachedPxPerMm = width > 0 ? width / 100 : 96 / 25.4;
  return cachedPxPerMm;
}

//*******************************************************************************
// Used values from getComputedStyle are pixels in browsers. jsdom may still
// hand back the authored millimetre, so both units are accepted.
// @param value A computed or specified CSS length.
// @returns The length in pixels.
function cssPx(value: string): number {
  const amount = Number.parseFloat(value);
  if (Number.isNaN(amount)) return 0;
  if (value.trim().endsWith("mm")) return amount * pxPerMm();
  return amount;
}

//*******************************************************************************
// --- Pagination ---

// Where each page after the first begins, in the same coordinate space as
// the fragments. An unbreakable box that does not fit in the space left
// moves wholly onto the next page. A box taller than a page is cut at the
// page edge. A heading sitting immediately above that cut moves with the
// following box when the two still fit on one page.
// @param fragments Boxes in the content column. Order does not matter.
// @param pageHeight Printable page height in the same unit as the fragments.
// @returns Offsets where page 2, page 3, … start. Empty when everything fits.
export function pageStartOffsets(fragments: readonly FlowFragment[], pageHeight: number): number[] {
  if (pageHeight <= 0 || fragments.length === 0) return [];
  const ordered = [...fragments].sort((a, b) => a.top - b.top || a.bottom - b.bottom);
  const contentBottom = ordered.reduce((max, fragment) => Math.max(max, fragment.bottom), 0);
  const starts: number[] = [];
  let pageStart = 0;

  while (pageStart + pageHeight < contentBottom - EPS && starts.length < MAX_PAGES) {
    const pageEnd = pageStart + pageHeight;
    let nextStart = pageEnd;

    for (const fragment of ordered) {
      if (fragment.bottom <= pageStart + EPS) continue;
      if (fragment.top >= pageEnd - EPS) break;
      if (fragment.bottom <= pageEnd + EPS) continue;
      const height = fragment.bottom - fragment.top;
      if (fragment.unbreakable && height <= pageHeight + EPS && fragment.top > pageStart + EPS) {
        nextStart = fragment.top;
      }
      break;
    }

    if (nextStart <= pageStart + EPS) nextStart = pageStart + pageHeight;
    nextStart = pullStrandedHeadings(ordered, pageStart, nextStart, pageHeight);
    if (nextStart <= pageStart + EPS) nextStart = pageStart + pageHeight;
    starts.push(nextStart);
    pageStart = nextStart;
  }

  return starts;
}

//*******************************************************************************
// `break-after: avoid` on headings. Only a heading that is the last box
// still on this page moves, and only when it and the following unbreakable
// box fit together. Pulling a heading that cannot fit with that box would
// push the box again and never advance.
// @param ordered Fragments sorted by top.
// @param pageStart Top of the page currently being filled.
// @param nextStart Candidate top of the following page.
// @param pageHeight Printable page height.
// @returns The adjusted top of the following page.
function pullStrandedHeadings(
  ordered: readonly FlowFragment[],
  pageStart: number,
  nextStart: number,
  pageHeight: number,
): number {
  let tail: FlowFragment | null = null;
  for (const fragment of ordered) {
    if (fragment.top >= nextStart - EPS) continue;
    if (fragment.bottom <= pageStart + EPS) continue;
    if (!tail || fragment.bottom > tail.bottom) tail = fragment;
  }
  // A box that crosses the cut is real content on this page. The heading above it stays.
  if (!tail || tail.bottom > nextStart + EPS || !tail.keepWithNext) return nextStart;

  const follower = ordered.find((fragment) => fragment.top >= nextStart - EPS && fragment.bottom > nextStart + EPS);
  let start = nextStart;
  let cursor: FlowFragment | null = tail;
  while (cursor && cursor.keepWithNext && cursor.top > pageStart + EPS) {
    const headingHeight = nextStart - cursor.top;
    const followerFits =
      !follower ||
      !follower.unbreakable ||
      follower.bottom - follower.top > pageHeight + EPS ||
      follower.bottom - cursor.top <= pageHeight + EPS;
    if (headingHeight >= pageHeight || !followerFits) break;
    start = cursor.top;
    cursor = headingAbove(ordered, cursor);
  }
  return start;
}

//*******************************************************************************
// The heading directly above `cursor`, close enough that the gap is only margin.
// @param ordered Fragments sorted by top.
// @param cursor Heading already chosen to move.
// @returns The previous heading, or null when the chain stops.
function headingAbove(ordered: readonly FlowFragment[], cursor: FlowFragment): FlowFragment | null {
  let previous: FlowFragment | null = null;
  for (const fragment of ordered) {
    if (fragment === cursor) continue;
    if (fragment.bottom > cursor.top + EPS) continue;
    if (fragment.top >= cursor.top) continue;
    if (cursor.top - fragment.bottom > HEADING_GAP_PX) continue;
    if (!fragment.keepWithNext) continue;
    if (!previous || fragment.bottom > previous.bottom) previous = fragment;
  }
  return previous;
}

//*******************************************************************************
// --- Measuring the sheet ---

// Skip teacher chrome. Those nodes are `display: none` in print, so they
// must not become their own fragments. Absolute controls (the resize grip)
// are out of the column too.
// @param el Element inside the sheet.
// @returns True when the element is not part of the printed column.
function isSkipped(el: HTMLElement): boolean {
  if (el.classList.contains("no-print") || el.classList.contains("page-break-mark")) return true;
  const style = getComputedStyle(el);
  if (style.display === "none" || style.visibility === "hidden") return true;
  return style.position === "absolute" || style.position === "fixed";
}

//*******************************************************************************
// A `display: contents` slot (the beside-text picture) has no box, but its
// children do. Inline runs stay inside the parent box.
// @param el Element that might contain further printed boxes.
// @returns True when pagination should walk this child.
function isEnteredChild(el: Element): el is HTMLElement {
  if (!(el instanceof HTMLElement) || isSkipped(el)) return false;
  const display = getComputedStyle(el).display;
  return display !== "none" && display !== "inline";
}

//*******************************************************************************
// Walk the sheet. A short `break-inside: avoid` box is one fragment. A box
// taller than the page is opened so a question or picture inside it can
// still land on a page boundary instead of being sliced at a fixed height.
// @param sheet The `.worksheet-sheet` article.
// @param contentOrigin Viewport y of the first content pixel (below padding).
// @param pageHeightPx Printable page height in pixels.
// @returns Fragments whose coordinates start at 0 for the first content pixel.
export function collectFlowFragments(
  sheet: HTMLElement,
  contentOrigin: number,
  pageHeightPx: number,
): FlowFragment[] {
  const fragments: FlowFragment[] = [];

  // @param el Current node. Children of a recorded unbreakable box are not visited.
  function visit(el: HTMLElement): void {
    if (isSkipped(el)) return;
    const style = getComputedStyle(el);
    if (style.display === "contents") {
      for (const child of el.children) {
        if (child instanceof HTMLElement) visit(child);
      }
      return;
    }

    const rect = el.getBoundingClientRect();
    if (rect.height < 1) return;
    const fragment: FlowFragment = {
      top: rect.top - contentOrigin,
      bottom: rect.bottom - contentOrigin,
      unbreakable: false,
      keepWithNext: false,
    };
    const heading = /^H[1-6]$/.test(el.tagName);
    if (heading) {
      fragment.unbreakable = true;
      fragment.keepWithNext = true;
      fragments.push(fragment);
      return;
    }

    const avoidsBreak = el.matches(AVOID_BREAK_SELECTOR);
    if (avoidsBreak && rect.height <= pageHeightPx + EPS) {
      fragment.unbreakable = true;
      fragments.push(fragment);
      return;
    }

    const children = [...el.children].filter(isEnteredChild);
    if (children.length === 0) {
      fragments.push(fragment);
      return;
    }
    for (const child of children) visit(child);
  }

  for (const child of sheet.children) {
    if (child instanceof HTMLElement) visit(child);
  }
  return fragments;
}

//*******************************************************************************
// @param sheet The preview article. Ignored when it is narrower than the printed column.
// @returns One mark per page after the first. Empty when the sheet fits, or when
// the on-screen column is not the A4 column (a narrow window).
export function measureSheetPageBreaks(sheet: HTMLElement): PageBreakMark[] {
  if (sheet.clientWidth <= 0) return [];
  const style = getComputedStyle(sheet);
  const padLeft = cssPx(style.paddingLeft);
  const padRight = cssPx(style.paddingRight);
  const contentWidth = sheet.clientWidth - padLeft - padRight;
  const printWidth = PRINT_PAGE_CONTENT_WIDTH_MM * pxPerMm();
  // A phone-width preview wraps earlier than A4. A line there would not be the printed page.
  if (contentWidth < printWidth - 4) return [];

  const padTop = cssPx(style.paddingTop);
  const borderTop = cssPx(style.borderTopWidth);
  const contentOrigin = sheet.getBoundingClientRect().top + borderTop + padTop;
  const pageHeightPx = PRINT_PAGE_CONTENT_MM * pxPerMm();
  const offsets = pageStartOffsets(collectFlowFragments(sheet, contentOrigin, pageHeightPx), pageHeightPx);
  // CSS `top` is measured from the padding edge, which already sits inside the border.
  return offsets.map((offset, index) => ({
    topPx: padTop + offset,
    page: index + 2,
  }));
}

//*******************************************************************************
// ResizeObserver fires for sub-pixel changes that do not move a page edge.
// @param current Marks already on screen.
// @param next Marks just measured.
// @returns True when React can keep the current array.
export function samePageMarks(current: readonly PageBreakMark[], next: readonly PageBreakMark[]): boolean {
  if (current.length !== next.length) return false;
  return current.every(
    (mark, index) => mark.page === next[index].page && Math.abs(mark.topPx - next[index].topPx) < EPS,
  );
}
