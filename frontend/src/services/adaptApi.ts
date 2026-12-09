// HTTP client for communicating with Trisco's FastAPI backend.
// Uses native browser fetch() and FormData so text inputs and binary file
// uploads (.txt, .pdf, .docx) share a single multipart request without extra
// HTTP client dependencies.
// Affects: frontend/src/App.tsx (adaptText caller and the silent GET /health
// warm-up, which reuses API_BASE_URL) and backend/main.py (POST /api/adapt).

import type { AdaptationFormState, AdaptationResponse } from "../types/textbro";

// --- Constants ---

// Shared host for adapt calls and the page-load health ping. One constant so
// a future base URL change cannot wake a different server than the one that
// adapts text. Affects: frontend/src/App.tsx.
export const API_BASE_URL = "http://127.0.0.1:8000";

// Free-tier hosts sleep the API process. 75s covers that cold start plus Gemini
// generation; a shorter wait aborts a request that would still have succeeded.
// Affects: frontend/src/App.tsx (AbortError copy in toSwedishErrorMessage).
const ADAPT_REQUEST_TIMEOUT_MS = 75000;

// --- Helpers ---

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
// --- API Calls ---

// Send source text or an uploaded file to POST /api/adapt and return the worksheet.
// @param formState Validated teacher configuration from the input form.
// @returns Structured E-level worksheet matching AdaptationResponse.
// @throws DOMException named AbortError when the 75s budget elapses, Error with a
// Swedish message if validation or AI generation fails, or TypeError if the
// backend cannot be reached at all.
export async function adaptText(formState: AdaptationFormState): Promise<AdaptationResponse> {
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
      // FastAPI validation errors put a list in `detail`. Only a plain string
      // is safe to show; a list would put field names in front of the teacher.
      let errorMessage = "Något gick fel när elevbladet skulle skapas. Försök igen.";
      try {
        const errorData = (await response.json()) as { detail?: unknown };
        if (typeof errorData.detail === "string" && errorData.detail.trim().length > 0) {
          errorMessage = errorData.detail;
        }
      } catch {
        // Keep the teacher-facing message when the body is not JSON.
      }
      throw new Error(errorMessage);
    }

    return (await response.json()) as AdaptationResponse;
  } finally {
    clearTimeout(timeoutId);
  }
}

//*******************************************************************************
