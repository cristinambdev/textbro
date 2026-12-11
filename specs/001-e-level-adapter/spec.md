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
  - Attach one or more images to any Ordlista entry, text chunk or section, comprehension question, or standalone worksheet position, and print those pictures on the A4 sheet.

**Worksheet customization (pictures on the sheet):**
Teachers can attach one or more images to any Ordlista entry, text chunk or section, each reading section (its heading plus the paragraphs under it), comprehension question (`Läsförståelsefrågor`), or standalone worksheet slot. The screen-only `+ Bild` buttons stay hidden until the teacher clicks `Redigera`. Then each Ordlista word, chunk, question, and each reading section has its own `+ Bild` button. The button opens the picker just under itself. The worksheet action bar has no `+ Bild` button. The picker stays open so several pictures can be added in a row, and it offers:
- **Ladda upp / Klistra in:** clicking the tab opens the device file chooser (`accept="image/*"`, multiple files). Clipboard paste (`Ctrl+V` of `image/*` items) still works. A focused Ordlista row, chunk, reading part, or question also accepts a paste directly.
- **Bildstöd (ARASAAC):** search the Swedish ARASAAC pictogram API. Opening the picker from an Ordlista word pre-fills the search with that word.
- **Foton (Wikimedia):** search Wikimedia Commons for bitmap photos and pick from the thumbnails.

On the sheet, a picture is the image, a caption field, and nothing else until the teacher hovers or focuses it. Hover reveals a `×` in the top-right corner of the image. Chunk, reading-text, and standalone pictures also reveal a corner grip that resizes the image directly. That grip can shrink the picture until it is a thumbnail, about 15% of its slot. Beside the text, 60% is still the widest. Pictures in the same reading part, chunk, or standalone slot sit in a row and wrap when the row is full. The teacher moves a picture by dragging the image itself onto `Överst`, `Före texten`, `Bredvid texten`, `Efter texten`, `Längst ner`, or onto an Ordlista word, chunk, reading part, or question. Ordlista pictures sit in identical frames directly above the word, side by side when a word has more than one. The word lines up with the first line of its explanation, including when that explanation wraps and when the row has no picture. `+ Bild` stays in the term column, beside the word. Each caption sits on the line immediately under its picture. Question pictures stay side by side. A picture beside the text floats on a wide screen and on paper, and stacks on a narrow screen.

Pictures exist only in memory for the current worksheet (constitution.md Rule 4: no disk or database). A new adaptation clears them and revokes local `blob:` URLs from uploads and pastes. Print and Save-as-PDF keep the pictures and captions, keep galleries and figures from splitting across pages, and hide the picker, the caption field, the corner controls, and every other `.no-print` control.

- **US4 (Teacher editing of the generated worksheet):** As a teacher, I want `Redigera` to keep the formatted sheet on screen and reveal `+ Bild` on each part of the reading text, so I can attach pictures without leaving the preview.

**Acceptance Criteria:**
- A Swedish toggle button (`"Redigera"` / `"Klar"`) appears in the screen-only preview toolbar.
- When edit mode is active, the formatted sheet stays on screen. `+ Bild` appears on each Ordlista word, chunk, comprehension question, and each reading section (heading plus its paragraphs).
- Clicking `"Klar"` hides those buttons and the caption fields. A caption that was written stays under its picture as text. Pictures already added stay on the sheet, in memory only (zero disk or database writes per `constitution.md`).
- Print and Save-as-PDF never render the `+ Bild` buttons, even if the sheet is printed while edit mode is open.

- **US5 (Clear Source Text and Uploaded File):** As a teacher, I want to clear the pasted text and/or detach an uploaded file with one click so I can start a new adaptation without refreshing the browser or re-selecting my grade, subject, and language settings.

**Acceptance Criteria:**
- A `"Rensa"` button appears in the teacher form actions alongside `"Anpassa"` (disabled while loading or when both text and file are already empty).
- Clicking `"Rensa"` clears the source textarea, clears any attached file (including the native file input display), and clears any visible error message while preserving `grade`, `subject`, `text_language`, `support_language`, `text_mode`, and scaffold toggles.
- When a file is selected, a `"Ta bort fil"` control lets the teacher remove only the uploaded file without clearing pasted text.

- **US6 (Remove a regretted worksheet):** As a teacher, I want to remove a generated elevblad with one click so I can leave it behind without refreshing the browser or losing the source text and class settings.

**Acceptance Criteria:**
- A `"Ta bort"` button appears in the screen-only preview toolbar. It uses the same clear-button styling as the form's destructive actions and stays off the printed page.
- Clicking `"Ta bort"` removes the worksheet preview and restores `document.title` to `Trisco – Textanpassning, ordlistor och läsförståelse i ett steg`.
- Pasted text, any attached file, `grade`, `subject`, `text_language`, `support_language`, `text_mode`, and scaffold toggles stay as they were. Any visible error stays too.
- The button is disabled while a new adaptation is loading, so a sheet cannot disappear and then return when that request finishes.
- There is no confirm dialog. Pictures and edits on the sheet are discarded with the preview (they exist only in memory for that sheet).

## API Contract (`POST /api/adapt`)
- **Request (`multipart/form-data`):** `text`, `file` (optional), `grade`, `subject`, `text_language`, `support_language`, `text_mode`, `include_glossary`, `include_questions`, `include_sentence_starters`.
- **Response (`200 OK`, `application/json`):** Validated `AdaptationResponse` with optional fields populated based on the teacher's selections.
- **Input constraint:** Source text is capped at 12,000 characters (`MAX_SOURCE_CHARS = 12_000`) to protect free-tier latency and token limits. The cap applies to pasted text and to text extracted from `.txt`, `.pdf`, or `.docx`. A longer source is rejected with HTTP 400 (`Texten är för lång (max 12 000 tecken). Korta ner den eller ladda upp ett kortare avsnitt.`) before any model call. Exactly 12,000 characters is accepted.
- **Image uploads:** `.jpg`, `.jpeg`, `.png`, and `.webp` are accepted up to 5 MB (`MAX_IMAGE_BYTES`). They skip text extraction: the image bytes and MIME type go straight to Gemini. A larger image is rejected with HTTP 400 (`Bilden är för stor (max 5 MB). Prova att beskära bilden eller ta en skärmdump med lägre upplösning.`) before any model call. Exactly 5 MB is accepted. If the model cannot read any text in the photo, the API returns HTTP 400 (`Det gick inte att läsa någon text från bilden. Prova en skarpare bild eller klistra in texten i stället.`). In `original` mode the visible text is transcribed verbatim into `adapted_text`, and the selected glossary, questions, and sentence starters are still generated.
