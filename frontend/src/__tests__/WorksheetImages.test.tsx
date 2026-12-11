// Pictures on the student sheet stay in the preview until a new worksheet arrives.
// These cases attach several pictures to one word and one question, resize and
// move standalone figures, choose an ARASAAC pictogram and a Wikimedia photo,
// and check that blob urls are revoked when the worksheet object changes.
// Affects: frontend/src/components/WorksheetPreview.tsx and frontend/src/index.css.

import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AdaptationResponse } from "../types/textbro";
import {
  WorksheetPreview,
  type WorksheetImageItem,
  type WorksheetSectionPosition,
} from "../components/WorksheetPreview";

// --- Fixtures ---

// Empty scaffolds so a case only fills the slots it exercises.
// @param overrides Fields this sheet actually shows.
// @returns A full AdaptationResponse the preview can render.
function sheet(overrides: Partial<AdaptationResponse> = {}): AdaptationResponse {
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

// @param name File name shown as the picture's alt text.
// @returns An image file the upload control will accept.
function imageFile(name: string): File {
  return new File(["pixels"], name, { type: "image/png" });
}

//*******************************************************************************

// @param position Sheet slot under test, including a reading part such as passage-0.
// @returns The slot element, or null when that slot has no pictures.
function slot(position: WorksheetSectionPosition | `chunk-${number}` | `passage-${number}`): HTMLElement | null {
  return document.querySelector(`[data-position="${position}"]`);
}

//*******************************************************************************

// @param item Picture the teacher should see, and the slot it should occupy.
function expectPicture(item: Pick<WorksheetImageItem, "alt" | "target">): void {
  const image = screen.getByRole("img", { name: item.alt });
  const position = item.target.kind === "section" ? item.target.position : null;
  expect(image.closest("[data-position]")?.getAttribute("data-position")).toBe(position);
}

//*******************************************************************************

// The resize math reads the slot width. jsdom reports 0, which would ignore the drag.
// @param position Slot whose width the handle should see.
// @param width Width in CSS pixels.
function mockSlotWidth(position: WorksheetSectionPosition | `passage-${number}`, width: number): void {
  const node = slot(position);
  if (!node) throw new Error(`missing slot ${position}`);
  vi.spyOn(node, "getBoundingClientRect").mockReturnValue({
    width,
    height: 400,
    top: 0,
    left: 0,
    bottom: 400,
    right: width,
    x: 0,
    y: 0,
    toJSON() {
      return {};
    },
  });
}

//*******************************************************************************
// --- Tests ---

describe("WorksheetPreview pictures", () => {
  beforeEach(() => {
    let blobId = 0;
    vi.spyOn(URL, "createObjectURL").mockImplementation(() => {
      blobId += 1;
      return `blob:preview-${blobId}`;
    });
    vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("keeps one picture on a glossary word and several on a question", async () => {
    const user = userEvent.setup();
    render(
      <WorksheetPreview
        worksheet={sheet({
          adapted_text: "Solen värmer havet.",
          glossary: [{ term: "Avdunstning", explanation: "Vatten som blir ånga." }],
          questions: [
            {
              question: "Vad värmer havet?",
              question_type: "hitta",
              sentence_starter: "Havet värms av",
            },
          ],
        })}
        subject="SO / NO"
      />,
    );

    expect(screen.queryByRole("button", { name: "+ Bild" })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Redigera elevblad" }));

    const word = screen.getByText("Avdunstning").closest(".glossary-item");
    if (!(word instanceof HTMLElement)) throw new Error("missing glossary row");
    await user.click(within(word).getByRole("button", { name: "+ Bild" }));
    await user.upload(within(word).getByLabelText("Välj bilder"), [
      imageFile("anga.png"),
      imageFile("moln.png"),
    ]);

    const wordPictures = within(word).getAllByRole("img");
    expect(wordPictures.map((picture) => picture.getAttribute("alt"))).toEqual(["anga.png"]);
    expect(word.querySelector(".worksheet-inline-gallery")).not.toBeNull();
    expect(within(word).queryByRole("button", { name: "+ Bild" })).not.toBeInTheDocument();

    const caption = within(word).getAllByLabelText("Bildtext")[0];
    expect(caption).toHaveAttribute("placeholder", "Bildtext (valfri)...");
    await user.type(caption, "Ånga");
    expect(within(word).getByText("Ånga")).toHaveClass("worksheet-caption-print");

    await user.click(screen.getByRole("button", { name: "Klar" }));
    expect(within(word).queryAllByRole("textbox", { name: "Bildtext" })).toHaveLength(0);
    expect(within(word).getByText("Ånga")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Redigera elevblad" }));

    fireEvent.paste(word, {
      clipboardData: {
        items: [
          {
            type: "image/png",
            getAsFile: () => imageFile("klistra.png"),
          },
        ],
      },
    });
    expect(within(word).getAllByRole("img").map((picture) => picture.getAttribute("alt"))).toEqual([
      "Inklistrad bild",
    ]);

    await user.click(within(word).getByRole("button", { name: "Ta bort bild" }));
    expect(within(word).queryByRole("img")).not.toBeInTheDocument();
    expect(within(word).getByRole("button", { name: "+ Bild" })).toBeInTheDocument();

    const question = screen.getByText("Vad värmer havet?").closest(".question-item");
    if (!(question instanceof HTMLElement)) throw new Error("missing question row");
    await user.click(within(question).getByRole("button", { name: "+ Bild" }));
    await user.upload(within(question).getByLabelText("Välj bilder"), [
      imageFile("fraga-a.png"),
      imageFile("fraga-b.png"),
    ]);
    expect(within(question).getAllByRole("img").map((picture) => picture.getAttribute("alt"))).toEqual([
      "fraga-a.png",
      "fraga-b.png",
    ]);
    expect(question.querySelector(".worksheet-inline-gallery")).not.toBeNull();
  });

  it("adds, resizes, and drags several section figures", async () => {
    const user = userEvent.setup();

    render(
      <WorksheetPreview
        worksheet={sheet({
          adapted_text: "Solen värmer havet.",
          glossary: [{ term: "Avdunstning", explanation: "Vatten som blir ånga." }],
        })}
        subject="SO / NO"
      />,
    );

    const toolbar = document.querySelector(".worksheet-toolbar");
    if (!(toolbar instanceof HTMLElement)) throw new Error("missing toolbar");
    expect(within(toolbar).queryByRole("button", { name: "+ Bild" })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Redigera elevblad" }));
    expect(within(toolbar).queryByRole("button", { name: "+ Bild" })).not.toBeInTheDocument();

    const passage = document.querySelector(".reading-body .reading-block");
    if (!(passage instanceof HTMLElement)) throw new Error("missing reading part");
    await user.click(within(passage).getByRole("button", { name: "+ Bild" }));
    await user.upload(screen.getByLabelText("Välj bilder"), [imageFile("alfa.png"), imageFile("beta.png")]);

    const hostSlot = slot("passage-0");
    if (!hostSlot) throw new Error("missing passage slot");
    expect(within(hostSlot).getAllByRole("img").map((picture) => picture.getAttribute("alt"))).toEqual([
      "alfa.png",
      "beta.png",
    ]);
    expect(screen.queryByRole("slider", { name: "Bildstorlek" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Rotera" })).not.toBeInTheDocument();
    expect(screen.queryByRole("combobox", { name: "Bildplacering" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Flytta ner" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Lägg till bild i elevbladet" })).not.toBeInTheDocument();

    mockSlotWidth("passage-0", 200);
    const resize = (index: number, from: number, to: number) => {
      const host = slot("passage-0");
      if (!host) throw new Error("missing passage slot");
      const handle = within(host).getAllByRole("button", { name: "Ändra bildstorlek genom att dra" })[index];
      fireEvent.pointerDown(handle, { clientX: from, pointerId: 1 });
      // The figure is draggable so it can change slots. The grip has to turn
      // that off, or the browser treats the gesture as a move and the width stays put.
      expect(handle.closest(".worksheet-figure")).toHaveProperty("draggable", false);
      fireEvent.pointerMove(window, { clientX: to });
      fireEvent.pointerUp(window);
      expect(handle.closest(".worksheet-figure")).toHaveProperty("draggable", true);
    };
    resize(0, 10, 60);
    resize(1, 100, 64);

    const figures = slot("passage-0")?.querySelectorAll(".worksheet-figure");
    expect(figures?.[0]).toHaveStyle({ width: "85%" });
    expect(figures?.[1]).toHaveStyle({ width: "42%" });
    // A long inward drag stops at the thumbnail floor, not at the starting size.
    resize(1, 200, 0);
    expect(slot("passage-0")?.querySelectorAll(".worksheet-figure")?.[1]).toHaveStyle({ width: "15%" });
    expect(figures?.[0]?.querySelector(".worksheet-image-frame")).not.toBeNull();

    const alfa = slot("passage-0")?.querySelector(".worksheet-figure");
    if (!(alfa instanceof HTMLElement)) throw new Error("missing alfa");
    fireEvent.dragStart(alfa);
    fireEvent.drop(screen.getByText("Släpp bilden: Längst ner"));
    expectPicture({ alt: "alfa.png", target: { kind: "section", position: "bottom" } });

    const beta = slot("passage-0")?.querySelector(".worksheet-figure");
    if (!(beta instanceof HTMLElement)) throw new Error("missing beta");
    fireEvent.dragStart(beta);
    fireEvent.drop(screen.getByText("Släpp bilden: Bredvid texten"));
    const besideFigure = slot("beside-text")?.querySelector(".worksheet-figure");
    expect(besideFigure?.querySelector("img")).toHaveAttribute("alt", "beta.png");
    expect(besideFigure).toHaveClass("worksheet-figure--beside-text");

    const word = screen.getByText("Avdunstning").closest(".glossary-item");
    if (!(word instanceof HTMLElement) || !(besideFigure instanceof HTMLElement)) {
      throw new Error("missing drop target");
    }
    fireEvent.dragStart(besideFigure);
    fireEvent.drop(word);
    expect(within(word).getByRole("img", { name: "beta.png" })).toBeInTheDocument();
    expectPicture({ alt: "alfa.png", target: { kind: "section", position: "bottom" } });
    expect(slot("beside-text")).toBeNull();
  });

  it("adds a picture from ARASAAC and from Wikimedia Commons", async () => {
    const user = userEvent.setup();
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.startsWith("https://api.arasaac.org/v1/pictograms/sv/search/")) {
        return {
          ok: true,
          json: async () => [{ _id: 42, keywords: [{ keyword: "Avdunstning" }] }],
        };
      }
      if (url.includes("commons.wikimedia.org")) {
        return {
          ok: true,
          json: async () => ({
            query: {
              pages: {
                "99": {
                  title: "File:Hav.jpg",
                  imageinfo: [{ thumburl: "https://upload.wikimedia.org/thumb/hav.jpg" }],
                },
              },
            },
          }),
        };
      }
      throw new Error(`unexpected fetch ${url}`);
    });
    vi.stubGlobal("fetch", fetchMock);

    render(
      <WorksheetPreview
        worksheet={sheet({
          adapted_text: "Solen värmer havet.",
          glossary: [{ term: "Avdunstning", explanation: "Vatten som blir ånga." }],
        })}
        subject="SO / NO"
      />,
    );

    await user.click(screen.getByRole("button", { name: "Redigera elevblad" }));
    const word = screen.getByText("Avdunstning").closest(".glossary-item");
    if (!(word instanceof HTMLElement)) throw new Error("missing glossary row");
    await user.click(within(word).getByRole("button", { name: "+ Bild" }));
    await user.click(screen.getByRole("tab", { name: "Bildstöd (ARASAAC)" }));
    expect(screen.getByLabelText("Sök bildstöd")).toHaveValue("Avdunstning");
    await user.click(screen.getByRole("button", { name: "Sök" }));
    await user.click(await screen.findByRole("button", { name: "Välj bildstöd Avdunstning" }));

    expect(fetchMock).toHaveBeenCalledWith(
      "https://api.arasaac.org/v1/pictograms/sv/search/Avdunstning",
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    );
    expect(word.querySelector(".worksheet-inline-gallery img")).toHaveAttribute(
      "src",
      "https://static.arasaac.org/pictograms/42/42_500.png",
    );

    const passage = document.querySelector(".reading-body .reading-block");
    if (!(passage instanceof HTMLElement)) throw new Error("missing reading part");
    await user.click(within(passage).getByRole("button", { name: "+ Bild" }));
    await user.click(screen.getByRole("tab", { name: "Foton (Wikimedia)" }));
    await user.type(screen.getByLabelText("Sök foton"), "hav");
    await user.click(screen.getByRole("button", { name: "Sök" }));
    await user.click(await screen.findByRole("button", { name: "Välj foto Hav.jpg" }));

    expect(fetchMock).toHaveBeenCalledWith(
      expect.stringContaining("gsrsearch=filetype:bitmap+hav"),
      expect.anything(),
    );
    expect(slot("passage-0")?.querySelector("img")).toHaveAttribute(
      "src",
      "https://upload.wikimedia.org/thumb/hav.jpg",
    );
    expect(slot("passage-0")?.querySelector("img")).toHaveAttribute("alt", "Hav.jpg");
  });

  it("adds a picture to a chunk", async () => {
    const user = userEvent.setup();
    render(
      <WorksheetPreview
        worksheet={sheet({
          chunks: [
            {
              heading: "Havet",
              text: "Vatten avdunstar från havet.",
              questions: [],
            },
          ],
        })}
        subject="SO / NO"
      />,
    );

    await user.click(screen.getByRole("button", { name: "Redigera elevblad" }));
    const chunk = screen.getByRole("heading", { name: "Del 1: Havet" }).closest(".chunk-block");
    if (!(chunk instanceof HTMLElement)) throw new Error("missing chunk");
    await user.click(within(chunk).getByRole("button", { name: "+ Bild" }));
    await user.upload(within(chunk).getByLabelText("Välj bilder"), imageFile("hav.png"));
    expect(slot("chunk-0")?.querySelector(".worksheet-section-gallery img")).toHaveAttribute("alt", "hav.png");
    expect(slot("chunk-0")?.querySelector('[aria-label="Ändra bildstorlek genom att dra"]')).not.toBeNull();
    expect(slot("chunk-0")?.querySelector(".worksheet-image-frame")).not.toBeNull();
  });

  it("clears every picture and revokes blob urls when the worksheet changes", async () => {
    const user = userEvent.setup();
    const first = sheet({ adapted_text: "Solen värmer havet." });
    const { rerender } = render(<WorksheetPreview worksheet={first} subject="SO / NO" />);

    await user.click(screen.getByRole("button", { name: "Redigera elevblad" }));
    const passage = document.querySelector(".reading-body .reading-block");
    if (!(passage instanceof HTMLElement)) throw new Error("missing reading part");
    await user.click(within(passage).getByRole("button", { name: "+ Bild" }));
    await user.upload(screen.getByLabelText("Välj bilder"), imageFile("alfa.png"));
    expect(screen.getByRole("img", { name: "alfa.png" })).toHaveAttribute("src", "blob:preview-1");

    rerender(
      <WorksheetPreview
        worksheet={{ ...first, adapted_title: "Nytt blad" }}
        subject="SO / NO"
      />,
    );

    expect(screen.getByRole("heading", { name: "Nytt blad" })).toBeInTheDocument();
    expect(screen.queryByRole("img", { name: "alfa.png" })).not.toBeInTheDocument();
    expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:preview-1");
  });

  it("shows one + Bild per reading section and opens the picker", async () => {
    const user = userEvent.setup();
    render(
      <WorksheetPreview
        worksheet={sheet({
          adapted_text: [
            "# Så rör sig vattnet i naturen",
            "Vatten rör sig hela tiden mellan hav, luft och mark.",
            "# Moln och nederbörd",
            "När vattenångan stiger uppåt blir den kall och bildar moln.",
            "# Grundvatten och kretslopp",
            "Vattnets kretslopp har ingen början och inget slut.",
          ].join("\n\n"),
        })}
        subject="SO / NO"
      />,
    );

    const reading = document.querySelector(".reading-body");
    if (!(reading instanceof HTMLElement)) throw new Error("missing reading body");
    expect(within(reading).queryByRole("button", { name: "+ Bild" })).not.toBeInTheDocument();
    expect(within(reading).getAllByRole("heading")).toHaveLength(3);

    await user.click(screen.getByRole("button", { name: "Redigera elevblad" }));
    const addButtons = within(reading).getAllByRole("button", { name: "+ Bild" });
    expect(addButtons).toHaveLength(3);

    await user.click(addButtons[0]);
    expect(screen.getByRole("dialog", { name: "Lägg till bild" })).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Klar" }));
    expect(within(reading).queryByRole("button", { name: "+ Bild" })).not.toBeInTheDocument();
  });
});
