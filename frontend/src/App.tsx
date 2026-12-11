// Root state for Trisco's adapted worksheet generator (US1–US6).
// Owns the teacher form, the latest worksheet, and the loading/error status so
// InputForm stays controlled and WorksheetPreview renders only after adaptText()
// succeeds. The sample button satisfies constitution.md Rule 3: a reviewer can
// try the app without preparing a file. Each clear handler resets one source
// and the visible error so grade, subject, language, mode, and scaffolds stay.
// Dismissing the sheet clears only the preview and the tab title (US6).
// Affects: frontend/src/components/InputForm.tsx (formState/onChange/onSubmit/
// onClearText/onClearFile),
// frontend/src/components/WorksheetPreview.tsx (worksheet, subject, onDismiss),
// frontend/src/services/adaptApi.ts (adaptText, API_BASE_URL, and the 5 MB
// image guard checked again here before the request), frontend/index.html (favicon),
// frontend/public/textbro_logo.png (shared brand mark), and frontend/src/main.tsx.

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { InputForm } from "./components/InputForm";
import { WorksheetPreview } from "./components/WorksheetPreview";
import { API_BASE_URL, IMAGE_TOO_LARGE_MESSAGE, adaptText, imageExceedsLimit } from "./services/adaptApi";
import type { AdaptationFormState, AdaptationResponse } from "./types/textbro";
import { stripHeadingMarks } from "./utils/worksheetHtml";

// --- Sample Text ---

// Swedish source for the one-click demo. text_language defaults to Svenska, so
// the passage must be Swedish or the adaptation prompt will treat it as the wrong language.
const SAMPLE_SWEDISH_TEXT = [
  "Vattnets kretslopp",
  "",
  "Vatten rör sig ständigt mellan hav, luft och mark. Solen värmer hav och sjöar, så att vatten avdunstar och blir till osynlig vattenånga. Ångan stiger, kyls av och bildar moln.",
  "",
  "När molnen blir tunga faller vattnet ner som regn eller snö. En del rinner tillbaka till sjöar och hav. En del sjunker ner i marken och blir grundvatten, som vi kan använda som dricksvatten.",
  "",
  "Kretsloppet har ingen början och inget slut. Samma vatten har funnits på jorden mycket länge.",
].join("\n");

// --- Initial State ---

