// Teacher configuration form for Trisco's E-level worksheet generator.

// Renders the source input (pasted text or in-memory file upload) together with
// grade, subject, language, text mode, and scaffold options (US1/US2/US5). The
// component is fully controlled: App.tsx owns the AdaptationFormState and
// receives partial field updates through onChange, so no form library is used.
// "Rensa text" and "Ta bort fil" call the parent so grade, subject, language,
// mode, and scaffolds stay put. The file input ref empties the native picker
// when App drops the file, including after the sample-text button.
// Affects: frontend/src/App.tsx (owns formState/onChange/onSubmit/onClearText/
// onClearFile), frontend/src/types/textbro.ts (AdaptationFormState, TextMode),
// frontend/src/services/adaptApi.ts (MAX_SOURCE_CHARS, MAX_IMAGE_BYTES, same
// caps as the API), backend/main.py (Form field names, defaults, the
// 12,000-character guard, and the 5 MB image guard), backend/file_parser.py
// (allowed image extensions), and frontend/src/index.css
// (.clear-btn, .source-text-header, .file-row, .no-print).

import { useEffect, useRef, type ChangeEvent, type SubmitEvent } from "react";
import {
  IMAGE_TOO_LARGE_MESSAGE,
  MAX_SOURCE_CHARS,
  SOURCE_TOO_LONG_MESSAGE,
  imageExceedsLimit,
  pastedSourceExceedsLimit,
} from "../services/adaptApi";
import type { AdaptationFormState, TextMode } from "../types/textbro";

// --- Props ---

