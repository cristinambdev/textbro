// Printable E-level student worksheet renderer for Trisco.
//
// Displays the adapted or chunked text, optional glossary, and comprehension
// questions with sentence starters and ruled writing lines for A4 printing.
// A "Redigera elevblad" / "Klar" toggle swaps the sheet body for a Quill
// editor. The teacher's edited HTML is held only in component state (RAM,
// constitution.md Rule 4) and survives toggling until App passes a new
// worksheet, at which point it is discarded. AdaptationResponse itself is
// never mutated, so types/textbro.ts stays a pure mirror of schemas.py.
// App passes a ref so it can scroll this section into view when a new
// elevblad arrives. Affects: frontend/src/App.tsx (parent), frontend/src/components/QuillEditor.tsx,
// frontend/src/utils/worksheetHtml.ts, and frontend/src/index.css (T014 styles
// .sheet-editor and .worksheet-rendered-body on screen and in @media print).

import { useState, type Ref } from "react";
import type { AdaptationResponse, ComprehensionQuestion } from "../types/textbro";
import { QuillEditor } from "./QuillEditor";
import {
  htmlToPlainText,
  readingBlocks,
  stripHeadingMarks,
  worksheetToHtml,
} from "../utils/worksheetHtml";

// --- Types ---

interface WorksheetPreviewProps {
  readonly worksheet: AdaptationResponse;
  readonly subject: string;
  // App owns the scroll. The ref stays on this section so the toolbar, not a
  // wrapper, is what lands at the top of the window.
  readonly ref?: Ref<HTMLElement>;
}

// --- Helpers ---

// Render multi-paragraph text cleanly without leaking raw Markdown heading hashes.
// @param rawText Adapted or chunk body that may contain blank-line paragraphs and # headings.
// @returns Paragraph and heading elements ready for the printable sheet.
function renderTextBlocks(rawText: string) {
  return readingBlocks(rawText).map((block) => {
    if (block.startsWith("#")) {
      const cleanHeading = stripHeadingMarks(block);
      // Kind plus wording, so a heading and a paragraph that share words stay distinct.
      return (
        <h4 key={`heading::${cleanHeading}`} className="body-subheading">
          {cleanHeading}
        </h4>
      );
    }
    return <p key={`paragraph::${block}`}>{block}</p>;
  });
}

//*******************************************************************************
// Format the full worksheet as plain text for quick clipboard pasting into LMS/Docs.
// @param worksheet Structured E-level payload from POST /api/adapt.
// @returns A single plain-text string with title, glossary, body, and questions.
function formatWorksheetAsPlainText(worksheet: AdaptationResponse): string {
  const lines: string[] = [stripHeadingMarks(worksheet.adapted_title).toUpperCase(), ""];

  if (worksheet.glossary.length > 0) {
    lines.push("ORDLISTA");
    for (const item of worksheet.glossary) {
      lines.push(`• ${item.term} – ${item.explanation}`);
    }
    lines.push("");
  }

  if (worksheet.chunks.length > 0) {
    worksheet.chunks.forEach((chunk, index) => {
      lines.push(
        `${index + 1}. ${stripHeadingMarks(chunk.heading)}`,
        readingBlocks(chunk.text).map(stripHeadingMarks).join("\n\n"),
        ""
      );
      chunk.questions.forEach((q, qIdx) => {
        lines.push(`   Fråga ${qIdx + 1}: ${q.question}`);
        if (q.sentence_starter) {
          lines.push(`   Meningsstartare: ${q.sentence_starter}`);
        }
      });
      lines.push("");
    });
  } else if (worksheet.adapted_text) {
    lines.push(
      readingBlocks(worksheet.adapted_text)
        .map(stripHeadingMarks)
        .join("\n\n"),
      ""
    );
  }

  if (worksheet.questions.length > 0) {
    lines.push("LÄSFÖRSTÅELSEFRÅGOR");
    worksheet.questions.forEach((q, index) => {
      lines.push(`${index + 1}. ${q.question}`);
      if (q.sentence_starter) {
        lines.push(`   Meningsstartare: ${q.sentence_starter}`);
      }
    });
  }

  return lines.join("\n").trim();
}

