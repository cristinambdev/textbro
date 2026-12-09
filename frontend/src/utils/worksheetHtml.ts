// HTML serialization helpers for the editable student worksheet.
//
// The Quill editor works on an HTML document, so the structured
// AdaptationResponse is flattened into HTML once when the teacher starts
// editing, and the edited HTML is flattened back to plain text for
// "Kopiera text". Every API string passes through escapeHtml before it becomes
// markup, so a glossary term such as "<b>" stays literal text instead of
// becoming an element. The edited HTML lives only in React state (RAM) per
// constitution.md Rule 4.
//
// Only Quill-supported block/inline formats are emitted (h2–h4, p, blockquote,
// strong, em). Anything else, e.g. <dl> or class attributes, would be stripped
// by Quill's clipboard matchers on load, so the glossary and questions are
// expressed as plain paragraphs and the reading passage as blockquote lines
// that index.css frames as one reading box.
// Affects: frontend/src/components/WorksheetPreview.tsx (calls worksheetToHtml,
// htmlToPlainText, readingBlocks) and frontend/src/components/QuillEditor.tsx
// (loads the HTML produced here).

import type { AdaptationResponse, ComprehensionQuestion } from "../types/textbro";

// --- Constants ---

// Ruled answer space inside the editable document. The structured view draws
// CSS borders (.answer-line), but Quill cannot carry a styled empty block, so
// a run of underscores stands in for the line on screen, in print, and on paper.
// 72 glyphs at ~0.5em each fill about 605px of the ~670px A4 text column at the
// sheet's 1.05rem serif; going past ~80 would force a mid-run wrap.
const ANSWER_LINE = "_".repeat(72);

// Quill's representation of an empty line. Inside .ql-editor every block has
// margin 0, so section gaps (Ordlista -> Del 1, text -> Kontrollfrågor)
// must live in the document itself. htmlToPlainText drops empty blocks, so
// these never reach the clipboard.
const BLANK_LINE = "<p><br></p>";

// Block tags whose text content becomes one plain-text line when copying.
const TEXT_BLOCK_TAGS = new Set(["P", "H1", "H2", "H3", "H4", "H5", "H6", "BLOCKQUOTE", "PRE", "DIV"]);

const HTML_ENTITIES: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};

// --- Escaping ---

// Escape the five characters that can change HTML structure.
// @param value Raw text from the API or the teacher.
// @returns Text that renders literally inside an element or attribute.
export function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (char) => HTML_ENTITIES[char]);
}
//*******************************************************************************

// --- Reading Blocks ---