interface InputFormProps {
  // Current teacher configuration, owned by App.tsx.
  readonly formState: AdaptationFormState;
  // True while adaptText() is in flight; disables resubmission.
  readonly isLoading: boolean;
  // Apply a partial change to the shared form state.
  readonly onChange: (updated: Partial<AdaptationFormState>) => void;
  // Wipe pasted text only. The upload and class settings stay (US5).
  readonly onClearText: () => void;
  // Remove only the upload. Pasted text and class settings stay (US5).
  readonly onClearFile: () => void;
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

// Mirrors the extensions accepted by backend/file_parser.py, plus the image
// MIME types so a phone picker that filters on type still offers photos.
const ACCEPTED_FILE_TYPES =
  ".txt,.pdf,.docx,.jpg,.jpeg,.png,.webp,image/jpeg,image/png,image/webp";

// --- Helpers ---

// Read the first selected file from a file input change event.
// @param event Native change event fired by the file input.
// @returns The chosen file, or null when the picker was cancelled or emptied.
function getSelectedFile(event: ChangeEvent<HTMLInputElement>): File | null {
  return event.target.files?.[0] ?? null;
}

//*******************************************************************************
// Show the length the API will measure, grouped as in the Swedish limit sentence.
// The caller passes text.trim().length so the counter matches backend/main.py.
// @param count Character length after trim.
// @returns A label such as "12 001 / 12 000 tecken".
function formatSourceCharCount(count: number): string {
  const group = (value: number): string =>
    String(value).replace(/\B(?=(\d{3})+(?!\d))/g, " ");
  return `${group(count)} / ${group(MAX_SOURCE_CHARS)} tecken`;
}

//*******************************************************************************
// --- Main Component ---

// Collect teacher choices and hand them to App.tsx without owning the request.
//
// @param formState Current teacher configuration, owned by App.tsx.
// @param isLoading True while adaptText() is in flight.
// @param onChange Apply a partial change to the shared form state.
// @param onClearText Wipe pasted text only. The upload and class settings stay.
// @param onClearFile Remove only the upload. Pasted text and class settings stay.
// @param onSubmit Trigger the adaptation request from the parent.
// @returns The controlled configuration form.
export function InputForm({
  formState,
  isLoading,
  onChange,
  onClearText,
  onClearFile,
  onSubmit,
}: InputFormProps) {
  // The backend rejects empty requests, so the button stays disabled until the
  // teacher has pasted text or picked a file. This mirrors backend/main.py.
  const hasSourceText = formState.text.trim().length > 0 || formState.file !== null;
  // trim() matches source_text = text.strip() before the length check. A file
  // replaces the paste, so a long unused paste does not block Anpassa.
  const sourceCharCount = formState.text.trim().length;
  const pasteExceedsLimit = pastedSourceExceedsLimit(formState.text, formState.file);
  // A selected photo replaces the paste, so the character warning hides and
  // this size warning takes its place. Exactly 5 MB is still allowed.
  const imageTooLarge = imageExceedsLimit(formState.file);
  // Setting file to null does not clear a native file input, so the same path
  // could not be chosen again. App.tsx owns the null; this ref only resets the DOM.
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Empty the native picker whenever the parent drops the file. Covers
  // "Ta bort fil" and the sample-text handler, which also sets file to null.
  useEffect(() => {
    if (formState.file === null && fileInputRef.current !== null) {
      fileInputRef.current.value = "";
    }
  }, [formState.file]);

  // Submit the configuration to the parent without a browser page reload.
  // The button is already disabled for an empty source and for a paste over
  // MAX_SOURCE_CHARS. A submit event can still fire while that control is
  // disabled, so the same check keeps the API call from starting.
  // @param event Native form submit event.
  function handleSubmit(event: SubmitEvent<HTMLFormElement>): void {
    event.preventDefault();
    if (isLoading || !hasSourceText || pasteExceedsLimit || imageTooLarge) {
      return;
    }
    onSubmit();
  }

  //*******************************************************************************
  return (
    <form className="input-form no-print" onSubmit={handleSubmit}>
      <header className="form-header">
        <h2 className="form-title">Anpassa din text</h2>
        <p className="form-intro">
          Klistra in en text, ladda upp en fil eller en bild av sidan. Välj nivå, språk
          och vilket stöd eleverna behöver.
        </p>
      </header>

      {// --- Source Text & File (US1) ---
      }
      <section className="form-section">
        {/* Shown only while there is text to clear, so an empty card stays compact.
            The field name stays on the textarea via aria-label. */}
        {formState.text.length > 0 && (
          <div className="source-text-header">
            <p
              className={`form-hint source-char-count${
                pasteExceedsLimit ? " source-char-count-over" : ""
              }`}
              aria-live="polite"
            >
              {formatSourceCharCount(sourceCharCount)}
            </p>
            <button
              type="button"
              className="clear-btn"
              onClick={onClearText}
              disabled={isLoading}
            >
              Rensa text
            </button>
          </div>
        )}
        <textarea
          id="source-text"
          className="text-input source-text"
          aria-label="Källtext"
          aria-invalid={pasteExceedsLimit}
          aria-describedby={pasteExceedsLimit ? "source-text-limit" : undefined}
          value={formState.text}
          rows={10}
          placeholder="Klistra in texten som ska anpassas här …"
          disabled={isLoading}
          onChange={(event) => onChange({ text: event.target.value })}
        />
        {pasteExceedsLimit && (
          <p id="source-text-limit" className="form-hint form-hint-warning" role="alert">
            {SOURCE_TOO_LONG_MESSAGE}
          </p>
        )}

        {/* Not a label: #source-file already has the "Välj fil" label, and a
            second label would give the control two accessible names. */}
        <span className="form-label">… eller ladda upp en fil</span>
        <div className="file-row">
          {/* .file-input is clipped in index.css; this label is the visible
              "Välj fil" control and still opens the native picker. */}
          <label className="file-picker-btn">
            <span>Välj fil</span>
            <input
              ref={fileInputRef}
              id="source-file"
              className="file-input"
              type="file"
              accept={ACCEPTED_FILE_TYPES}
              aria-invalid={imageTooLarge}
              aria-describedby={imageTooLarge ? "source-image-limit" : undefined}
              disabled={isLoading}
              onChange={(event) => onChange({ file: getSelectedFile(event) })}
            />
          </label>
          {/* A native file input cannot colour just its filename, so the control's
              own text is collapsed in CSS and the name is shown as a palette chip.
              "Ta bort fil" clears only the upload; pasted text stays. */}
          {formState.file && (
            <>
              <span className="file-name-chip">{formState.file.name}</span>
              <button
                type="button"
                className="clear-btn"
                onClick={onClearFile}
                disabled={isLoading}
              >
                Ta bort fil
              </button>
            </>
          )}
        </div>
        {imageTooLarge && (
          <p id="source-image-limit" className="form-hint form-hint-warning" role="alert">
            {IMAGE_TOO_LARGE_MESSAGE}
          </p>
        )}
        <p className="form-hint">
          Tillåtna format: .txt, .pdf, .docx, .jpg, .png och .webp. Text högst 12 000 tecken, bilder högst 5 MB.
        </p>
        <p className="form-hint">
          Filen sparas inte. Den används bara för att skapa elevbladet.
        </p>

        {/* Backend gives an uploaded file priority over pasted text; say so to
        avoid surprises when both are provided. */}

        {formState.file && formState.text.trim().length > 0 && (
          <p className="form-hint form-hint-warning">
            Du har både klistrat in text och valt en fil – filen används.
          </p>
        )}

      </section>

      {/* --- Target Group, Subject & Languages (US1) --- */}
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
              disabled={isLoading}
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
              disabled={isLoading}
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
              disabled={isLoading}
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
              disabled={isLoading}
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
                aria-label={option.label}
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
                  disabled={isLoading}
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
            <label className="toggle-option" aria-label="Ordlista">
              <input
                type="checkbox"
                checked={formState.include_glossary}
                disabled={isLoading}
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
              {/* Chunked mode always places check-in questions after each section,
                  so this end-of-text toggle does not apply. */}
              <input
                type="checkbox"
                aria-label="Läsförståelsefrågor"
                checked={formState.include_questions}
                disabled={isLoading || formState.text_mode === "chunked"}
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
                aria-label="Meningsstartare"
                checked={formState.include_sentence_starters}
                disabled={isLoading}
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
          disabled={isLoading || !hasSourceText || pasteExceedsLimit || imageTooLarge}
          aria-busy={isLoading}
        >
          {isLoading ? "Anpassar texten …" : "Anpassa"}
        </button>
      </div>
    </form>
  );
}
//*******************************************************************************
