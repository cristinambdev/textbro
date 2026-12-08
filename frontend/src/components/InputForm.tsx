// Teacher configuration form for Textbro's E-level worksheet generator.
//
// Renders the source input (pasted text or in-memory file upload) together with
// grade, subject, language, text mode, and scaffold options (US1/US2). The
// component is fully controlled: App.tsx owns the AdaptationFormState and
// receives partial field updates through onChange, so no form library is used.
// Affects: frontend/src/App.tsx (owns formState/onChange/onSubmit),
// frontend/src/types/textbro.ts (AdaptationFormState, TextMode), backend/main.py
// (Form field names and defaults), and frontend/src/index.css (.no-print styles).

import type { ChangeEvent, SubmitEvent } from "react";
import type { AdaptationFormState, TextMode } from "../types/textbro";

// --- Props ---

interface InputFormProps {
  // Current teacher configuration, owned by App.tsx.
  readonly formState: AdaptationFormState;
  // True while adaptText() is in flight; disables resubmission.
  readonly isLoading: boolean;
  // Apply a partial change to the shared form state.
  readonly onChange: (updated: Partial<AdaptationFormState>) => void;
  // Trigger the adaptation request from the parent.
  readonly onSubmit: () => void;
}

// --- Options ---

// Grade labels mirror the wording in spec.md so backend prompts receive the
// exact strings teachers see in the UI (e.g. the en dash in "Åk 4–6").
const GRADE_OPTIONS = ["Åk 4–6", "Åk 7–9", "Gymnasiet", "SFI / Komvux"] as const;

// A select opens on click. The previous datalist stayed closed while the field
// already held a value, so the subject choices never appeared.
const SUBJECT_OPTIONS = [
  "SO / NO",
  "Engelska",
  "Spanska",
  "Tyska",
  "Franska",
  "Svenska",
  "Matematik",
];

const TEXT_LANGUAGE_OPTIONS = ["Svenska", "Engelska", "Spanska", "Tyska", "Franska"];

// "Målspråket" is sent literally; the backend prompt resolves it to the source
// language so glossary explanations follow the text being read.
const SUPPORT_LANGUAGE_OPTIONS = ["Svenska", "Målspråket"];

// Descriptions explain the pedagogical difference rather than restating the label,
// so a teacher can choose a mode without reading the spec.
const TEXT_MODE_OPTIONS: { value: TextMode; label: string; description: string }[] = [
  {
    value: "simplified",
    label: "Förenklad helhetstext",
    description: "Hela texten anpassas till E-nivå med underrubriker.",
  },
  {
    value: "chunked",
    label: "Uppdelad i delar",
    description: "3–5 korta avsnitt med kontrollfrågor direkt efter varje del.",
  },
  {
    value: "original",
    label: "Originaltext",
    description: "Texten bevaras ordagrant – endast ordlista och frågor läggs till.",
  },
];

// Mirrors the extensions accepted by backend/file_parser.py.
const ACCEPTED_FILE_TYPES = ".txt,.pdf,.docx";

// --- Helpers ---

// Read the first selected file from a file input change event.
// @param event Native change event fired by the file input.
// @returns The chosen file, or null when the picker was cancelled or emptied.
function getSelectedFile(event: ChangeEvent<HTMLInputElement>): File | null {
  return event.target.files?.[0] ?? null;
}
//*******************************************************************************

// --- Main Component ---

