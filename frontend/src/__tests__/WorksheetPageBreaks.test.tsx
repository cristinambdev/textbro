// The preview labels the first line of each printed page after page 1.
// The mark is teacher chrome: it carries the Swedish page number and the
// no-print class so "Skriv ut / Spara PDF" does not put it on the paper.
// Affects: frontend/src/components/WorksheetPreview.tsx and
// frontend/src/index.css (.page-break-mark).

import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { AdaptationResponse } from "../types/textbro";
import { WorksheetPreview } from "../components/WorksheetPreview";

vi.mock("../utils/printPageBreaks", async () => {
  const actual = await vi.importActual<typeof import("../utils/printPageBreaks")>(
    "../utils/printPageBreaks",
  );
  return {
    ...actual,
    measureSheetPageBreaks: () => [{ topPx: 480, page: 2 }],
  };
});

// Empty scaffolds. This case only checks the page mark, not the body.
// @returns A sheet the preview can mount.
function worksheet(): AdaptationResponse {
  return {
    adapted_title: "Vattnets kretslopp",
    adapted_text: "Solen värmer havet.",
    chunks: [],
    glossary: [],
    questions: [],
  };
}

//*******************************************************************************

describe("WorksheetPreview page marks", () => {
  it("labels where the next printed page starts and stays off the paper", () => {
    render(<WorksheetPreview worksheet={worksheet()} subject="SO / NO" />);

    const label = screen.getByText("Sida 2");
    const mark = label.closest(".page-break-mark");

    expect(mark).toHaveClass("no-print");
    expect(mark).toHaveStyle({ top: "480px" });
    expect(mark).toHaveAttribute("aria-hidden", "true");
  });
});
