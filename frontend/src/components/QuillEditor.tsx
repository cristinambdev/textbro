// Thin React wrapper around the Quill 2 rich-text editor (US4).
//
// Quill owns the DOM inside its container, so React must never re-render
// there. The instance is created once per mount inside useEffect on a ref'd
// host <div>, seeded with initialHtml, and reports every edit upward as
// semantic HTML. The toolbar mirrors Google Docs' basics (paragraph style,
// font, size, bold/italic/underline, text colour, highlight, lists) with
// Swedish labels. Quill's own toolbar gets the .no-print class so a teacher
// who prints while editing never gets edit buttons on paper (spec.md US4).
// Affects: frontend/src/components/WorksheetPreview.tsx (mounts it in edit mode
// and must wrap the rendered HTML in .ql-snow > .ql-editor so ql-font-* /
// ql-size-* classes keep working), frontend/src/utils/worksheetHtml.ts
// (produces the seed HTML and parses the output), and frontend/src/index.css
// (T014 restyles .ql-container/.ql-editor to match .worksheet-sheet and strips
// the editor border in @media print).

import { useEffect, useRef } from "react";
import Quill from "quill";
import "quill/dist/quill.snow.css";
import { normalizeEditorHtml } from "../utils/worksheetHtml";

// --- Types ---

interface QuillEditorProps {
  // Seed document, read once on mount. Remount (change the key) to reseed.
  initialHtml: string;
  // Receives Quill's semantic HTML after every text change.
  onChange: (html: string) => void;
  // Accessible name for the contenteditable surface.
  ariaLabel: string;
}

// --- Toolbar Configuration ---

// Google Docs-style order: paragraph style, font + size, B/I/U, text colour +
// highlight, lists, clear. Font and size are class formats (ql-font-*,
// ql-size-*), colour and background are inline styles; both survive
// getSemanticHTML(), so WorksheetPreview must keep the .ql-snow .ql-editor
// wrapper around the rendered HTML for the class formats to stay visible.
const TOOLBAR_OPTIONS = [
  [{ header: [2, 3, 4, false] }],
  [{ font: [] }, { size: ["small", false, "large", "huge"] }],
  ["bold", "italic", "underline"],
  [{ color: [] }, { background: [] }],
  [{ list: "ordered" }, { list: "bullet" }],
  ["clean"],
];

// Swedish tooltips and accessible names for the icon-only toolbar buttons.
const BUTTON_LABELS: ReadonlyArray<readonly [selector: string, label: string]> = [
  [".ql-bold", "Fet"],
  [".ql-italic", "Kursiv"],
  [".ql-underline", "Understruken"],
  ['.ql-list[value="ordered"]', "Numrerad lista"],
  ['.ql-list[value="bullet"]', "Punktlista"],
  [".ql-clean", "Ta bort formatering"],
];

// Accessible names for the dropdown triggers (icon-only for colour pickers).
const PICKER_LABELS: ReadonlyArray<readonly [selector: string, label: string]> = [
  [".ql-header", "Rubriknivå"],
  [".ql-font", "Teckensnitt"],
  [".ql-size", "Textstorlek"],
  [".ql-color", "Textfärg"],
  [".ql-background", "Markeringsfärg"],
];

// Swedish text for dropdown items, keyed by picker then by Quill value ("" is
// the default option). Quill's snow CSS renders data-label when present and
// copies it from the chosen item to the trigger, so this replaces the English
// "Heading 2" / "Sans Serif" / "Large" strings without any CSS overrides.
const PICKER_ITEM_LABELS: ReadonlyArray<readonly [selector: string, labels: Readonly<Record<string, string>>]> = [
  [".ql-header", { "": "Brödtext", "2": "Rubrik", "3": "Avsnittsrubrik", "4": "Underrubrik" }],
  [".ql-font", { "": "Sans-serif", serif: "Serif", monospace: "Monospace" }],
  [".ql-size", { "": "Normal", small: "Liten", large: "Stor", huge: "Mycket stor" }],
];