// Mirrors the Form(...) defaults in backend/main.py so an untouched form submits
// the same grade, subject, languages, mode, and scaffolds the API expects.
const INITIAL_FORM_STATE: AdaptationFormState = {
  text: "",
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

// --- Document title ---

// Tab label from frontend/index.html. Browsers name "Spara som PDF" after
// document.title, so this stays in place until a worksheet is on screen.
// The en dash matches the <title> element; the dynamic title below uses a hyphen.
const DEFAULT_DOCUMENT_TITLE =
  "Trisco – Textanpassning, ordlistor och läsförståelse i ett steg";

// Fixed prefix for a displayed elevblad. The source label after it is what
// changes per worksheet. Affects: spec.md US3 ("Trisco - <source>").
const WORKSHEET_TITLE_PREFIX = "Trisco - ";

// Last resort when the upload, the sheet, and the paste all lack a usable name.
const FALLBACK_SOURCE_LABEL = "Elevblad";

// Windows rejects these in a file name. Each one becomes a hyphen so the save
// dialog does not rewrite the title on its own.
const UNSAFE_FILENAME_CHARS = /[/\\:*?"<>|]/g;

// The prefix stays whole. Only the source label is capped, so a long passage
// cannot push "Trisco - " out of the suggested PDF name.
const SOURCE_LABEL_MAX_CHARS = 60;

//*******************************************************************************
// Drop the extension browsers put on an upload. "kapitel.pdf" is a clearer PDF
// name than the generated heading, and it is the name the teacher already knows.
// @param file Upload from the submitted form, or null for a paste.
// @returns The file name without its last extension, or "" when there is no file.
function filenameWithoutExtension(file: File | null): string {
  const base = (file?.name ?? "").trim().split(/[/\\]/).pop()?.trim() ?? "";
  const dot = base.lastIndexOf(".");
  if (dot <= 0) {
    return base;
  }
  return base.slice(0, dot).trim();
}

//*******************************************************************************
// Prefer the sheet title. Chunked mode can come back with an empty title and a
// heading on the first section; that heading is the name on the page.
// @param result Worksheet returned by adaptText().
// @returns Plain title or heading text, or "" when both are blank.
function worksheetTitleOrHeading(result: AdaptationResponse): string {
  const title = stripHeadingMarks(result.adapted_title);
  if (title) {
    return title;
  }
  for (const chunk of result.chunks) {
    const heading = stripHeadingMarks(chunk.heading);
    if (heading) {
      return heading;
    }
  }
  return "";
}

//*******************************************************************************
// A paste with no file and no generated title still needs a filename. The first
// sentence is the part a teacher would recognize, cut before . ! or ?.
// @param text Pasted source from the submitted form.
// @returns That sentence without its ending punctuation, or "" when the paste is blank.
function firstSentence(text: string): string {
  const flat = text.replace(/\s+/g, " ").trim();
  if (!flat) {
    return "";
  }
  const end = flat.search(/[.!?](?:\s|$)/);
  return (end === -1 ? flat : flat.slice(0, end)).trim();
}

//*******************************************************************************
// Turn a candidate into a short file-safe label. An empty result means the
// caller should try the next source instead of saving a nameless PDF.
// @param raw Filename stem, title, heading, or sentence.
// @returns Up to 60 characters, or "" when nothing usable remains.
function sanitizeSourceLabel(raw: string): string {
  return raw
    .replace(UNSAFE_FILENAME_CHARS, "-")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, SOURCE_LABEL_MAX_CHARS)
    .trim()
    .replace(/[-. ]+$/g, "");
}

//*******************************************************************************
// Build the document title Chrome uses as the suggested PDF filename.
// Order is the name the teacher already chose, then the name on the sheet,
// then the opening of the paste. Affects: spec.md US3 and index.html.
// @param result Worksheet returned by a successful adaptText() call.
// @param submittedForm Form values from the submit that produced result.
// @returns "Trisco - <source>", with the source capped at 60 characters.
function buildWorksheetDocumentTitle(
  result: AdaptationResponse,
  submittedForm: AdaptationFormState,
): string {
  const candidates = [
    filenameWithoutExtension(submittedForm.file),
    worksheetTitleOrHeading(result),
    firstSentence(submittedForm.text),
    FALLBACK_SOURCE_LABEL,
  ];
  for (const candidate of candidates) {
    const label = sanitizeSourceLabel(candidate);
    if (label) {
      return `${WORKSHEET_TITLE_PREFIX}${label}`;
    }
  }
  return `${WORKSHEET_TITLE_PREFIX}${FALLBACK_SOURCE_LABEL}`;
}

//*******************************************************************************
// --- Loading status ---

// Immediate status. The wake-up line replaces it only after a few seconds so a
// warm request never flashes the cold-start explanation. Both lines say
// elevbladet, which is what the teacher is waiting on.
const ADAPTING_STATUS = "Skapar elevbladet...";
const SERVER_WAKING_STATUS =
  "Tjänsten startar upp – det första elevbladet kan ta upp till 45 sekunder...";
const SERVER_WAKING_NOTICE_MS = 6000;

// Covers a cold container accepting the connection. The ping is fire-and-forget
// and must stay independent of ADAPTING_STATUS / the error banner.
const HEALTH_WARMUP_TIMEOUT_MS = 60000;

// --- Helpers ---

// Turn a failed adaptText() call into a Swedish message for the teacher.
// @param err Value caught from adaptText() or a network failure.
// @returns A Swedish sentence. adaptText() already replaces raw 500/503 bodies,
// network errors, and timeouts; this still covers an abort that arrives untranslated.
function toSwedishErrorMessage(err: unknown): string {
  // A deadline abort is a DOMException. Match the name before the TypeError
  // branch (immediate connection failure) and before Error.message, whose
  // browser text is the English word "aborted". adaptApi.ts normally translates
  // this first; the branch stays so the banner cannot regress to English.
  if (
    typeof err === "object" &&
    err !== null &&
    "name" in err &&
    err.name === "AbortError"
  ) {
    // The teacher is waiting on an elevblad, so the message says that.
    return "Det tog för lång tid att skapa elevbladet. Försök igen om en stund.";
  }
  // fetch() rejects with TypeError when the request never connects. The browser
  // message is English, so the teacher sees a Swedish line about tjänsten and
  // their own connection.
  if (err instanceof TypeError) {
    return "Det gick inte att nå tjänsten just nu. Kontrollera din internetanslutning eller försök igen om en stund.";
  }
  if (err instanceof Error && err.message.trim().length > 0) {
    return err.message;
  }
  return "Något gick fel när elevbladet skulle skapas.";
}

//*******************************************************************************
// --- Main Component ---

// Hold form, worksheet, loading, and error state and pass them to the child views.
// @returns The sample-text header, the teacher form, status text, and the worksheet.
export function App() {
  const [formState, setFormState] = useState<AdaptationFormState>(INITIAL_FORM_STATE);
  const [worksheet, setWorksheet] = useState<AdaptationResponse | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [loadingStatus, setLoadingStatus] = useState(ADAPTING_STATUS);
  const [error, setError] = useState<string | null>(null);
  // Browsers name "Spara som PDF" after document.title. The product sentence
  // stays until handleSubmit replaces it with "Trisco - <source>".
  const [documentTitle, setDocumentTitle] = useState(DEFAULT_DOCUMENT_TITLE);
  // Points at the elevblad section so a new worksheet can scroll itself into
  // view. WorksheetPreview attaches this to its <section>, not a wrapper.
  const worksheetPreviewRef = useRef<HTMLElement>(null);
  // The loading card mounts under the form. The layout effect below scrolls
  // this node when a request starts, before the teacher has a sheet to read.
  const statusRef = useRef<HTMLOutputElement>(null);

  // Swap the status once a request has already waited long enough to be a cold
  // start. The cleanup clears the timer and restores the short line so the next
  // attempt does not open on the wake-up message.
  useEffect(() => {
    if (!isLoading) {
      return;
    }

    const timerId = setTimeout(() => {
      setLoadingStatus(SERVER_WAKING_STATUS);
    }, SERVER_WAKING_NOTICE_MS);

    return () => {
      clearTimeout(timerId);
      setLoadingStatus(ADAPTING_STATUS);
    };
  }, [isLoading]);

  // Wake a sleeping free-tier container as soon as the teacher opens the page.
  // Failures stay silent: this effect must not set isLoading or error, or a
  // down backend would flash the banner before the teacher has submitted.
  // Affects: backend/main.py (GET /health) and adaptApi.ts (API_BASE_URL).
  useEffect(() => {
    const controller = new AbortController();
    const timeoutId = window.setTimeout(() => {
      controller.abort();
    }, HEALTH_WARMUP_TIMEOUT_MS);

    fetch(`${API_BASE_URL}/health`, { signal: controller.signal }).catch(() => {});

    return () => {
      window.clearTimeout(timeoutId);
      controller.abort();
    };
  }, []);

  // Publish the tab title the save dialog will suggest. Cleanup puts the
  // product sentence back so leaving the page does not keep a worksheet name.
  useEffect(() => {
    document.title = documentTitle;
    return () => {
      document.title = DEFAULT_DOCUMENT_TITLE;
    };
  }, [documentTitle]);

  // The form is long, so the status card can mount below the fold. Scroll it
  // into view before paint. block: "nearest" only moves the window when the
  // card is actually clipped. Optional chaining keeps jsdom, which has no
  // scrollIntoView, from throwing. Affects: .app-status scroll-margin-bottom
  // in frontend/src/index.css.
  useLayoutEffect(() => {
    if (!isLoading) {
      return;
    }
    statusRef.current?.scrollIntoView?.({
      behavior: "smooth",
      block: "nearest",
    });
  }, [isLoading]);

  // The form is long. Once a new elevblad is in the DOM, bring that section
  // to the top. A missing ref (no sheet yet) is a no-op, so the first paint
  // does not scroll.
  useLayoutEffect(() => {
    worksheetPreviewRef.current?.scrollIntoView({
      behavior: "smooth",
      block: "start",
    });
  }, [worksheet]);

  //*******************************************************************************
  // Load the Swedish sample into the controlled textarea and drop a previous
  // file selection. backend/main.py uses an uploaded file ahead of pasted text,
  // so leaving the file in place would ignore the sample.
  function handleUseSampleText(): void {
    setFormState((current) => ({
      ...current,
      text: SAMPLE_SWEDISH_TEXT,
      file: null,
      text_language: "Svenska",
    }));
    setError(null);
  }

  //*******************************************************************************
  // Apply one field change from InputForm without letting the form own the state.
  // @param updated Fields the teacher just changed.
  function handleFormChange(updated: Partial<AdaptationFormState>): void {
    setFormState((current) => ({ ...current, ...updated }));
  }

  //*******************************************************************************
  // Wipe pasted text only. The upload and the class settings stay, so a teacher
  // can drop a passage without losing a file they still mean to adapt (US5).
  function handleClearText(): void {
    setFormState((current) => ({
      ...current,
      text: "",
    }));
    setError(null);
  }

  //*******************************************************************************
  // Remove only the upload. Pasted text is kept; the native picker is emptied
  // by InputForm when file becomes null.
  function handleClearFile(): void {
    setFormState((current) => ({
      ...current,
      file: null,
    }));
    setError(null);
  }

  //*******************************************************************************
  // Drop the elevblad the teacher no longer wants. The form, including pasted
  // text and the upload, stays so the next Anpassa does not start from a blank
  // class. Pictures and edits live in the preview and leave with it (US6).
  // The title returns to the product sentence so Save-as-PDF is not named after
  // a sheet that is no longer on screen.
  function handleDismissWorksheet(): void {
    setWorksheet(null);
    setDocumentTitle(DEFAULT_DOCUMENT_TITLE);
  }

  //*******************************************************************************
  // Ask the backend for a worksheet and keep the previous sheet if the call fails.
  async function handleSubmit(): Promise<void> {
    if (isLoading) {
      return;
    }
    // InputForm already blocks the button. This stops a submit that still
    // reaches the parent, so a 5 MB photo never starts adaptText().
    // Affects: frontend/src/components/InputForm.tsx and adaptApi.ts.
    if (imageExceedsLimit(formState.file)) {
      setError(IMAGE_TOO_LARGE_MESSAGE);
      return;
    }

    setIsLoading(true);
    setError(null);

    try {
      const result = await adaptText(formState);
      setWorksheet(result);
      setDocumentTitle(buildWorksheetDocumentTitle(result, formState));
    } catch (err) {
      setError(toSwedishErrorMessage(err));
    } finally {
      setIsLoading(false);
    }
  }

  //*******************************************************************************
  return (
    <>
      {/* The header sits outside <main> so its white bar and bottom rule can run
          edge to edge while .app-header-inner shares main's reading width. */}
      <header className="app-header no-print">
        <div className="app-header-inner">
          <div className="app-brand">
            {/* alt stays empty because the adjacent h1 already names the product;
                a duplicate label would only repeat "Trisco" to screen readers. */}
            <img
              className="app-logo"
              src="/textbro_logo.png"
              alt=""
              width={1397}
              height={867}
            />
            <div>
              <h1>Trisco</h1>
              <p>Textanpassning, ordlistor och läsförståelse i ett steg</p>
            </div>
          </div>
          <button
            type="button"
            className="sample-btn"
            onClick={handleUseSampleText}
          >
            {/* Decorative sparkle; the label alone names the action. */}
            <svg
              className="sample-btn-icon"
              aria-hidden="true"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9z" />
              <path d="M19 16l.8 2.2L22 19l-2.2.8L19 22l-.8-2.2L16 19l2.2-.8z" />
              <path d="M5 2l.6 1.6L7.2 4.2l-1.6.6L5 6.4l-.6-1.6L2.8 4.2l1.6-.6z" />
            </svg>
            Testa med exempeltext
          </button>
        </div>
      </header>

      <main>
        <InputForm
          formState={formState}
          isLoading={isLoading}
          onChange={handleFormChange}
          onClearText={handleClearText}
          onClearFile={handleClearFile}
          onSubmit={() => {
            void handleSubmit();
          }}
        />

        {isLoading && (
          <output ref={statusRef} className="app-status no-print">
            {loadingStatus}
          </output>
        )}

        {error && (
          <p className="app-error no-print" role="alert">
            {error}
          </p>
        )}

        {worksheet && (
          <WorksheetPreview
            ref={worksheetPreviewRef}
            worksheet={worksheet}
            subject={formState.subject}
            onDismiss={handleDismissWorksheet}
            dismissDisabled={isLoading}
          />
        )}
      </main>
    </>
  );
}

//*******************************************************************************

export default App;
