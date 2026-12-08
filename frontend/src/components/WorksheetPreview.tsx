// Printable E-level student worksheet renderer for Textbro.
//
// Displays the adapted or chunked text, optional glossary, and comprehension
// questions with sentence starters and ruled writing lines for A4 printing.
// Affects: frontend/src/App.tsx (parent) and frontend/src/index.css (@media print).

import { useState } from "react";
import type { AdaptationResponse, ComprehensionQuestion } from "../types/textbro";

// --- Types ---

interface WorksheetPreviewProps {
  worksheet: AdaptationResponse;
  subject: string;
  grade: string;
}

// --- Helpers ---

// A newline is a paragraph the model wrote. A full stop before a new sentence
// is one too: inside a single <p>, the browser turns that break into a space.
//
// @param rawText Adapted or chunk body, possibly with # headings.
// @returns Heading lines and paragraph lines in reading order.
function readingBlocks(rawText: string): string[] {
  const lines = rawText
    .replace(/\r\n/g, "\n")
    .split(/\n+/)
    .map((line) => line.trim())
    .filter(Boolean);

  const blocks: string[] = [];
  for (const line of lines) {
    if (line.startsWith("#")) {
      blocks.push(line);
      continue;
    }
    blocks.push(...splitAfterFullStops(line));
  }
  return blocks;
}
//*****************************

// Keep abbreviations such as "t.ex." in the same paragraph. A real sentence
// ends with . ? or ! and the next sentence starts with a capital or ¿ ¡.
//
// @param line One block of student text with no line breaks.
// @returns One entry per sentence.
function splitAfterFullStops(line: string): string[] {
  const pieces = line.split(/(?<=[.!?])\s+(?=[¿¡A-ZÁÉÍÓÚÜÑÅÄÖ])/u);
  const sentences: string[] = [];

  for (const piece of pieces) {
    const trimmed = piece.trim();
    if (!trimmed) {
      continue;
    }
    const previous = sentences.at(-1);
    if (previous && /\b\p{L}{1,3}[.!?]$/u.test(previous)) {
      sentences[sentences.length - 1] = `${previous} ${trimmed}`;
      continue;
    }
    sentences.push(trimmed);
  }
  return sentences;
}
//*****************************

// Render multi-paragraph text cleanly without leaking raw Markdown heading hashes.
//
// @param rawText Adapted or chunk body that may contain blank-line paragraphs and # headings.
// @returns Paragraph and heading elements ready for the printable sheet.
function renderTextBlocks(rawText: string) {
  return readingBlocks(rawText).map((block, index) => {
    if (block.startsWith("#")) {
      const cleanHeading = block.replace(/^#+\s*/, "");
      return (
        <h4 key={index} className="body-subheading">
          {cleanHeading}
        </h4>
      );
    }
    return <p key={index}>{block}</p>;
  });
}
//*****************************

// Format the full worksheet as plain text for quick clipboard pasting into LMS/Docs.
//
// @param worksheet Structured E-level payload from POST /api/adapt.
// @returns A single plain-text string with title, glossary, body, and questions.
function formatWorksheetAsPlainText(worksheet: AdaptationResponse): string {
  const lines: string[] = [worksheet.adapted_title.toUpperCase(), ""];

  if (worksheet.glossary.length > 0) {
    lines.push("ORDLISTA");
    for (const item of worksheet.glossary) {
      lines.push(`• ${item.term} – ${item.explanation}`);
    }
    lines.push("");
  }

  if (worksheet.chunks.length > 0) {
    worksheet.chunks.forEach((chunk, index) => {
      lines.push(`${index + 1}. ${chunk.heading}`);
      lines.push(readingBlocks(chunk.text).map((block) => block.replace(/^#+\s*/, "")).join("\n\n"));
      lines.push("");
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
        .map((block) => block.replace(/^#+\s*/, ""))
        .join("\n\n")
    );
    lines.push("");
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
//*****************************

// --- Subcomponents ---

// Shared question layout so chunk check-ins and final questions print the same way.
//
// @param questions E-level questions, optionally with a sentence starter.
// @returns An ordered list with starters and ruled answer lines.
function QuestionList({ questions }: Readonly<{ questions: readonly ComprehensionQuestion[] }>) {
  return (
    <ol className="question-list">
      {questions.map((item, index) => (
        <li key={index} className="question-item">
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
//*****************************

// --- Main Component ---

// Show the generated worksheet on screen and offer copy plus print.
//
// @param worksheet Structured E-level payload from POST /api/adapt.
// @param subject Teacher-selected subject, printed in the sheet header.
// @param grade Teacher-selected grade, printed in the sheet header.
// @returns The preview toolbar and the printable A4 sheet.
export function WorksheetPreview({ worksheet,subject, grade,}: WorksheetPreviewProps) {
  const [copied, setCopied] = useState(false);

  // Copy a plain-text version so teachers can paste into an LMS without the print layout.
  async function handleCopyText() {
    try {
      const plainText = formatWorksheetAsPlainText(worksheet);
      await navigator.clipboard.writeText(plainText);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard API may be blocked in non-HTTPS contexts; ignore silently.
    }
  }
  //*****************************

  return (
    <section className="worksheet-wrapper" aria-label="Genererat elevblad">
      {// Screen-only toolbar hidden during printing
      }
      <div className="worksheet-toolbar no-print">
        <span className="toolbar-label">Förhandsgranskning av elevblad</span>
        <div className="toolbar-actions">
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
          <div className="student-fields">
            <span>Namn: ____________________________</span>
            <span>Datum: ________________</span>
          </div>
          <div className="sheet-meta">
            <span>{subject}</span>
            <span>•</span>
            <span>{grade}</span>
          </div>
        </header>

        <h2 className="sheet-title">{worksheet.adapted_title}</h2>

        {// Optional Glossary placed before the text as pre-reading support
        }
        {worksheet.glossary.length > 0 && (
          <section className="sheet-section glossary-box">
            <h3>Ordlista</h3>
            <dl className="glossary-list">
              {worksheet.glossary.map((entry, index) => (
                <div key={index} className="glossary-item">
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
              <section key={index} className="sheet-section chunk-block">
                <h3>
                  Del {index + 1}: {chunk.heading}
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
      </article>
    </section>
  );
}
//*****************************
