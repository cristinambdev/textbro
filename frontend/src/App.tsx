// Root state for Textbro's E-level worksheet generator (US1–US4).
//
// Owns the teacher form, the latest worksheet, and the loading/error status so
// InputForm stays controlled and WorksheetPreview renders only after adaptText()
// succeeds. The sample button satisfies constitution.md Rule 3: a reviewer can
// try the app without preparing a file. US4 edits flow back up through
// onUpdateWorksheet and live only in this React state (constitution.md Rule 4);
// a new submission replaces them with the fresh API response.
// Affects: frontend/src/components/InputForm.tsx (formState/onChange/onSubmit),
// frontend/src/components/WorksheetPreview.tsx (worksheet, subject, grade, onUpdateWorksheet),
// frontend/src/services/adaptApi.ts (adaptText), frontend/index.html (favicon),
// frontend/public/textbro_logo.png (shared brand mark), and frontend/src/main.tsx.

import { useState } from "react";
import { InputForm } from "./components/InputForm";
import { WorksheetPreview } from "./components/WorksheetPreview";
import { adaptText } from "./services/adaptApi";
import type { AdaptationFormState, AdaptationResponse } from "./types/textbro";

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

// --- Helpers ---

// Turn a failed adaptText() call into a Swedish message for the teacher.
//
// @param err Value caught from adaptText() or a network failure.
// @returns A Swedish sentence. HTTP errors already carry a Swedish detail from the API.
function toSwedishErrorMessage(err: unknown): string {
  // fetch() rejects with TypeError when the backend cannot be reached. That
  // message is English, so replace it before it reaches the teacher.
  if (err instanceof TypeError) {
    return "Kunde inte nå servern. Kontrollera att backend körs och försök igen.";
  }
  if (err instanceof Error && err.message.trim().length > 0) {
    return err.message;
  }
  return "Något gick fel vid anpassningen av texten.";
}
//*****************************

// --- Main Component ---

// Hold form, worksheet, loading, and error state and pass them to the child views.
//
// @returns The sample-text header, the teacher form, status text, and the worksheet.
export function App() {
  const [formState, setFormState] = useState<AdaptationFormState>(INITIAL_FORM_STATE);
  const [worksheet, setWorksheet] = useState<AdaptationResponse | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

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
  //*****************************

  // Apply one field change from InputForm without letting the form own the state.
  //
  // @param updated Fields the teacher just changed.
  function handleFormChange(updated: Partial<AdaptationFormState>): void {
    setFormState((current) => ({ ...current, ...updated }));
  }
  //*****************************

  // Ask the backend for a worksheet and keep the previous sheet if the call fails.
  async function handleSubmit(): Promise<void> {
    if (isLoading) {
      return;
    }

    setIsLoading(true);
    setError(null);

    try {
      const result = await adaptText(formState);
      setWorksheet(result);
    } catch (err) {
      setError(toSwedishErrorMessage(err));
    } finally {
      setIsLoading(false);
    }
  }
  //*****************************

  // Accept the teacher's inline edits from WorksheetPreview (US4). The whole
  // worksheet is replaced rather than patched so the child stays a pure view
  // and "Kopiera text" / print always read this single source of truth.
  //
  // @param updated Worksheet with edited title, text, or chunk fields.
  function handleUpdateWorksheet(updated: AdaptationResponse): void {
    setWorksheet(updated);
  }
  //*****************************

  return (
    <main>
      <header className="app-header no-print">
        <div className="app-brand">
          {/* alt stays empty because the adjacent h1 already names the product;
              a duplicate label would only repeat "Textbro" to screen readers. */}
          <img
            className="app-logo"
            src="/textbro_logo.png"
            alt=""
            width={96}
            height={64}
          />
          <div>
            <h1>Textbro</h1>
            <p>Anpassa skoltexter till E-nivå.</p>
          </div>
        </div>
        <button type="button" className="secondary-btn" onClick={handleUseSampleText}>
          Testa med exempeltext
        </button>
      </header>

      <InputForm
        formState={formState}
        isLoading={isLoading}
        onChange={handleFormChange}
        onSubmit={() => {
          void handleSubmit();
        }}
      />

      {isLoading && (
        <p className="app-status no-print" role="status">
          Anpassar texten …
        </p>
      )}

      {error && (
        <p className="app-error no-print" role="alert">
          {error}
        </p>
      )}

      {worksheet && (
        <WorksheetPreview
          worksheet={worksheet}
          subject={formState.subject}
          grade={formState.grade}
          onUpdateWorksheet={handleUpdateWorksheet}
        />
      )}
    </main>
  );
}
//*****************************

export default App;
