// HTTP client for communicating with Trisco's FastAPI backend.
// Uses native browser fetch() and FormData so text inputs, documents, and
// page photos (.txt, .pdf, .docx, .jpg, .jpeg, .png, .webp) share one multipart
// request without extra HTTP client dependencies.
// Affects: frontend/src/App.tsx (adaptText caller, toSwedishErrorMessage, the
// silent GET /health warm-up, which reuses API_BASE_URL, and the 5 MB guard),
// frontend/src/components/InputForm.tsx (MAX_SOURCE_CHARS, MAX_IMAGE_BYTES, and
// the submit guards), backend/main.py (POST /api/adapt, same caps), and
// frontend/src/__tests__/adaptApi.test.ts.

import type { AdaptationFormState, AdaptationResponse } from "../types/textbro";

// --- Constants ---

// Shared host for adapt calls and the page-load health ping. One constant so
// a future base URL change cannot wake a different server than the one that
// adapts text. Affects: frontend/src/App.tsx.
export const API_BASE_URL = "http://127.0.0.1:8000";

// Free-tier hosts sleep the API process. 75s covers that cold start plus Gemini
// generation; a shorter wait aborts a request that would still have succeeded.
// Affects: frontend/src/App.tsx (timeout copy in toSwedishErrorMessage) and
// frontend/src/__tests__/adaptApi.test.ts (advances this budget).
export const ADAPT_REQUEST_TIMEOUT_MS = 75000;

// Same cap as backend/main.py MAX_SOURCE_CHARS. A longer paste is refused here
// so the request, and therefore Gemini, never starts. Uploads are measured
// after extraction on the server. Affects: InputForm.tsx and backend/main.py.
export const MAX_SOURCE_CHARS = 12_000;

// Locked to the HTTP 400 detail in backend/main.py. The form shows this
// sentence before submit; adaptText throws it if the form is bypassed.
export const SOURCE_TOO_LONG_MESSAGE =
  "Texten är för lång (max 12 000 tecken). Korta ner den eller ladda upp ett kortare avsnitt.";

// Same cap as backend/file_parser.py MAX_IMAGE_BYTES. A larger photo is refused
// here so the request, and therefore Gemini, never starts. The sentence is
// locked to IMAGE_TOO_LARGE_DETAIL. Affects: InputForm.tsx and file_parser.py.
export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;

export const IMAGE_TOO_LARGE_MESSAGE =
  "Bilden är för stor (max 5 MB). Prova att beskära bilden eller ta en skärmdump med lägre upplösning.";

// Extension list matches ALLOWED_IMAGE_EXTENSIONS. MIME is not used: a phone
// export can be image/jpeg with a .jpg name, and the server keys off the name.
const IMAGE_EXTENSIONS = [".jpg", ".jpeg", ".png", ".webp"];

// Sentences the teacher may see. 500/503 never echo the response body: a proxy
// or the model client can put a traceback in `detail`. These match
// adapter_service.py for those statuses, and App.tsx for a dead connection or
// the deadline above, so the wording does not depend on which layer noticed.
// Affects: frontend/src/App.tsx (toSwedishErrorMessage) and
// frontend/src/__tests__/adaptApi.test.ts.
const TEACHER_WORKSHEET_FAILED =
  "Det gick inte att skapa elevbladet just nu. Försök igen om en stund.";
const TEACHER_SERVICE_OVERLOADED =
  "Tjänsten är tillfälligt överbelastad. Vänta en stund och försök igen.";
const TEACHER_NETWORK_FAILED =
  "Det gick inte att nå tjänsten just nu. Kontrollera din internetanslutning eller försök igen om en stund.";
const TEACHER_TIMEOUT =
  "Det tog för lång tid att skapa elevbladet. Försök igen om en stund.";
const TEACHER_GENERIC_FAILURE =
  "Något gick fel när elevbladet skulle skapas. Försök igen.";

// --- Helpers ---

// Decide whether the paste that would be sent is over the free-tier cap.
// A selected file replaces pasted text on the server, so that paste is not
// the source being measured. trim() matches source_text = text.strip() in
// backend/main.py, which runs before the length check.
// @param text Pasted source from the teacher form.
// @param file Upload that wins over pasted text when present.
// @returns True when this paste would be rejected with HTTP 400.
export function pastedSourceExceedsLimit(text: string, file: File | null): boolean {
  if (file !== null) {
    return false;
  }
  return text.trim().length > MAX_SOURCE_CHARS;
}

//*******************************************************************************
// A photo is identified by its extension, the same way file_parser.py decides
// to skip text extraction. ".jpeg" does not end with ".jpg".
// @param file Upload from the teacher form, or null when none is selected.
// @returns True for .jpg, .jpeg, .png, and .webp.
export function isImageUpload(file: File | null): boolean {
  if (file === null) {
    return false;
  }
  const name = file.name.toLowerCase();
  return IMAGE_EXTENSIONS.some((extension) => name.endsWith(extension));
}

