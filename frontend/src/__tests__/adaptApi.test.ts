// Behavioral tests for adaptText() failure copy and the 12,000-character guard.
// fetch is mocked so a 500/503 body, a dead connection, and the 75s abort can
// be forced without Gemini. The teacher must see a fixed Swedish sentence.
// Raw proxy or traceback text in the body must not be part of that sentence.
// Affects: frontend/src/services/adaptApi.ts and frontend/src/App.tsx
// (toSwedishErrorMessage shows adaptText's Error.message).

import { afterEach, describe, expect, it, vi } from "vitest";
import type { AdaptationFormState } from "../types/textbro";
import {
  ADAPT_REQUEST_TIMEOUT_MS,
  API_BASE_URL,
  IMAGE_TOO_LARGE_MESSAGE,
  MAX_IMAGE_BYTES,
  MAX_SOURCE_CHARS,
  SOURCE_TOO_LONG_MESSAGE,
  adaptText,
} from "../services/adaptApi";

// --- Expected copy ---

// Locked to the sentences in adaptApi.ts. A wording change should fail here.
const WORKSHEET_FAILED =
  "Det gick inte att skapa elevbladet just nu. Försök igen om en stund.";
const SERVICE_OVERLOADED =
  "Tjänsten är tillfälligt överbelastad. Vänta en stund och försök igen.";
const NETWORK_FAILED =
  "Det gick inte att nå tjänsten just nu. Kontrollera din internetanslutning eller försök igen om en stund.";
const TIMED_OUT =
  "Det tog för lång tid att skapa elevbladet. Försök igen om en stund.";

const RAW_500 = "Traceback (most recent call last): KeyError: GEMINI_API_KEY";
const RAW_503 = "upstream connect error: SERVICE_UNAVAILABLE resource exhausted";

// --- Fixtures ---

// Any non-empty source is enough. These tests never reach a real API.
// @returns A form adaptText can turn into FormData.
function teacherForm(): AdaptationFormState {
  return {
    text: "Vatten avdunstar.",
    file: null,
    grade: "Åk 7–9",
    subject: "SO / NO",
    text_language: "Svenska",
    support_language: "Svenska",
    text_mode: "simplified",
    include_glossary: true,
    include_questions: true,
    include_sentence_starters: true,
  };
}

//*******************************************************************************

// Point fetch at POST /api/adapt only. A wrong URL rejects with Error, not
// TypeError, so it cannot be rewritten into the connection sentence and hide
// a bad request path.
// @param status HTTP status the teacher would have received.
// @param detail Raw server text that must not reach the thrown message.
function installFailedResponse(status: number, detail: string): void {
  vi.stubGlobal(
    "fetch",
    vi.fn((input: RequestInfo | URL) => {
      if (String(input) !== `${API_BASE_URL}/api/adapt`) {
        return Promise.reject(new Error(`unexpected url ${String(input)}`));
      }
      return Promise.resolve(
        new Response(JSON.stringify({ detail }), {
          status,
          headers: { "Content-Type": "application/json" },
        }),
      );
    }),
  );
}

//*******************************************************************************

// @param message Exact Swedish sentence.
// @param leaked Fragments of the raw failure that must be absent.
// @param err Value thrown by adaptText.
function expectTeacherMessage(err: unknown, message: string, leaked: readonly string[]): void {
  if (!(err instanceof Error)) {
    throw new Error("adaptText did not reject with an Error");
  }
  expect(err.message).toBe(message);
  for (const fragment of leaked) {
    expect(err.message).not.toContain(fragment);
  }
}

//*******************************************************************************

// Await a rejection. Used for HTTP and network failures, which settle without timers.
// @param form Teacher input. Defaults to a short passage that is allowed through.
// @returns The thrown value when it is an Error.
async function rejectedError(form: AdaptationFormState = teacherForm()): Promise<unknown> {
  try {
    await adaptText(form);
  } catch (err: unknown) {
    return err;
  }
  throw new Error("adaptText resolved");
}

//*******************************************************************************
// --- Tests ---

