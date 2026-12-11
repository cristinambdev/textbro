// Behavioral tests for the printable sheet's three text modes.
// Each case passes a structured AdaptationResponse. simplified must turn a
// "# " line into a heading and show the glossary and sentence starter;
// chunked must show "Del 1" with inline Kontrollfrågor; original with empty
// scaffolds must show only the source passage.
// The header case checks that the subject name sits above Namn, Klass, and Datum.
// Affects: frontend/src/components/WorksheetPreview.tsx,
// frontend/src/index.css (.sheet-header, .sheet-meta), and
// frontend/src/utils/worksheetHtml.ts (heading marks and reading blocks).

import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { AdaptationResponse } from "../types/textbro";
import { WorksheetPreview } from "../components/WorksheetPreview";

// --- Fixtures ---

// Empty scaffolds are the default so a mode only fills what it should show.
// @param overrides Fields this mode actually populates.
// @returns A full AdaptationResponse the preview can render.
function worksheet(overrides: Partial<AdaptationResponse> = {}): AdaptationResponse {
  return {
    adapted_title: "Vattnets kretslopp",
    adapted_text: null,
    chunks: [],
    glossary: [],
    questions: [],
    ...overrides,
  };
}

//*******************************************************************************

// The subject is header chrome. The assertions below are about the body.
// @param sheet Worksheet for one text mode.
function renderSheet(sheet: AdaptationResponse): void {
  render(<WorksheetPreview worksheet={sheet} subject="SO / NO" />);
}

//*******************************************************************************
// --- Tests ---

describe("WorksheetPreview", () => {
  // Each toolbar action keeps its Swedish name. The icon is decorative.
  it("shows a stroke icon on each toolbar button", () => {
    renderSheet(worksheet());

    for (const name of ["Redigera", "Kopiera text", "Ta bort", "Skriv ut / Spara PDF"]) {
      const button = screen.getByRole("button", { name });
      expect(button.querySelector("svg.toolbar-btn-icon")).not.toBeNull();
    }
  });

  // The subject line is the first thing on the sheet and sits at the right.
  // Namn has its own line. Klass and Datum share the line under it.
  it("places the subject above Namn, Klass, and Datum", () => {
    render(<WorksheetPreview worksheet={worksheet()} subject="Spanska" />);

    const header = screen.getByText("Namn:").closest("header");
    const meta = header?.querySelector(".sheet-meta");
    const fields = header?.querySelector(".student-fields");
    const labels = Array.from(fields?.querySelectorAll(".student-field span:first-child") ?? [], (node) => node.textContent);
    const classField = screen.getByText("Klass:").closest(".student-field");
    const dateField = screen.getByText("Datum:").closest(".student-field");

    expect(header).not.toBeNull();
    expect(meta?.textContent).toBe("Spanska");
    // The subject line is the header's first child, so it sits above the writing rules.
    expect(header?.firstElementChild).toBe(meta);
    expect(meta?.compareDocumentPosition(fields!)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    expect(labels).toEqual(["Namn:", "Klass:", "Datum:"]);
    // Klass and Datum share one row. Namn stays on the line above them.
    expect(classField?.parentElement).toBe(dateField?.parentElement);
    expect(classField?.parentElement).toHaveClass("student-field-row");
    expect(screen.getByText("Namn:").closest(".student-field")?.parentElement).toBe(fields);
  });

  it("renders a simplified sheet with headings, a glossary, and Meningsstartare", () => {
    renderSheet(
      worksheet({
        adapted_text: "# Från hav till moln\n\nSolen värmer havet.",
        glossary: [{ term: "Avdunstning", explanation: "Vatten som blir ånga." }],
        questions: [
          {
            question: "Vad värmer havet?",
            question_type: "hitta",
            sentence_starter: "Havet värms av",
          },
        ],
      }),
    );

    // The model writes "# " headings. The sheet shows the words, not the hash.
    expect(screen.getByRole("heading", { name: "Från hav till moln" })).toBeInTheDocument();
    expect(screen.queryByText("# Från hav till moln")).not.toBeInTheDocument();
    expect(screen.getByText("Solen värmer havet.")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Ordlista" })).toBeInTheDocument();
    expect(screen.getByText("Avdunstning")).toBeInTheDocument();
    expect(screen.getByText("Vatten som blir ånga.")).toBeInTheDocument();
    expect(screen.getByText(/Meningsstartare:/)).toBeInTheDocument();
    expect(screen.getByText(/Havet värms av/)).toBeInTheDocument();
  });

  it("renders a chunked sheet with Del 1 and inline Kontrollfrågor", () => {
    renderSheet(
      worksheet({
        chunks: [
          {
            heading: "Havet",
            text: "Vatten avdunstar från havet.",
            questions: [
              {
                question: "Var avdunstar vattnet?",
                question_type: "kontroll",
                sentence_starter: "Vattnet avdunstar från",
              },
            ],
          },
        ],
      }),
    );

    expect(screen.getByRole("heading", { name: "Del 1: Havet" })).toBeInTheDocument();
    expect(screen.getByText("Vatten avdunstar från havet.")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Kontrollfrågor" })).toBeInTheDocument();
    expect(screen.getByText("Var avdunstar vattnet?")).toBeInTheDocument();
    // Check-ins live on the chunk. The bottom question block stays empty.
    expect(screen.queryByRole("heading", { name: "Läsförståelsefrågor" })).not.toBeInTheDocument();
  });

  it("renders original text when the optional scaffolds are empty", () => {
    renderSheet(
      worksheet({
        adapted_text: "Vatten rör sig ständigt mellan hav, luft och mark.",
      }),
    );

    expect(
      screen.getByText("Vatten rör sig ständigt mellan hav, luft och mark."),
    ).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Ordlista" })).not.toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Kontrollfrågor" })).not.toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Läsförståelsefrågor" })).not.toBeInTheDocument();
    expect(screen.queryByText(/Meningsstartare:/)).not.toBeInTheDocument();
  });
});
