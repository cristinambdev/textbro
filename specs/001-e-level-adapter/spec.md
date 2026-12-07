# Feature Spec: 001 - Modular E-Level Reading Comprehension Adapter

## User Stories
- **US1 (Input):** As a teacher, I can paste text, upload a `.txt`, `.pdf`, or `.docx` file, or click a sample text button, and select:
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
  - Copy the generated worksheet as formatted plain text to the clipboard for pasting into an LMS or document editor.

## API Contract (`POST /api/adapt`)
- **Request (`multipart/form-data`):** `text`, `file` (optional), `grade`, `subject`, `text_language`, `support_language`, `text_mode`, `include_glossary`, `include_questions`, `include_sentence_starters`.
- **Response (`200 OK`, `application/json`):** Validated `AdaptationResponse` with optional fields populated based on the teacher's selections.