//*******************************************************************************
// --- Subcomponents ---

// Shared question layout so chunk check-ins and final questions print the same way.
// @param questions E-level questions, optionally with a sentence starter.
// @returns An ordered list with starters and ruled answer lines.
function QuestionList({ questions }: Readonly<{ questions: readonly ComprehensionQuestion[] }>) {
  return (
    <ol className="question-list">
      {questions.map((item) => (
        // Text and type together identify the question, so a regenerated list
        // keeps each row attached to the same wording and question type.
        <li key={`${item.question}::${item.question_type}`} className="question-item">
          <div className="question-header">
            <span className="question-text">{item.question}</span>
            {item.question_type && (
              <span className="question-tag">{item.question_type}</span>
            )}
          </div>

          {item.sentence_starter && (
            <p className="sentence-starter">
              <strong>Meningsstartare:</strong> {item.sentence_starter}
            </p>
          )}

          {// Ruled lines appear on paper printouts for handwritten student answers
          }
          <div className="answer-lines" aria-hidden="true">
            <div className="answer-line" />
            <div className="answer-line" />
          </div>
        </li>
      ))}
    </ol>
  );
}

//*******************************************************************************
// --- Main Component ---

// Show the generated worksheet on screen and offer edit, copy, and print.
// @param worksheet Structured E-level payload from POST /api/adapt.
// @param subject Teacher-selected subject, printed alone at the top right of the sheet.
// @param ref Section App scrolls into view when this worksheet object is new.
// @returns The preview toolbar and the printable A4 sheet.
export function WorksheetPreview({ worksheet, subject, ref }: WorksheetPreviewProps) {
  const [copied, setCopied] = useState(false);
  const [isEditing, setIsEditing] = useState(false);
  // null until the teacher's first real edit, so an untouched sheet keeps the
  // structured render (CSS ruled lines, glossary grid) instead of the HTML copy.
  const [editedHtml, setEditedHtml] = useState<string | null>(null);
  // Worksheet the edits belong to. Compared by identity: App only creates a new
  // object when adaptText() succeeds, which is exactly when edits must be dropped.
  const [editedFor, setEditedFor] = useState(worksheet);

  if (editedFor !== worksheet) {
    setEditedFor(worksheet);
    setEditedHtml(null);
    setIsEditing(false);
  }

  const hasEdits = editedHtml !== null;

  // Copy a plain-text version so teachers can paste into an LMS without the print layout.
  // Edited sheets are flattened from their HTML so the clipboard always has the latest text.
  async function handleCopyText() {
    try {
      const plainText = hasEdits
        ? htmlToPlainText(editedHtml)
        : formatWorksheetAsPlainText(worksheet);
      await navigator.clipboard.writeText(plainText);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard API may be blocked in non-HTTPS contexts; ignore silently.
    }
  }

  //*******************************************************************************
  // Toggle between the formatted reading view and the Quill editor. Edits are
  // already stored on every keystroke, so "Klar" only needs to flip the view.
  function handleToggleEdit() {
    setIsEditing((current) => !current);
  }

  //*******************************************************************************
  return (
    <section ref={ref} className="worksheet-wrapper" aria-label="Genererat elevblad">
      {// Screen-only toolbar hidden during printing
      }
      <div className="worksheet-toolbar no-print">
        <span className="toolbar-label">
          {isEditing ? "Redigering av elevblad" : "Förhandsgranskning av elevblad"}
        </span>
        <div className="toolbar-actions">
          <button
            type="button"
            className="secondary-btn"
            onClick={handleToggleEdit}
            aria-pressed={isEditing}
          >
            {isEditing ? "Klar" : "Redigera elevblad"}
          </button>
          <button
            type="button"
            className="secondary-btn"
            onClick={handleCopyText}
          >
            {copied ? "Kopierat!" : "Kopiera text"}
          </button>
          <button
            type="button"
            className="primary-btn"
            onClick={() => window.print()}
          >
            Skriv ut / Spara PDF
          </button>
        </div>
      </div>

      {// Printable A4 student document
      }
      <article className="worksheet-sheet" lang="und" spellCheck={false} translate="no">
        <header className="sheet-header">
          {/* The subject name sits above the writing rules, at the right edge.
              Grade stays on the teacher form and in the adapt request; the
              printed sheet shows the subject alone. */}
          <div className="sheet-meta">
            <span>{subject}</span>
          </div>
          <div className="student-fields">
            <p className="student-field">
              <span>Namn:</span>
              <span className="field-rule" aria-hidden="true" />
            </p>
            {/* Klass and Datum share a row so the date sits beside the class
                instead of pushing the title further down the page. */}
            <div className="student-field-row">
              <p className="student-field">
                <span>Klass:</span>
                <span className="field-rule" aria-hidden="true" />
              </p>
              <p className="student-field">
                <span>Datum:</span>
                <span className="field-rule" aria-hidden="true" />
              </p>
            </div>
          </div>
        </header>

        {// Edit mode: the whole sheet below the header becomes one Quill document.
          // The editor is seeded once per mount; a new worksheet resets isEditing
          // above, so it remounts and reseeds automatically.
        }
        {isEditing && (
          <QuillEditor
            initialHtml={editedHtml ?? worksheetToHtml(worksheet)}
            onChange={setEditedHtml}
            ariaLabel="Redigera elevbladets text"
          />
        )}

        {// Edited sheet: render the teacher's HTML. Safe to inject because it
          // only ever comes from worksheetToHtml (fully escaped) or from Quill's
          // getSemanticHTML, which rebuilds markup from its own Delta model.
          // The .ql-snow > .ql-editor wrapper keeps Quill's class formats
          // (ql-font-*, ql-size-*) styled on screen and in print; colour and
          // highlight are inline styles and need no wrapper.
        }
        {!isEditing && hasEdits && (
          <div className="ql-snow">
            <div
              className="ql-editor worksheet-rendered-body"
              dangerouslySetInnerHTML={{ __html: editedHtml }}
            />
          </div>
        )}

        {// Untouched sheet: structured render with CSS ruled lines and glossary grid
        }
        {!isEditing && !hasEdits && (
          <>
            <h2 className="sheet-title">{stripHeadingMarks(worksheet.adapted_title)}</h2>

            {// Optional Glossary placed before the text as pre-reading support
            }
            {worksheet.glossary.length > 0 && (
              <section className="sheet-section glossary-box">
                <h3>Ordlista</h3>
                <dl className="glossary-list">
                  {worksheet.glossary.map((entry) => (
                    // Term plus explanation identifies the entry when the list is regenerated.
                    <div key={`${entry.term}::${entry.explanation}`} className="glossary-item">
                      <dt>{entry.term}</dt>
                      <dd>{entry.explanation}</dd>
                    </div>
                  ))}
                </dl>
              </section>
            )}

            {// Mode A: Chunked text with inline check-in questions
            }
            {worksheet.chunks.length > 0 && (
              <div className="chunks-container">
                {worksheet.chunks.map((chunk, index) => (
                  // Heading plus body identifies the section. The visible label still uses the list position as Del N.
                  <section key={`${chunk.heading}::${chunk.text}`} className="sheet-section chunk-block">
                    <h3>
                      Del {index + 1}: {stripHeadingMarks(chunk.heading)}
                    </h3>
                    <div className="reading-body">
                      {renderTextBlocks(chunk.text)}
                    </div>
                    {chunk.questions.length > 0 && (
                      <div className="chunk-questions">
                        <h4>Kontrollfrågor</h4>
                        <QuestionList questions={chunk.questions} />
                      </div>
                    )}
                  </section>
                ))}
              </div>
            )}

            {// Mode B & C: Continuous simplified or verbatim original text
            }
            {worksheet.chunks.length === 0 && worksheet.adapted_text && (
              <section className="sheet-section reading-body">
                {renderTextBlocks(worksheet.adapted_text)}
              </section>
            )}

            {// Bottom comprehension questions (for non-chunked modes)
            }
            {worksheet.questions.length > 0 && (
              <section className="sheet-section questions-section">
                <h3>Läsförståelsefrågor</h3>
                <QuestionList questions={worksheet.questions} />
              </section>
            )}
          </>
        )}
      </article>
    </section>
  );
}

//*******************************************************************************