//*******************************************************************************
// Decide whether the selected photo is over the 5 MB cap. Documents are not
// measured here; their text length is only known after extraction.
// @param file Upload from the teacher form, or null when none is selected.
// @returns True when this image would be rejected with HTTP 400.
export function imageExceedsLimit(file: File | null): boolean {
  return isImageUpload(file) && file !== null && file.size > MAX_IMAGE_BYTES;
}

//*******************************************************************************
// Convert typed teacher form state into a multipart FormData payload.
// @param formState Current teacher inputs, text mode, and scaffold toggles.
// @returns FormData ready for FastAPI's Form(...) and File(...) parameters.
function buildAdaptFormData(formState: AdaptationFormState): FormData {
  const formData = new FormData();

  formData.append("text", formState.text);
  if (formState.file) {
    formData.append("file", formState.file);
  }

  formData.append("grade", formState.grade);
  formData.append("subject", formState.subject);
  formData.append("text_language", formState.text_language);
  formData.append("support_language", formState.support_language);
  formData.append("text_mode", formState.text_mode);

  // FastAPI Form(bool) parses standard "true" and "false" strings.
  formData.append("include_glossary", String(formState.include_glossary));
  formData.append("include_questions", String(formState.include_questions));
  formData.append(
    "include_sentence_starters",
    String(formState.include_sentence_starters)
  );

  return formData;
}

//*******************************************************************************
// AbortController rejects with a DOMException, including our own 75s deadline.
// Match the name so that rejection is not treated as a dead connection
// (TypeError) or shown with the browser's English "aborted" text.
// @param err Value rejected by fetch or thrown while reading the response.
// @returns True when the failure is an abort.
function isAbortError(err: unknown): boolean {
  return (
    typeof err === "object" &&
    err !== null &&
    "name" in err &&
    err.name === "AbortError"
  );
}

//*******************************************************************************
// Map a failed HTTP status to a sentence the teacher can act on.
// 500 and 503 ignore the body. Other statuses may carry a Swedish `detail`
// string (the empty-source 400). A list in `detail` is a validation dump and
// stays hidden. Affects: backend/main.py status codes.
// @param response Failed fetch response from POST /api/adapt.
// @returns Swedish error message safe to show in the teacher UI.
async function readFailureMessage(response: Response): Promise<string> {
  if (response.status === 503) {
    return TEACHER_SERVICE_OVERLOADED;
  }
  if (response.status === 500) {
    return TEACHER_WORKSHEET_FAILED;
  }

  try {
    const errorData = (await response.json()) as { detail?: unknown };
    if (typeof errorData.detail === "string" && errorData.detail.trim().length > 0) {
      return errorData.detail;
    }
  } catch {
    // Non-JSON bodies stay on the generic teacher message.
  }

  return TEACHER_GENERIC_FAILURE;
}

//*******************************************************************************
// --- API Calls ---

// Send source text or an uploaded file to POST /api/adapt and return the worksheet.
// @param formState Validated teacher configuration from the input form.
// @returns Structured E-level worksheet matching AdaptationResponse.
// @throws Error with a Swedish message when the paste exceeds MAX_SOURCE_CHARS,
// the photo exceeds MAX_IMAGE_BYTES, the deadline elapses, the service is
// unreachable, or generation fails. HTTP 500/503 never include the raw body.
export async function adaptText(formState: AdaptationFormState): Promise<AdaptationResponse> {
  // Stop before fetch. The API would also reject these, but a cold start can
  // take most of a minute and the photo would still be refused.
  if (imageExceedsLimit(formState.file)) {
    throw new Error(IMAGE_TOO_LARGE_MESSAGE);
  }
  if (pastedSourceExceedsLimit(formState.text, formState.file)) {
    throw new Error(SOURCE_TOO_LONG_MESSAGE);
  }

  const body = buildAdaptFormData(formState);
  const controller = new AbortController();
  const timeoutId = setTimeout(() => {
    controller.abort();
  }, ADAPT_REQUEST_TIMEOUT_MS);

  try {
    // Omit manual Content-Type headers so the browser sets the multipart boundary automatically.
    const response = await fetch(`${API_BASE_URL}/api/adapt`, {
      method: "POST",
      body,
      signal: controller.signal,
    });

    if (!response.ok) {
      throw new Error(await readFailureMessage(response));
    }

    return (await response.json()) as AdaptationResponse;
  } catch (err) {
    // Translate transport failures before they reach App. HTTP Errors thrown
    // above are already Swedish and fall through the last branch.
    if (isAbortError(err)) {
      throw new Error(TEACHER_TIMEOUT);
    }
    if (err instanceof TypeError) {
      throw new Error(TEACHER_NETWORK_FAILED);
    }
    throw err;
  } finally {
    clearTimeout(timeoutId);
  }
}

//*******************************************************************************