// --- Helpers ---

// Give one picker Swedish item labels and sync the trigger with the current item.
//
// @param picker Quill .ql-picker element.
// @param labels Map from Quill option value to Swedish label.
function labelPickerItems(picker: HTMLElement, labels: Readonly<Record<string, string>>): void {
  for (const item of picker.querySelectorAll<HTMLElement>(".ql-picker-item")) {
    const label = labels[item.dataset.value ?? ""];
    if (label) {
      item.dataset.label = label;
    }
  }
  // Quill already ran its initial update before this, so copy the label once by hand.
  const selected = picker.querySelector<HTMLElement>(".ql-picker-item.ql-selected");
  const trigger = picker.querySelector<HTMLElement>(".ql-picker-label");
  if (selected?.dataset.label && trigger) {
    trigger.dataset.label = selected.dataset.label;
  }
}
//*******************************************************************************

// Label the generated toolbar in Swedish and keep it off the printed page.
//
// @param host Element that contains Quill's toolbar and editor container.
function decorateToolbar(host: HTMLElement): void {
  const toolbar = host.querySelector<HTMLElement>(".ql-toolbar");
  if (!toolbar) {
    return;
  }
  toolbar.classList.add("no-print");

  for (const [selector, label] of BUTTON_LABELS) {
    const button = toolbar.querySelector<HTMLElement>(selector);
    if (button) {
      button.title = label;
      button.setAttribute("aria-label", label);
    }
  }

  for (const [selector, label] of PICKER_LABELS) {
    const trigger = toolbar.querySelector<HTMLElement>(`${selector} .ql-picker-label`);
    if (trigger) {
      trigger.title = label;
      trigger.setAttribute("aria-label", label);
    }
  }

  for (const [selector, labels] of PICKER_ITEM_LABELS) {
    const picker = toolbar.querySelector<HTMLElement>(selector);
    if (picker) {
      labelPickerItems(picker, labels);
    }
  }
}
//*******************************************************************************

// --- Component ---

// Mount a Quill editor seeded with HTML and stream semantic HTML back on change.
// @param initialHtml Document to load once on mount.
// @param onChange Called with the full semantic HTML after each edit.
// @param ariaLabel Accessible name for the editable area.
// @returns A host <div> that Quill fills with its toolbar and editor.
export function QuillEditor({ initialHtml, onChange, ariaLabel }: QuillEditorProps) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  // Latest callback without re-creating the editor when the parent re-renders.
  const onChangeRef = useRef(onChange);
  // Seed captured once: later prop changes must not wipe the teacher's edits.
  const seedRef = useRef(initialHtml);
  const ariaLabelRef = useRef(ariaLabel);

  useEffect(() => {
    onChangeRef.current = onChange;
  }, [onChange]);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) {
      return;
    }

    // Quill inserts its toolbar as a sibling *before* the container, so the
    // container gets its own child element and cleanup can clear the host
    // wholesale. This also keeps StrictMode's mount/unmount/mount cycle clean.
    const container = document.createElement("div");
    host.appendChild(container);

    const quill = new Quill(container, {
      theme: "snow",
      modules: { toolbar: TOOLBAR_OPTIONS },
    });
    quill.root.setAttribute("aria-label", ariaLabelRef.current);
    decorateToolbar(host);

    // "silent" so the seed load does not count as a teacher edit.
    quill.setContents(quill.clipboard.convert({ html: seedRef.current }), "silent");
    // normalizeEditorHtml undoes Quill's space -> &nbsp; so the read view wraps.
    quill.on("text-change", () => {
      onChangeRef.current(normalizeEditorHtml(quill.getSemanticHTML()));
    });
    quill.focus();

    return () => {
      host.replaceChildren();
    };
  }, []);

  return <div ref={hostRef} className="sheet-editor" />;
}
//*******************************************************************************
