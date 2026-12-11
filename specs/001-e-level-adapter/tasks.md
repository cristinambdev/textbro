# Tasks: E-Level Text Adapter (Trisco)

**Input**: Design documents from `/specs/001-e-level-adapter/` (`spec.md`, `plan.md`)
**Constraints**: `constitution.md` (RAM-only processing, minimal dependencies) & `AGENTS.md` (header docstrings, impact notes)

---

## Phase 1: Backend Foundation

- [x] **T001** Define Pydantic request/response contracts in `backend/schemas.py` (`AdaptationResponse`, `GlossaryItem`, `ComprehensionQuestion`, `TextChunk`).
  - *Verify*: `python -c "import schemas"` exits cleanly.
- [x] **T002** Implement in-memory `.txt`, `.pdf`, and `.docx` text extraction in `backend/file_parser.py` using `BytesIO` only (zero disk writes).
  - *Verify*: Unsupported extensions raise HTTP 400; valid bytes return extracted string.
- [x] **T003** Implement Gemini structured-output prompt and pedagogical rules in `backend/adapter_service.py` supporting `simplified`, `chunked`, and `original` modes.
  - *Verify*: Returns schema-valid JSON matching target grade, subject, and languages.
- [x] **T004** Expose `GET /api/health` and `POST /api/adapt` with local CORS in `backend/main.py` and configure `backend/.env` (gitignored).
  - *Verify*: `GET /api/health` returns `{"status":"ok"}` and `POST /api/adapt` succeeds in `/docs`.

---

## Phase 2: Frontend Scaffolding & Components

- [x] **T005** Scaffold Vite + React + TypeScript with Oxlint in `frontend/` and remove boilerplate SVG assets.
- [x] **T006** Mirror Pydantic schemas in `frontend/src/types/textbro.ts`.
- [x] **T007** Implement native `fetch` + `FormData` client in `frontend/src/services/adaptApi.ts`.
- [x] **T008** Build teacher configuration form in `frontend/src/components/InputForm.tsx` (paste/file input, grade/subject/language fields, text mode selector, scaffold toggles).
- [x] **T009** Build printable A4 worksheet preview in `frontend/src/components/WorksheetPreview.tsx`.

---

## Phase 3: Integration, Print Styles & Acceptance Verification

- [x] **T010** Wire form state, sample text button (`US1`), loading/error states, and `WorksheetPreview` rendering in `frontend/src/App.tsx`.
  - *Verify*: Clicking "Fyll i exempeltext" populates a Swedish sample passage; submitting calls `adaptText()`, shows a loading state, displays Swedish errors on failure, and renders `WorksheetPreview` on success.
- [x] **T011** Add screen layout and A4 `@media print` rules in `frontend/src/index.css`.
  - *Verify*: `.no-print` elements (`InputForm`, toolbar) disappear in browser Print Preview (`Ctrl + P`), and `.worksheet-sheet` formats cleanly on A4 paper.
- [x] **T012** Run end-to-end acceptance checks against `spec.md`:
  - [x] Pasted Swedish text in `simplified` mode with glossary + questions + sentence starters.
  - [x] `chunked` mode renders 3–5 sections with inline check-in questions.
  - [x] `original` mode preserves source text verbatim while generating scaffolds.
  - [x] `.pdf` and `.docx` uploads process in RAM and render worksheets cleanly.

- [x] **T013** Install `quill` in `frontend/`, create `frontend/src/utils/worksheetHtml.ts` (`worksheetToHtml` / `htmlToPlainText`) and `frontend/src/components/QuillEditor.tsx`, and wire `"Redigera elevblad"` / `"Klar"` WYSIWYG editing into `frontend/src/components/WorksheetPreview.tsx`.
  - *Verify*: Clicking `"Redigera elevblad"` keeps the formatted sheet on screen and reveals `+ Bild` on each reading heading and paragraph. `"Klar"` hides those buttons. **Kopiera text** copies clean plain text without HTML tags.
- [x] **T014** Style the Quill toolbar and A4 sheet integration in `frontend/src/index.css` (hiding `.ql-toolbar` and editor borders in `@media print`), render the reading passage in a distinct framed reading box (`.reading-body` in the structured view; fused `<blockquote>` lines emitted by `frontend/src/utils/worksheetHtml.ts` in the Quill editor and "Klar" view), and verify `US4` end-to-end across `simplified`, `chunked`, and `original` modes.
  - *Verify*: Edited colors, fonts, and text print cleanly on A4 paper (`Ctrl + P`) with zero toolbar or container borders even if printed while edit mode is open; the reading box frame is identical before editing, while editing, after `"Klar"`, and in the PDF.
