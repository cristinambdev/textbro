/**
 * Shared TypeScript contracts for Textbro's worksheet generator UI.
 *
 * Mirrors the Pydantic models in backend/schemas.py so API payloads and UI
 * components share identical field names and nullability rules.
 * Influences: frontend/src/App.tsx, frontend/src/components/*, and backend/schemas.py.
 */

// --- Domain Types ---

/** Supported text adaptation modes offered to the teacher. */
export type TextMode = "simplified" | "chunked" | "original";

/** Single key term and its explanation or translation in the chosen support language. */
export interface GlossaryItem {
  term: string;
  explanation: string;
}

/** Single E-level comprehension question with optional sentence starter scaffolding. */
export interface ComprehensionQuestion {
  question: string;
  question_type: string;
  sentence_starter: string | null;
}

/** Short text segment paired with immediate check-in questions (used in 'chunked' mode). */
export interface TextChunk {
  heading: string;
  text: string;
  questions: ComprehensionQuestion[];
}

// --- API Response Contract ---

/** Complete worksheet payload returned by POST /api/adapt. */
export interface AdaptationResponse {
  adapted_title: string;
  /** Populated in 'simplified' and 'original' modes; null when text_mode is 'chunked'. */
  adapted_text: string | null;
  /** Populated with 3–5 blocks only when text_mode is 'chunked'. */
  chunks: TextChunk[];
  /** Populated with 5–8 terms when include_glossary is enabled. */
  glossary: GlossaryItem[];
  /** Populated with overall E-level questions when include_questions is enabled (non-chunked). */
  questions: ComprehensionQuestion[];
}

// --- Form State Types ---

/** Teacher configuration state sent as multipart/form-data to POST /api/adapt. */
export interface AdaptationFormState {
  text: string;
  file: File | null;
  grade: string;
  subject: string;
  text_language: string;
  support_language: string;
  text_mode: TextMode;
  include_glossary: boolean;
  include_questions: boolean;
  include_sentence_starters: boolean;
}