describe("adaptText errors", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("hides a raw HTTP 500 body", async () => {
    installFailedResponse(500, RAW_500);

    expectTeacherMessage(await rejectedError(), WORKSHEET_FAILED, [
      "Traceback",
      "GEMINI_API_KEY",
      "KeyError",
    ]);
  });

  it("hides a raw HTTP 503 body", async () => {
    installFailedResponse(503, RAW_503);

    expectTeacherMessage(await rejectedError(), SERVICE_OVERLOADED, [
      "upstream",
      "SERVICE_UNAVAILABLE",
      "exhausted",
    ]);
  });

  it("replaces a network failure with the connection sentence", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn((input: RequestInfo | URL) => {
        if (String(input) !== `${API_BASE_URL}/api/adapt`) {
          return Promise.reject(new Error(`unexpected url ${String(input)}`));
        }
        return Promise.reject(new TypeError("Failed to fetch"));
      }),
    );

    expectTeacherMessage(await rejectedError(), NETWORK_FAILED, ["Failed to fetch"]);
  });

  it("replaces an AbortError timeout with the deadline sentence", async () => {
    vi.useFakeTimers();
    vi.stubGlobal(
      "fetch",
      vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
        if (String(input) !== `${API_BASE_URL}/api/adapt`) {
          return Promise.reject(new Error(`unexpected url ${String(input)}`));
        }
        // The real fetch stays pending until AbortController fires. Resolving
        // here would skip the timeout path the teacher actually hits.
        return new Promise((resolve, reject) => {
          const abort = () => {
            reject(new DOMException("The operation was aborted.", "AbortError"));
          };
          if (init?.signal?.aborted) {
            abort();
            return;
          }
          init?.signal?.addEventListener("abort", abort);
          // Keep resolve referenced so the pending branch is an intentional hang.
          void resolve;
        });
      }),
    );

    const pending = adaptText(teacherForm());
    const captured = pending.then(
      () => Promise.reject(new Error("adaptText resolved")),
      (err: unknown) => err,
    );
    await vi.advanceTimersByTimeAsync(ADAPT_REQUEST_TIMEOUT_MS);

    expectTeacherMessage(await captured, TIMED_OUT, ["aborted", "AbortError"]);
  });

  it("does not call fetch when the photo is over 5 MB", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const form = teacherForm();
    form.file = new File([new Uint8Array(MAX_IMAGE_BYTES + 1)], "sida.png", {
      type: "image/png",
    });

    expectTeacherMessage(await rejectedError(form), IMAGE_TOO_LARGE_MESSAGE, []);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("does not call fetch when pasted text exceeds 12 000 characters", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const form = teacherForm();
    form.text = "ä".repeat(MAX_SOURCE_CHARS + 1);

    expectTeacherMessage(await rejectedError(form), SOURCE_TOO_LONG_MESSAGE, []);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("posts an upload when the unused paste is over the limit", async () => {
    const fetchMock = vi.fn((input: RequestInfo | URL) => {
      if (String(input) !== `${API_BASE_URL}/api/adapt`) {
        return Promise.reject(new Error(`unexpected url ${String(input)}`));
      }
      return Promise.resolve(
        new Response(
          JSON.stringify({
            adapted_title: "Titel",
            adapted_text: "Kort.",
            chunks: [],
            glossary: [],
            questions: [],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        ),
      );
    });
    vi.stubGlobal("fetch", fetchMock);
    const form = teacherForm();
    form.text = "ä".repeat(MAX_SOURCE_CHARS + 1);
    form.file = new File(["kort"], "kort.txt", { type: "text/plain" });

    await expect(adaptText(form)).resolves.toMatchObject({ adapted_title: "Titel" });
    expect(fetchMock).toHaveBeenCalledOnce();
  });

  it("shows the server sentence when an upload is over the character limit", async () => {
    installFailedResponse(400, SOURCE_TOO_LONG_MESSAGE);
    const form = teacherForm();
    form.file = new File(["x"], "lang.txt", { type: "text/plain" });

    expectTeacherMessage(await rejectedError(form), SOURCE_TOO_LONG_MESSAGE, []);
  });
});