// The model sometimes prefixes titles and headings with Markdown hashes even
// though the schema asks for plain strings. Strip them wherever a heading is
// shown so "# La naturaleza" never reaches the sheet, the editor, or the clipboard.
//
// @param heading Title, chunk heading, or # subheading line.
// @returns The heading text without leading hashes or surrounding whitespace.
export function stripHeadingMarks(heading: string): string {
  return heading.replace(/^\s*#+\s*/, "").trim();
}
//*******************************************************************************

// A newline is a paragraph the model wrote. A full stop before a new sentence
// is one too: inside a single <p>, the browser turns that break into a space.
// @param rawText Adapted or chunk body, possibly with # headings.
// @returns Heading lines (still prefixed with #) and paragraph lines in reading order.
export function readingBlocks(rawText: string): string[] {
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
//*******************************************************************************

// Keep abbreviations such as "t.ex." in the same paragraph. A real sentence
// ends with . ? or ! and the next sentence starts with a capital or ¿ ¡.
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
//*******************************************************************************

// --- Worksheet -> HTML ---

// Turn one reading body into the framed reading box. Quill strips wrapper
// elements and classes, and <blockquote> is its only container-like block
// format, so every line of the passage becomes a <blockquote>; index.css fuses
// consecutive blockquotes into one frame (first line gets the top edge, last
// line the bottom). A line can hold only one block format in Quill, so #
// subheadings inside the box are bold lines rather than <h4>, which would
// break the frame.
// Affects: frontend/src/index.css (.worksheet-sheet .ql-editor blockquote).
//
// @param rawText Adapted text or chunk text with optional # headings.
// @returns HTML fragment, every string escaped.
function bodyToHtml(rawText: string): string {
  return readingBlocks(rawText)
    .map((block) => {
      if (block.startsWith("#")) {
        return `<blockquote><strong>${escapeHtml(stripHeadingMarks(block))}</strong></blockquote>`;
      }
      return `<blockquote>${escapeHtml(block)}</blockquote>`;
    })
    .join("");
}
//*******************************************************************************

// Turn a question list into numbered paragraphs with starters and answer lines.
// Paragraphs are used instead of <ol> so a sentence starter can sit between
// items without Quill restarting the numbering.
// @param questions E-level questions, optionally with a sentence starter.
// @returns HTML fragment, every string escaped.
function questionsToHtml(questions: readonly ComprehensionQuestion[]): string {
  return questions
    .map((item, index) => {
      const parts = [`<p><strong>${index + 1}.</strong> ${escapeHtml(item.question)}</p>`];
      if (item.sentence_starter) {
        parts.push(`<p><em>Meningsstartare:</em> ${escapeHtml(item.sentence_starter)}</p>`);
      }
      parts.push(`<p>${ANSWER_LINE}</p>`, `<p>${ANSWER_LINE}</p>`);
      return parts.join("");
    })
    .join("");
}
//*******************************************************************************

// Serialize the whole student sheet (below the name/date header) as HTML for
// the editor. Section order mirrors the structured render in WorksheetPreview:
// title, glossary, chunks with check-in questions or continuous text, questions.
// @param worksheet Structured E-level payload from POST /api/adapt.
// @returns HTML document fragment ready for QuillEditor.
export function worksheetToHtml(worksheet: AdaptationResponse): string {
  const parts: string[] = [`<h2>${escapeHtml(stripHeadingMarks(worksheet.adapted_title))}</h2>`];

  // One blank line opens every section so the sheet breathes in the editor
  // and in the .ql-editor preview exactly like the structured render does.
  // The glossary is the exception: it hugs the title (see .glossary-box in
  // index.css), so only the h2 margin separates them.
  if (worksheet.glossary.length > 0) {
    parts.push("<h3>Ordlista</h3>");
    for (const entry of worksheet.glossary) {
      parts.push(`<p><strong>${escapeHtml(entry.term)}</strong> – ${escapeHtml(entry.explanation)}</p>`);
    }
  }

  if (worksheet.chunks.length > 0) {
    worksheet.chunks.forEach((chunk, index) => {
      parts.push(BLANK_LINE, `<h3>Del ${index + 1}: ${escapeHtml(stripHeadingMarks(chunk.heading))}</h3>`);
      parts.push(bodyToHtml(chunk.text));
      if (chunk.questions.length > 0) {
        // Blank line mirrors .chunk-questions' margin: reading ends, writing begins.
        parts.push(BLANK_LINE, "<h4>Kontrollfrågor</h4>");
        parts.push(questionsToHtml(chunk.questions));
      }
    });
  } else if (worksheet.adapted_text) {
    parts.push(BLANK_LINE, bodyToHtml(worksheet.adapted_text));
  }

  if (worksheet.questions.length > 0) {
    parts.push(BLANK_LINE, "<h3>Läsförståelsefrågor</h3>");
    parts.push(questionsToHtml(worksheet.questions));
  }

  return parts.join("");
}
//*******************************************************************************

// --- Editor Output Normalization ---

// Quill 2.0.x getSemanticHTML() emits every space as &nbsp;, which makes a
// whole paragraph unbreakable and overflow the A4 sheet once rendered outside
// the editor. A single &nbsp; between words (or next to an inline tag such as
// </strong>) becomes a plain space; runs and block-leading/trailing ones stay,
// since those encode deliberate spacing. It also serializes empty lines as
// <p></p>, which collapses to zero height outside the editor, so they are
// restored to <p><br></p> to keep the section gaps visible in the preview.
//
// @param html Semantic HTML straight from Quill.
// @returns HTML that wraps and spaces like the editor in the read view and in print.
export function normalizeEditorHtml(html: string): string {
  return html
    .replace(/(?<=[^\s>]|<\/\w+>)(?<!&nbsp;)&nbsp;(?!&nbsp;)(?=[^\s<]|<\w)/g, " ")
    .replace(/<p><\/p>/g, BLANK_LINE);
}
//*******************************************************************************

// --- HTML -> Plain Text ---

// Collapse an element's text to one line per <br>, dropping Quill's &nbsp;.
//
// @param element Block element from the edited document.
// @returns Trimmed text with internal line breaks preserved.
function blockText(element: Element): string {
  return (element.textContent ?? "")
    .replace(/\u00a0/g, " ")
    .replace(/[ \t]+/g, " ")
    .replace(/\s*\n\s*/g, "\n")
    .trim();
}
//*******************************************************************************

// Walk the edited document and collect plain-text lines. Lists become
// "1." / "•" prefixed lines; underscore answer lines are skipped because the
// clipboard target (LMS, Docs) gives students their own space to write.
//
// @param parent Element whose children are visited in order.
// @param lines Accumulator mutated in place.
function collectLines(parent: Element, lines: string[]): void {
  for (const child of Array.from(parent.children)) {
    const tag = child.tagName;

    if (tag === "OL" || tag === "UL") {
      Array.from(child.children)
        .filter((item) => item.tagName === "LI")
        .forEach((item, index) => {
          const prefix = tag === "OL" ? `${index + 1}. ` : "• ";
          lines.push(prefix + blockText(item));
        });
      lines.push("");
      continue;
    }

    if (TEXT_BLOCK_TAGS.has(tag)) {
      const text = blockText(child);
      if (text.length === 0 || /^[_\s]+$/.test(text)) {
        continue;
      }
      lines.push(text, "");
      continue;
    }

    // Unknown wrapper: look inside for the blocks we understand.
    collectLines(child, lines);
  }
}
//*******************************************************************************

// Convert the teacher-edited HTML into LMS-friendly plain text for the clipboard.
// <br> is turned into a newline before parsing because textContent drops it.
//
// @param html Semantic HTML emitted by QuillEditor.
// @returns Plain text with one blank line between blocks.
export function htmlToPlainText(html: string): string {
  const doc = new DOMParser().parseFromString(html.replace(/<br\s*\/?>/gi, "\n"), "text/html");
  const lines: string[] = [];
  collectLines(doc.body, lines);
  return lines.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}
//*******************************************************************************