// Collect teacher choices and hand them to App.tsx without owning the request.
//
// @param formState Current teacher configuration, owned by App.tsx.
// @param isLoading True while adaptText() is in flight.
// @param onChange Apply a partial change to the shared form state.
// @param onSubmit Trigger the adaptation request from the parent.
// @returns The controlled configuration form.
export function InputForm({ formState, isLoading, onChange, onSubmit }: InputFormProps) {
  // The backend rejects empty requests, so the button stays disabled until the
  // teacher has pasted text or picked a file. This mirrors backend/main.py.
  const hasSourceText = formState.text.trim().length > 0 || formState.file !== null;

  // Submit the configuration to the parent without a browser page reload.
  // @param event Native form submit event.
  function handleSubmit(event: SubmitEvent<HTMLFormElement>): void {
    event.preventDefault();
    onSubmit();
  }
  //*******************************************************************************

  return (
    <form className="input-form no-print" onSubmit={handleSubmit}>
      <header className="form-header">
        <h2 className="form-title">Anpassa din text</h2>
        <p className="form-intro">
          Klistra in en text eller ladda upp en fil. Välj nivå, språk och vilket stöd
          eleverna behöver.
        </p>
      </header>

      {// --- Source Text & File (US1) ---
      }
      <section className="form-section">
        {/* The visible "Källtext" label is gone to keep the card compact; the
            aria-label preserves the accessible name for screen readers. */}
        <textarea
          id="source-text"
          className="text-input source-text"
          aria-label="Källtext"
          value={formState.text}
          rows={10}
          placeholder="Klistra in texten som ska anpassas här …"
          onChange={(event) => onChange({ text: event.target.value })}
        />

        <label className="form-label" htmlFor="source-file">
          … eller ladda upp en fil
        </label>
        <div className="file-row">
          <input
            id="source-file"
            className="file-input"
            type="file"
            accept={ACCEPTED_FILE_TYPES}
            onChange={(event) => onChange({ file: getSelectedFile(event) })}
          />
          {/* A native file input cannot colour just its filename, so the control's
              own text is collapsed in CSS and the name is shown as a palette chip. */}
          {formState.file && (
            <span className="file-name-chip">{formState.file.name}</span>
          )}
        </div>
        <p className="form-hint">
          Tillåtna format: .txt, .pdf och .docx. Filen bearbetas i minnet och sparas
          aldrig på disk.
        </p>

        {// Backend gives an uploaded file priority over pasted text; say so to
        // avoid surprises when both are provided.
        }
        {formState.file && formState.text.trim().length > 0 && (
          <p className="form-hint form-hint-warning">
            Du har både klistrat in text och valt en fil – filen används.
          </p>
        )}
        {!hasSourceText && (
          <p className="form-hint">Klistra in en text eller välj en fil för att fortsätta.</p>
        )}
      </section>

      {// --- Target Group, Subject & Languages (US1) ---
      }
      <section className="form-section">
        <div className="form-row">
          <div className="form-field">
            <label className="form-label" htmlFor="grade">
              Årskurs / nivå
            </label>
            <select
              id="grade"
              className="select-input"
              value={formState.grade}
              onChange={(event) => onChange({ grade: event.target.value })}
            >
              {GRADE_OPTIONS.map((option) => (
                <option key={option} value={option}>
                  {option}
                </option>
              ))}
            </select>
          </div>

          <div className="form-field">
            <label className="form-label" htmlFor="subject">
              Ämne
            </label>
            <select
              id="subject"
              className="select-input"
              value={formState.subject}
              onChange={(event) => onChange({ subject: event.target.value })}
            >
              {SUBJECT_OPTIONS.map((option) => (
                <option key={option} value={option}>
                  {option}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="form-row">
          <div className="form-field">
            <label className="form-label" htmlFor="text-language">
              Textens språk
            </label>
            <select
              id="text-language"
              className="select-input"
              value={formState.text_language}
              onChange={(event) => onChange({ text_language: event.target.value })}
            >
              {TEXT_LANGUAGE_OPTIONS.map((option) => (
                <option key={option} value={option}>
                  {option}
                </option>
              ))}
            </select>
          </div>

          <div className="form-field">
            <label className="form-label" htmlFor="support-language">
              Språk för stöd
            </label>
            <select
              id="support-language"
              className="select-input"
              value={formState.support_language}
              onChange={(event) => onChange({ support_language: event.target.value })}
            >
              {SUPPORT_LANGUAGE_OPTIONS.map((option) => (
                <option key={option} value={option}>
                  {option}
                </option>
              ))}
            </select>
            <p className="form-hint">
              Ordförklaringar och frågor skrivs på detta språk.
            </p>
          </div>
        </div>
      </section>

      {// --- Text Mode (US2) ---
      }
      <section className="form-section">
        <fieldset className="form-fieldset">
          <legend className="form-legend">Textläge</legend>
          <div className="mode-options">
            {TEXT_MODE_OPTIONS.map((option) => (
              <label
                key={option.value}
                className={`mode-option mode-option-${option.value}${
                  formState.text_mode === option.value ? " mode-option-active" : ""
                }`}
              >
                <input
                  className="mode-radio"
                  type="radio"
                  name="text_mode"
                  value={option.value}
                  checked={formState.text_mode === option.value}
                  onChange={() => onChange({ text_mode: option.value })}
                />
                <span className="mode-text">
                  <strong>{option.label}</strong>
                  <span className="mode-description">{option.description}</span>
                </span>
              </label>
            ))}
          </div>
        </fieldset>
      </section>

      {// --- Optional Scaffolds (US2) ---
      }
      <section className="form-section">
        <fieldset className="form-fieldset">
          <legend className="form-legend">Stöd i elevbladet</legend>
          <div className="toggle-group">
            <label className="toggle-option">
              <input
                type="checkbox"
                checked={formState.include_glossary}
                onChange={(event) => onChange({ include_glossary: event.target.checked })}
              />
              <span className="toggle-text">
                <strong>Ordlista</strong>
                <span className="toggle-description">
                  5–8 viktiga begrepp förklaras inför läsningen.
                </span>
              </span>
            </label>

            <label className="toggle-option">
              <input
                type="checkbox"
                checked={formState.include_questions}
                onChange={(event) => onChange({ include_questions: event.target.checked })}
              />
              <span className="toggle-text">
                <strong>Läsförståelsefrågor</strong>
                <span className="toggle-description">
                  Frågor på E-nivå efter texten (gäller inte uppdelat läge, som alltid
                  har kontrollfrågor).
                </span>
              </span>
            </label>

            <label className="toggle-option">
              <input
                type="checkbox"
                checked={formState.include_sentence_starters}
                onChange={(event) =>
                  onChange({ include_sentence_starters: event.target.checked })
                }
              />
              <span className="toggle-text">
                <strong>Meningsstartare</strong>
                <span className="toggle-description">
                  En inledning per fråga som hjälper eleven att börja svara.
                </span>
              </span>
            </label>
          </div>
        </fieldset>
      </section>

      {// --- Submit ---
      }
      <div className="form-actions">
        <button
          type="submit"
          className="primary-btn submit-btn"
          disabled={isLoading || !hasSourceText}
          aria-busy={isLoading}
        >
          {isLoading ? "Anpassar texten …" : "Anpassa till E-nivå"}
        </button>
      </div>
    </form>
  );
}
//*******************************************************************************