- [x] **T015** Implement `US5` input and file reset controls (`"Rensa"` button in `.form-actions`, `"Ta bort fil"` button when a file is attached, and `fileInputRef` native input reset) in `frontend/src/components/InputForm.tsx` and `frontend/src/App.tsx`.
  - *Verify*: Pasting text and selecting a `.pdf`/`.docx` file, then clicking `"Ta bort fil"` or `"Rensa"`, clears the native file picker and textarea without reloading the page while keeping grade/subject/language settings intact.
- [ ] **T016** Add a 12,000-character source-text limit guard (`MAX_SOURCE_CHARS = 12_000`) across `backend/main.py`, the teacher form, and tests, so oversized pasted text and extracted `.txt`, `.pdf`, and `.docx` files never call Gemini.
  - *Verify*: A source longer than 12,000 characters returns HTTP 400 with `Texten är för lång (max 12 000 tecken). Korta ner den eller ladda upp ett kortare avsnitt.` and `generate_adaptation` is not called. Exactly 12,000 characters is still accepted. The form shows the same Swedish warning and does not submit an oversized paste.
- [x] **T017** Set a dynamic worksheet `document.title` in `frontend/src/App.tsx` so Save-as-PDF is named `"Trisco - <source>"`, and cover the formatting in `frontend/src/__tests__/`.
  - *Verify*: Before submission the tab title stays `Trisco – Textanpassning, ordlistor och läsförståelse i ett steg`. After a successful adapt, the title uses the uploaded filename without its extension, otherwise the worksheet title or chunk heading, otherwise the first sentence of the pasted text, otherwise `Elevblad`. Characters in `/ \ : * ? " < > |` become `-`, and the source label is capped at 60 characters. Unmounting restores the default title. `npm test`, `npm run build`, and `npm run lint` pass.
- [x] **T018** Accept `.jpg`, `.jpeg`, `.png`, and `.webp` source images (max 5 MB) and send the bytes plus MIME type to Gemini without text extraction.
  - *Verify*: A `.png` or `.jpg` within 5 MB reaches `generate_content` as `types.Part.from_bytes`. A larger image returns HTTP 400 with `Bilden är för stor (max 5 MB). Prova att beskära bilden eller ta en skärmdump med lägre upplösning.` and Gemini is not called. `original` mode transcribes the image into `adapted_text` and still returns glossary, questions, and sentence starters. An image with no legible text returns HTTP 400 with `Det gick inte att läsa någon text från bilden. Prova en skarpare bild eller klistra in texten i stället.` The form lists those formats and shows the same size warning before submit. `pytest`, `npm test`, `npm run build`, and `npm run lint` pass.
- [x] **T019** Add multi-slot worksheet visual scaffolding and image-picker integration in `frontend/src/components/WorksheetPreview.tsx` and `frontend/src/index.css`.
  - *Verify*: `+ Bild` is hidden until the teacher clicks `Redigera elevblad`. The action bar has no `+ Bild` button. After that click, each Ordlista word, chunk, question, and each reading section (heading plus its paragraphs) has one `+ Bild`, and that button opens the picker. Several pictures can be attached to one Ordlista word and one comprehension question, removed with `×`, and given a caption under the Ordlista picture. Standalone figures resize from the corner grip and move by dragging the image onto Överst, Före texten, Bredvid texten, Efter texten, Längst ner, or onto a word, chunk, question, or reading part. The picker can place an ARASAAC pictogram and a Wikimedia Commons photo. Replacing the worksheet clears every picture and revokes blob URLs. `cd frontend && npm test && npm run build && npm run lint` passes.
- [x] **T020** Add a `"Ta bort"` control on the preview toolbar (`US6`) so a teacher can dismiss a generated sheet without refreshing.
  - *Verify*: One click removes the elevblad, restores the product-sentence tab title, and leaves pasted text, the uploaded file, grade, subject, languages, mode, and scaffolds in place. The button is disabled while an adaptation is loading and does not appear on the printed page. `cd frontend && npm test && npm run build && npm run lint` passes.

