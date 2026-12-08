// HTTP client for communicating with Textbro's FastAPI backend.
//
// Uses native browser fetch() and FormData so text inputs and binary file
// uploads (.txt, .pdf, .docx) share a single multipart request without extra
// HTTP client dependencies.
// Affects: frontend/src/App.tsx (caller) and backend/main.py (POST /api/adapt).

import type { AdaptationFormState, AdaptationResponse } from "../types/textbro";

// --- Constants ---
const API_BASE_URL = "http://127.0.0.1:8000";

// --- Helpers ---

// Convert typed teacher form state into a multipart FormData payload.
//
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
//
// @param formState Validated teacher configuration from the input form.
// @returns Structured E-level worksheet matching AdaptationResponse.
// @throws Error with a Swedish message if validation or AI generation fails.
export async function adaptText(formState: AdaptationFormState): Promise<AdaptationResponse> {
  const body = buildAdaptFormData(formState);

  // Omit manual Content-Type headers so the browser sets the multipart boundary automatically.
  const response = await fetch(`${API_BASE_URL}/api/adapt`, {
    method: "POST",
    body,
  });

  if (!response.ok) {
    let errorMessage = "Något gick fel vid anpassningen av texten.";
    try {
      const errorData = (await response.json()) as { detail?: string };
      if (errorData.detail) {
        errorMessage = errorData.detail;
      }
    } catch {
      // Keep default Swedish error message if the server response is not JSON.
    }
    throw new Error(errorMessage);
  }

  return (await response.json()) as AdaptationResponse;
}
//*******************************************************************************
