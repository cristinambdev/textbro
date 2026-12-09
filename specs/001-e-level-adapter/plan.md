# Technical Plan: 001 - Modular E-Level Reading Comprehension Adapter

**Spec**: `specs/001-e-level-adapter/spec.md`
**Constraints**: `constitution.md` (RAM-only processing, zero external UI/HTTP libraries) & `AGENTS.md` (header docstrings with `Affects:`)

## Architecture Overview
- **Backend (`backend/`)**: Stateless FastAPI service (`main.py`) parsing `.txt`, `.pdf`, and `.docx` in RAM (`file_parser.py`) and calling Gemini structured output (`adapter_service.py`) to return `AdaptationResponse` (`schemas.py`).
- **Frontend (`frontend/src/`)**: Single-page React + TypeScript app using native `fetch`/`FormData` (`services/adaptApi.ts`) and plain CSS with `@media print` (`index.css`).

## Input constraint
Source text is capped at 12,000 characters (`MAX_SOURCE_CHARS = 12_000` in `backend/main.py`) to protect free-tier latency and token limits. After pasted text or extracted `.txt` / `.pdf` / `.docx` text is resolved and stripped, `adapt_text` returns HTTP 400 and does not call `generate_adaptation` when the length is greater than 12,000. The teacher form (`InputForm.tsx`, `adaptApi.ts`) uses the same cap so an oversized paste is blocked before the request. An uploaded file still replaces pasted text and is measured only after in-memory extraction.

## Frontend Module & Contract Design

1. **`src/types/textbro.ts`** (Data Contracts)
   - Defines `TextMode` (`"simplified" | "chunked" | "original"`), `AdaptationFormState`, `GlossaryItem`, `ComprehensionQuestion`, `TextChunk`, and `AdaptationResponse`.

2. **`src/services/adaptApi.ts`** (HTTP Client)
   - Exports `adaptText(formState: AdaptationFormState): Promise<AdaptationResponse>` posting `multipart/form-data` to `http://127.0.0.1:8000/api/adapt`.

3. **`src/components/InputForm.tsx`** (Teacher Configuration — `US1`, `US2`)
   - **Props (`InputFormProps`)**:
     - `formState: AdaptationFormState`
     - `isLoading: boolean`
     - `onChange: (updated: Partial<AdaptationFormState>) => void`
     - `onSubmit: () => void`
   - **Behavior**: Renders source text `<textarea>`, file upload (`.txt`, `.pdf`, `.docx`), grade/subject/language inputs, `text_mode` radio options (`simplified`, `chunked`, `original`), and scaffold checkboxes (`include_glossary`, `include_questions`, `include_sentence_starters`). Wrapped in `.no-print`.

4. **`src/components/WorksheetPreview.tsx`** (Printable A4 Worksheet — `US3`)
   - **Props (`WorksheetPreviewProps`)**:
     - `worksheet: AdaptationResponse`
     - `subject: string`
     - `grade: string`
   - **Behavior**: Renders screen-only `.no-print` toolbar (`Kopiera text` clipboard copy + `window.print()` PDF export) and `.worksheet-sheet` A4 document (student name/date header, title, optional glossary, chunked or continuous text, comprehension questions with sentence starters and ruled writing lines).

5. **`src/App.tsx`** (Root State Orchestrator — `US1`–`US3`)
   - Owns `formState`, `worksheet`, `isLoading`, and `error` state.
   - Provides a one-click sample text button (`US1`), passes state/handlers to `InputForm`, displays Swedish error messages on API failure, and renders `WorksheetPreview` when `worksheet` is present.

6. **`src/index.css`** (Screen & Print Styling — `US3`)
   - Plain CSS styling the form, toolbar, and A4 worksheet card on screen, plus `@media print` rules hiding `.no-print` elements and formatting `.worksheet-sheet` cleanly for A4 PDF output.

7. **`US4` Worksheet Editing Contract (`App.tsx`, `WorksheetPreview.tsx`, `index.css`)**
   - **State Ownership (`frontend/src/App.tsx`):** Owns `worksheet: AdaptationResponse | null` and passes `onUpdateWorksheet: (updated: AdaptationResponse) => void` to `WorksheetPreview`. Submitting a new adaptation replaces `worksheet` with the fresh API response.
   - **`WorksheetPreviewProps` (`frontend/src/components/WorksheetPreview.tsx`):**
     ```ts
     interface WorksheetPreviewProps {
       worksheet: AdaptationResponse;
       subject: string;
       grade: string;
       onUpdateWorksheet: (updated: AdaptationResponse) => void;
     }
     ```
   - **Local UI State (`WorksheetPreview.tsx`):** Holds `isEditing: boolean` (`false` by default) and renders controlled `<input>` / `<textarea>` fields (no `contentEditable`, no external libraries) that call `onUpdateWorksheet` on change.
   - **Styling & Print Hooks (`frontend/src/index.css`):** `.sheet-title-input` and `.sheet-text-editor` match `.worksheet-sheet` serif typography on screen and strip input borders/background in `@media print`.

   - **Clear Input & File Reset (`US5`):** `InputForm.tsx` holds a `fileInputRef = useRef<HTMLInputElement | null>(null)` to reset the native `<input type="file">` element (`fileInputRef.current.value = ""`) whenever the file is removed or `"Rensa"` is clicked. `App.tsx` provides `onClearInput` (resetting `text: ""`, `file: null`, and `error: null`) and `onClearFile` (resetting `file: null` and `error: null`).
