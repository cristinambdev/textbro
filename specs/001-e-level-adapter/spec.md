# Feature Spec: 001 - Modular E-Level Reading Comprehension Adapter

## User Stories
- **US1 (Input):** As a teacher, I can paste text, upload a `.txt`, `.pdf`, or `.docx` file, upload a `.jpg`, `.jpeg`, `.png`, or `.webp` image (max 5 MB), or click a sample text button, and select:
  - `grade`: `Åk 4–6`, `Åk 7–9`, `Gymnasiet`, or `SFI / Komvux`
  - `subject`: e.g., `SO / NO`, `Engelska`, `Spanska`, `Tyska`, `Franska`
  - `text_language`: Language of the source text (`Svenska`, `Engelska`, `Spanska`, `Tyska`, `Franska`)
  - `support_language`: Language for glossary explanations and questions (`Svenska` or `Målspråket`)
- **US2 (Customizable Adaptation Modes):** As a teacher, I can choose:
  - **Text mode (`text_mode`):**
    1. `simplified`: Full text adapted to E-level readability in `text_language` with subheadings.
    2. `chunked`: Text divided into 3–5 short sections (`chunks`) in `text_language`, each immediately followed by 1–2 check-in questions.
    3. `original`: Original text preserved unchanged.
  - **Optional Scaffolds (boolean toggles):**
    - `include_glossary`: 5–8 key terms from the text explained/translated into `support_language`.
    - `include_questions`: E-level comprehension questions in `support_language`.
    - `include_sentence_starters`: A `sentence_starter` in `support_language` for each question.
- **US3 (Export):** As a teacher, I can:
  - Print or save the customized student worksheet as a clean A4 PDF.
  - Displaying a worksheet sets `document.title` to `"Trisco - <source>"` (uploaded filename without extension, worksheet title, or first sentence of pasted text) so Save-as-PDF suggests a descriptive filename.
  - Copy the generated worksheet as formatted plain text to the clipboard for pasting into an LMS or document editor.
- **US4 (Teacher Editing of Generated Worksheet Text):** As a teacher, I want to edit the generated worksheet title and reading text directly in the preview before copying or printing so I can adjust wording, line breaks, or subheadings without regenerating the whole sheet.

**Acceptance Criteria:**
- A Swedish toggle button (`"Redigera text"` / `"Klar"`) appears in the screen-only preview toolbar.
- When edit mode is active:
  - In `simplified` and `original` modes, the teacher can edit `adapted_title` and `adapted_text` (including `# ` subheadings and paragraph breaks).
  - In `chunked` mode, the teacher can edit `adapted_title` as well as each section's `heading` and `text`.
  - Glossary entries and comprehension questions remain read-only in `US4` to keep the editing UI focused.
- Clicking `"Klar"` returns to the formatted reading view with the updated text preserved in memory for the current session (zero disk or database writes per `constitution.md`).
- **Kopiera text** and **Skriv ut / Spara PDF** (`US3`) always export the latest edited text, and print/PDF output never renders input borders or edit buttons even if printed while edit mode is open.

- **US5 (Clear Source Text and Uploaded File):** As a teacher, I want to clear the pasted text and/or detach an uploaded file with one click so I can start a new adaptation without refreshing the browser or re-selecting my grade, subject, and language settings.

**Acceptance Criteria:**
- A `"Rensa"` button appears in the teacher form actions alongside `"Anpassa"` (disabled while loading or when both text and file are already empty).
- Clicking `"Rensa"` clears the source textarea, clears any attached file (including the native file input display), and clears any visible error message while preserving `grade`, `subject`, `text_language`, `support_language`, `text_mode`, and scaffold toggles.
- When a file is selected, a `"Ta bort fil"` control lets the teacher remove only the uploaded file without clearing pasted text.

## API Contract (`POST /api/adapt`)
- **Request (`multipart/form-data`):** `text`, `file` (optional), `grade`, `subject`, `text_language`, `support_language`, `text_mode`, `include_glossary`, `include_questions`, `include_sentence_starters`.
- **Response (`200 OK`, `application/json`):** Validated `AdaptationResponse` with optional fields populated based on the teacher's selections.
- **Input constraint:** Source text is capped at 12,000 characters (`MAX_SOURCE_CHARS = 12_000`) to protect free-tier latency and token limits. The cap applies to pasted text and to text extracted from `.txt`, `.pdf`, or `.docx`. A longer source is rejected with HTTP 400 (`Texten är för lång (max 12 000 tecken). Korta ner den eller ladda upp ett kortare avsnitt.`) before any model call. Exactly 12,000 characters is accepted.
- **Image uploads:** `.jpg`, `.jpeg`, `.png`, and `.webp` are accepted up to 5 MB (`MAX_IMAGE_BYTES`). They skip text extraction: the image bytes and MIME type go straight to Gemini. A larger image is rejected with HTTP 400 (`Bilden är för stor (max 5 MB). Prova att beskära bilden eller ta en skärmdump med lägre upplösning.`) before any model call. Exactly 5 MB is accepted. If the model cannot read any text in the photo, the API returns HTTP 400 (`Det gick inte att läsa någon text från bilden. Prova en skarpare bild eller klistra in texten i stället.`). In `original` mode the visible text is transcribed verbatim into `adapted_text`, and the selected glossary, questions, and sentence starters are still generated.
