// Save-as-PDF is named after document.title. These cases submit a sheet and
// read the tab title App publishes. The product sentence must stay in place
// until that submit, and return when the teacher removes the elevblad (US6).
// Affects: frontend/src/App.tsx and specs/001-e-level-adapter/spec.md (US3, US6).

import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../App";
import { adaptText } from "../services/adaptApi";
import type { AdaptationResponse } from "../types/textbro";

vi.mock("../services/adaptApi", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../services/adaptApi")>();
  return {
    ...actual,
    adaptText: vi.fn(),
  };
});

// Product sentence from frontend/index.html. App restores this on unmount.
const DEFAULT_DOCUMENT_TITLE =
  "Trisco – Textanpassning, ordlistor och läsförståelse i ett steg";

// --- Fixtures ---

// Empty scaffolds so each case only fills the field the title should read.
// @param overrides Title, text, or chunks for this case.
// @returns A full AdaptationResponse.
function sheet(overrides: Partial<AdaptationResponse> = {}): AdaptationResponse {
  return {
    adapted_title: "",
    adapted_text: null,
    chunks: [],
    glossary: [],
    questions: [],
    ...overrides,
  };
}

//*******************************************************************************
type FormUser = ReturnType<typeof userEvent.setup>;

// Submit one source and wait until the elevblad, and its title, are on screen.
// @param user User-event session for this test.
// @param source Text to paste, a file to upload, or both.
// @param result Worksheet adaptText() will resolve with.
async function createElevblad(
  user: FormUser,
  source: { text?: string; file?: File },
  result: AdaptationResponse,
): Promise<void> {
  vi.mocked(adaptText).mockResolvedValue(result);
  if (source.text) {
    await user.type(screen.getByRole("textbox", { name: "Källtext" }), source.text);
  }
  if (source.file) {
    const input = document.getElementById("source-file");
    if (!(input instanceof HTMLInputElement)) {
      throw new Error("source-file input missing");
    }
    await user.upload(input, source.file);
  }
  await user.click(screen.getByRole("button", { name: "Anpassa" }));
  await screen.findByRole("region", { name: "Genererat elevblad" });
}

//*******************************************************************************
// --- Tab title ---

describe("App document title", () => {
  const scrollIntoView = vi.fn();
  const originalScrollIntoView = HTMLElement.prototype.scrollIntoView;

  beforeEach(() => {
    scrollIntoView.mockClear();
    vi.mocked(adaptText).mockReset();
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true }));
    HTMLElement.prototype.scrollIntoView = scrollIntoView;
    document.title = "annat";
  });

  afterEach(() => {
    HTMLElement.prototype.scrollIntoView = originalScrollIntoView;
    vi.unstubAllGlobals();
    document.title = "";
  });

  //*******************************************************************************
  // The product sentence is the name until a worksheet exists to name the PDF.
  it("keeps the default title before submission", () => {
    const view = render(<App />);

    expect(document.title).toBe(DEFAULT_DOCUMENT_TITLE);

    view.unmount();
    expect(document.title).toBe(DEFAULT_DOCUMENT_TITLE);
  });

  // The teacher already named the upload. That name beats the generated heading.
  it("uses the uploaded filename without its extension", async () => {
    const user = userEvent.setup();
    render(<App />);

    await createElevblad(
      user,
      {
        text: "Annan mening.",
        file: new File(["x"], "mina.anteckningar.docx"),
      },
      sheet({ adapted_title: "Ignoreras" }),
    );

    expect(document.title).toBe("Trisco - mina.anteckningar");
  });

  // A paste has no filename, so the heading on the sheet is the PDF name.
  it("uses the worksheet title when no file is attached", async () => {
    const user = userEvent.setup();
    render(<App />);

    await createElevblad(
      user,
      { text: "Solen värmer havet." },
      sheet({ adapted_title: "# Vattnets kretslopp" }),
    );

    expect(document.title).toBe("Trisco - Vattnets kretslopp");
  });

  // Chunked mode can return a blank title and put the name on the first section.
  it("uses the first chunk heading when the worksheet title is empty", async () => {
    const user = userEvent.setup();
    render(<App />);

    await createElevblad(
      user,
      { text: "Den här meningen ska inte vinna." },
      sheet({
        chunks: [{ heading: "Från hav till moln", text: "Solen.", questions: [] }],
      }),
    );

    expect(document.title).toBe("Trisco - Från hav till moln");
  });

  // No file and no heading: the opening of the paste is the only name left.
  it("uses the first sentence of pasted text when the sheet has no title", async () => {
    const user = userEvent.setup();
    render(<App />);

    await createElevblad(
      user,
      { text: "Solen värmer havet. Ångan stiger." },
      sheet(),
    );

    expect(document.title).toBe("Trisco - Solen värmer havet");
  });

  it("falls back to Elevblad when no source has a name", async () => {
    const user = userEvent.setup();
    render(<App />);

    await createElevblad(user, { text: "???" }, sheet());

    expect(document.title).toBe("Trisco - Elevblad");
  });

  // The save dialog must not invent its own replacements for these characters.
  it("replaces forbidden filename characters with hyphens", async () => {
    const user = userEvent.setup();
    render(<App />);

    await createElevblad(
      user,
      { text: "Vatten." },
      sheet({ adapted_title: 'A/B\\C:D*E?F"G<H>I|J' }),
    );

    expect(document.title).toBe("Trisco - A-B-C-D-E-F-G-H-I-J");
  });

  // The "Trisco - " prefix stays intact. Only the source label is shortened.
  it("caps the source label at 60 characters", async () => {
    const user = userEvent.setup();
    render(<App />);

    await createElevblad(user, { text: "Vatten." }, sheet({ adapted_title: "A".repeat(80) }));

    expect(document.title).toBe(`Trisco - ${"A".repeat(60)}`);
  });

  // Removing the sheet must not reload the page or reset the class the teacher
  // already chose. The source stays so Anpassa can run again (US6).
  it("removes the elevblad and restores the default title without clearing the form", async () => {
    const user = userEvent.setup();
    render(<App />);

    await user.selectOptions(screen.getByLabelText("Årskurs / nivå"), "Gymnasiet");
    await user.selectOptions(screen.getByLabelText("Ämne"), "Spanska");

    await createElevblad(
      user,
      { text: "Solen värmer havet." },
      sheet({ adapted_title: "Vattnets kretslopp" }),
    );

    const removeButton = screen.getByRole("button", { name: "Ta bort" });
    expect(removeButton).toHaveClass("clear-btn");
    expect(removeButton.closest(".worksheet-toolbar")).toHaveClass("no-print");
    expect(document.title).toBe("Trisco - Vattnets kretslopp");

    await user.click(removeButton);

    expect(screen.queryByRole("region", { name: "Genererat elevblad" })).not.toBeInTheDocument();
    expect(document.title).toBe(DEFAULT_DOCUMENT_TITLE);
    expect(screen.getByLabelText("Årskurs / nivå")).toHaveValue("Gymnasiet");
    expect(screen.getByLabelText("Ämne")).toHaveValue("Spanska");
    expect(screen.getByRole("textbox", { name: "Källtext" })).toHaveValue("Solen värmer havet.");
  });
});
