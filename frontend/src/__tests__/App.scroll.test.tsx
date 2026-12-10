// A finished elevblad sits under a long form. App must scroll that section
// into view when adaptText() returns a new worksheet. While the request is
// running, the loading card must scroll into view too, or it stays below the
// fold. The assertion is on the element itself, so a scroll of some other
// node would fail.
// Affects: frontend/src/App.tsx and frontend/src/components/WorksheetPreview.tsx.

import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../App";
import { adaptText } from "../services/adaptApi";
import type { AdaptationResponse } from "../types/textbro";

// Keep the real cap helpers. InputForm reads MAX_SOURCE_CHARS from this module
// while the test only needs to stub the network call.
vi.mock("../services/adaptApi", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../services/adaptApi")>();
  return {
    ...actual,
    adaptText: vi.fn(),
  };
});

// --- Fixtures ---

// Smallest sheet the preview will render. The scroll does not depend on
// glossary, chunks, or questions.
// @returns A full AdaptationResponse for one successful adapt call.
function sheet(): AdaptationResponse {
  return {
    adapted_title: "Vattnets kretslopp",
    adapted_text: "Vatten rör sig.",
    chunks: [],
    glossary: [],
    questions: [],
  };
}

//*******************************************************************************
// --- Tests ---

describe("App worksheet scroll", () => {
  const scrollIntoView = vi.fn();
  const originalScrollIntoView = HTMLElement.prototype.scrollIntoView;

  beforeEach(() => {
    scrollIntoView.mockClear();
    vi.mocked(adaptText).mockReset();
    // App pings /health on mount. A stub keeps that ping off the network.
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true }));
    HTMLElement.prototype.scrollIntoView = scrollIntoView;
  });

  afterEach(() => {
    HTMLElement.prototype.scrollIntoView = originalScrollIntoView;
    vi.unstubAllGlobals();
  });

  //*******************************************************************************
  // The teacher stays on the form until the sheet exists. The loading card
  // scrolls first (nearest, so a card already on screen does not jump), then
  // the preview section moves to the top of the window.
  it("scrolls the preview into view when an elevblad is created", async () => {
    vi.mocked(adaptText).mockResolvedValue(sheet());
    const user = userEvent.setup();
    render(<App />);

    expect(scrollIntoView).not.toHaveBeenCalled();

    await user.type(screen.getByRole("textbox", { name: "Källtext" }), "Vatten");
    await user.click(screen.getByRole("button", { name: "Anpassa" }));

    const preview = await screen.findByRole("region", { name: "Genererat elevblad" });

    expect(scrollIntoView).toHaveBeenCalledTimes(2);
    expect(scrollIntoView).toHaveBeenNthCalledWith(1, {
      behavior: "smooth",
      block: "nearest",
    });
    expect(scrollIntoView.mock.instances[0]).toHaveProperty("className", expect.stringContaining("app-status"));
    expect(scrollIntoView).toHaveBeenLastCalledWith({
      behavior: "smooth",
      block: "start",
    });
    expect(scrollIntoView.mock.instances[1]).toBe(preview);
  });
});
