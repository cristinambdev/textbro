// Printable E-level student worksheet renderer for Trisco.
//
// Displays the adapted or chunked text, optional glossary, and comprehension
// questions with sentence starters and ruled writing lines for A4 printing.
// "Redigera" / "Klar" reveals the + Bild controls on the structured
// sheet. "Ta bort" asks App to drop the sheet; this component does
// not own that state. The teacher's edited HTML is held only in component
// state (RAM, constitution.md Rule 4) and survives toggling until App passes
// a new worksheet or unmounts this preview, at which point it is discarded.
// AdaptationResponse itself is never mutated, so types/textbro.ts stays a
// pure mirror of schemas.py.
//
// Pictures are the same kind of session state: uploads, pastes, ARASAAC
// pictograms, and Wikimedia photos are kept in memory and dropped when App
// passes a new worksheet. They are not part of the adapt contract.
// Affects: frontend/src/App.tsx (parent), frontend/src/components/QuillEditor.tsx,
// frontend/src/utils/worksheetHtml.ts, frontend/src/utils/printPageBreaks.ts,
// frontend/src/index.css (sheet, print, page-break marks, and picture styles),
// and frontend/src/__tests__/WorksheetImages.test.tsx.

import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ClipboardEvent as ReactClipboardEvent,
  type DragEvent as ReactDragEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
  type Ref,
} from "react";
import type { AdaptationResponse, ComprehensionQuestion } from "../types/textbro";
import {
  measureSheetPageBreaks,
  samePageMarks,
  type PageBreakMark,
} from "../utils/printPageBreaks";
import {
  htmlToPlainText,
  readingBlocks,
  stripHeadingMarks,
} from "../utils/worksheetHtml";

// --- Types ---

// Where a standalone picture sits on the A4 sheet. Order is top-to-bottom:
// Flytta ner walks this list, so the control matches the page.
export type WorksheetSectionPosition = "top" | "before-text" | "beside-text" | "after-text" | "bottom";

// A picture belongs to one slot. Glossary, chunk, and question use the list
// index from the current worksheet; a new adaptation clears the pictures
// rather than trying to remap indexes.
export type WorksheetImageTarget =
  | { kind: "section"; position: WorksheetSectionPosition }
  | { kind: "glossary"; index: number }
  | { kind: "chunk"; index: number }
  | { kind: "question"; index: number }
  | { kind: "passage"; index: number };

// Client-only picture. `blob:` urls from an upload or paste must be revoked.
// Remote ARASAAC and Wikimedia urls must not.
export interface WorksheetImageItem {
  id: string;
  url: string;
  alt: string;
  source: "upload" | "paste" | "arasaac" | "wikimedia";
  widthPercent: number;
  caption: string;
  target: WorksheetImageTarget;
}

interface WorksheetPreviewProps {
  readonly worksheet: AdaptationResponse;
  readonly subject: string;
  // App drops the sheet and restores the tab title. Optional so preview tests
  // that never dismiss can render the toolbar without a parent handler (US6).
  readonly onDismiss?: () => void;
  // True while a new adapt is in flight. A click then would hide this sheet
  // only for the response to put a new one back.
  readonly dismissDisabled?: boolean;
  // App owns the scroll. The ref stays on this section so the toolbar, not a
  // wrapper, is what lands at the top of the window.
  readonly ref?: Ref<HTMLElement>;
}

interface ArasaacHit {
  id: number;
  label: string;
  url: string;
}

interface WikimediaHit {
  title: string;
  thumburl: string;
}

interface ClipboardLike {
  items?: ArrayLike<{
    type: string;
    getAsFile?: () => File | null;
  }>;
  files?: ArrayLike<File>;
}

type PickerTab = "upload" | "arasaac" | "wikimedia";

// --- Picture placement ---

const SECTION_LABELS: Record<WorksheetSectionPosition, string> = {
  top: "Överst",
  "before-text": "Före texten",
  "beside-text": "Bredvid texten",
  "after-text": "Efter texten",
  bottom: "Längst ner",
};

const MIN_WIDTH_PERCENT = 20;

// A figure may shrink until it is about as wide as an Ordlista thumbnail
// (110px on the A4 column). Ordlista and question thumbs do not use this grip.
const FIGURE_MIN_WIDTH_PERCENT = 15;

// New pictures open large enough to read, then the corner grip can shrink them.
const FIGURE_DEFAULT_WIDTH_PERCENT = 60;

// Beside-text shares the line with the passage. 60% is the widest float that
// still leaves a readable column of Swedish on A4.
const BESIDE_TEXT_MAX_WIDTH_PERCENT = 60;

//*******************************************************************************
// Two slots match when they name the same word, chunk, question, or position.
// @param a First picture target.
// @param b Second picture target.
// @returns True when both describe the same slot.
function sameTarget(a: WorksheetImageTarget, b: WorksheetImageTarget): boolean {
  if (a.kind !== b.kind) return false;
  if (a.kind === "section" && b.kind === "section") return a.position === b.position;
  if (a.kind === "glossary" && b.kind === "glossary") return a.index === b.index;
  if (a.kind === "chunk" && b.kind === "chunk") return a.index === b.index;
  if (a.kind === "question" && b.kind === "question") return a.index === b.index;
  if (a.kind === "passage" && b.kind === "passage") return a.index === b.index;
  return false;
}

//*******************************************************************************
// @param target Slot the picture was added to.
// @returns The widest percentage the corner grip may reach.
function maxWidthPercent(target: WorksheetImageTarget): number {
  if (target.kind === "section" && target.position === "beside-text") {
    return BESIDE_TEXT_MAX_WIDTH_PERCENT;
  }
  return 100;
}

//*******************************************************************************
// @param target Slot the picture was added to.
// @returns The narrowest percentage the corner grip may reach.
function minWidthPercent(target: WorksheetImageTarget): number {
  if (target.kind === "section" || target.kind === "chunk" || target.kind === "passage") {
    return FIGURE_MIN_WIDTH_PERCENT;
  }
  return MIN_WIDTH_PERCENT;
}

//*******************************************************************************
// Thumbnails on a word or question ignore width. Figures open at a readable
// size and can be dragged down to the thumbnail floor.
// @param target Slot the picture was added to.
// @returns Initial width as a percentage of the slot.
function defaultWidthPercent(target: WorksheetImageTarget): number {
  if (target.kind === "section" || target.kind === "chunk" || target.kind === "passage") {
    return FIGURE_DEFAULT_WIDTH_PERCENT;
  }
  return 100;
}

//*******************************************************************************
// @param images Pictures currently on the sheet.
// @param target Slot to collect.
// @returns Pictures in that slot, in the order they were added.
function imagesFor(images: readonly WorksheetImageItem[], target: WorksheetImageTarget): WorksheetImageItem[] {
  return images.filter((image) => sameTarget(image.target, target));
}

//*******************************************************************************
// The Ordlista picture column is one frame. A word keeps a single picture,
// so a later add replaces the one already there instead of starting a row.
// @param target Slot that received the picture.
// @returns True when the slot is an Ordlista word.
function isGlossarySlot(target: WorksheetImageTarget): boolean {
  return target.kind === "glossary";
}

//*******************************************************************************
// Moving onto the beside-text line has to clamp a full-width figure, or the
// passage would have no room left.
// @param image Picture to relocate.
// @param position Destination on the sheet.
// @returns The picture with its target and width updated.
function placeSectionImage(image: WorksheetImageItem, position: WorksheetSectionPosition): WorksheetImageItem {
  const target: WorksheetImageTarget = { kind: "section", position };
  const max = maxWidthPercent(target);
  return {
    ...image,
    target,
    widthPercent: Math.min(Math.max(image.widthPercent, minWidthPercent(target)), max),
  };
}

//*******************************************************************************
// A drop on a word or question keeps the picture's size. A drop on a chunk,
// reading part, or sheet position clamps to that slot's width limits.
// @param image Picture being dragged.
// @param target Slot that received the drop.
// @returns The picture pointed at that slot.
function retargetImage(image: WorksheetImageItem, target: WorksheetImageTarget): WorksheetImageItem {
  if (target.kind === "section") return placeSectionImage(image, target.position);
  const widthPercent = Math.min(maxWidthPercent(target), Math.max(minWidthPercent(target), image.widthPercent));
  return { ...image, target, widthPercent };
}

//*******************************************************************************
// @param urls Blob urls this preview still owns.
// @param url Url to forget. Remote https urls are left untouched.
function releaseTracked(urls: Set<string>, url: string): void {
  if (!url.startsWith("blob:")) return;
  URL.revokeObjectURL(url);
  urls.delete(url);
}

//*******************************************************************************
// @param urls Blob urls this preview still owns.
function releaseAllTracked(urls: Set<string>): void {
  for (const url of urls) URL.revokeObjectURL(url);
  urls.clear();
}

//*******************************************************************************
// @param data Clipboard payload from a paste event. Items are read first
//   because that is where Ctrl+V exposes image/*.
// @returns Image files only.
function filesFromClipboard(data: ClipboardLike | null): File[] {
  if (!data?.items) return [];
  const files: File[] = [];
  for (const item of Array.from(data.items)) {
    if (!item.type.startsWith("image/")) continue;
    const file = item.getAsFile?.();
    if (file) files.push(file);
  }
  return files;
}

//*******************************************************************************
// @param list Files chosen in the upload control.
// @returns Files the browser marked as images.
function filesFromList(list: FileList | readonly File[] | null): File[] {
  if (!list) return [];
  return Array.from(list).filter((file) => file.type.startsWith("image/"));
}

//*******************************************************************************
// Ordlista opens the picker with the word already filled in, so the teacher
// can search ARASAAC without retyping the term the students just met.
// @param target Slot whose picker just opened.
// @param worksheet Current sheet, used for the glossary word.
// @returns The search box value.
function queryForTarget(target: WorksheetImageTarget, worksheet: AdaptationResponse): string {
  if (target.kind === "glossary") return worksheet.glossary[target.index]?.term ?? "";
  return "";
}

//*******************************************************************************
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

//*******************************************************************************
function pictogramId(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && /^\d+$/.test(value)) return Number(value);
  return null;
}

//*******************************************************************************
// Swedish ARASAAC keywords match the E-level sheet even when the source text
// is another school language. The static 500px PNG is the size students see.
// @param query Word or phrase the teacher typed.
// @param signal Aborts the request when the picker closes or a new search starts.
// @returns Pictogram hits, or an empty list when the payload has none.
async function searchArasaac(query: string, signal: AbortSignal): Promise<ArasaacHit[]> {
  const response = await fetch(
    `https://api.arasaac.org/v1/pictograms/sv/search/${encodeURIComponent(query)}`,
    { signal },
  );
  if (!response.ok) throw new Error("arasaac");
  const payload: unknown = await response.json();
  if (!Array.isArray(payload)) return [];
  const hits: ArasaacHit[] = [];
  for (const entry of payload) {
    if (!isRecord(entry)) continue;
    const id = pictogramId(entry._id);
    if (id === null) continue;
    let label = query;
    if (Array.isArray(entry.keywords)) {
      for (const keyword of entry.keywords) {
        if (!isRecord(keyword) || typeof keyword.keyword !== "string") continue;
        const text = keyword.keyword.trim();
        if (text === "") continue;
        label = text;
        break;
      }
    }
    hits.push({
      id,
      label,
      url: `https://static.arasaac.org/pictograms/${id}/${id}_500.png`,
    });
  }
  return hits.slice(0, 18);
}

//*******************************************************************************
// filetype:bitmap keeps audio and video out of a picture slot. origin=* is
// required so the browser can read Commons from this page.
// @param query Words the teacher typed.
// @param signal Aborts the request when the picker closes or a new search starts.
// @returns Photo hits that include a thumbnail.
async function searchWikimedia(query: string, signal: AbortSignal): Promise<WikimediaHit[]> {
  const url =
    "https://commons.wikimedia.org/w/api.php?action=query&generator=search&gsrsearch=" +
    `filetype:bitmap+${encodeURIComponent(query)}` +
    "&gsrnamespace=6&gsrlimit=12&prop=imageinfo&iiprop=url&iiurlwidth=400&format=json&origin=*";
  const response = await fetch(url, { signal });
  if (!response.ok) throw new Error("wikimedia");
  const payload: unknown = await response.json();
  if (!isRecord(payload) || !isRecord(payload.query) || !isRecord(payload.query.pages)) return [];
  const hits: WikimediaHit[] = [];
  for (const page of Object.values(payload.query.pages)) {
    if (!isRecord(page) || !Array.isArray(page.imageinfo)) continue;
    const info = page.imageinfo[0];
    if (!isRecord(info) || typeof info.thumburl !== "string" || info.thumburl === "") continue;
    const rawTitle = typeof page.title === "string" ? page.title : "Foto";
    hits.push({ title: rawTitle.replace(/^(File|Fil):/, ""), thumburl: info.thumburl });
  }
  return hits;
}

//*******************************************************************************
// The percentage is of the line the picture shares. A beside-text float's
// own wrapper has no box (it is display:contents), so the reading row is measured.
// @param from The resize handle that received the pointer.
// @param image Picture being resized.
// @returns Width of the slot in CSS pixels, or 0 when layout is not ready.
function slotWidth(from: HTMLElement, image: WorksheetImageItem): number {
  const beside = image.target.kind === "section" && image.target.position === "beside-text";
  const slot = from.closest(beside ? ".worksheet-reading-row" : ".worksheet-section-slot");
  return slot?.getBoundingClientRect().width ?? 0;
}

// --- Picker ---

// One picker for every slot. It stays open after a choice so the teacher can
// add several pictures to the same word, question, or position.
// @param initialQuery Glossary word when the picker was opened from Ordlista.
// @param onAddFiles Upload or paste files for this slot.
// @param onAddRemote Pictogram or photo chosen from a search hit.
// @param onClose Dismiss the popover without adding a picture.
function ImagePicker({
  initialQuery,
  onAddFiles,
  onAddRemote,
  onClose,
}: {
  readonly initialQuery: string;
  readonly onAddFiles: (files: readonly File[], source: "upload" | "paste") => void;
  readonly onAddRemote: (url: string, alt: string, source: "arasaac" | "wikimedia") => void;
  readonly onClose: () => void;
}) {
  const [tab, setTab] = useState<PickerTab>("upload");
  const [query, setQuery] = useState(initialQuery);
  const [status, setStatus] = useState<"idle" | "loading" | "empty" | "error">("idle");
  const [arasaacHits, setArasaacHits] = useState<readonly ArasaacHit[]>([]);
  const [wikiHits, setWikiHits] = useState<readonly WikimediaHit[]>([]);
  const abortRef = useRef<AbortController | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    return () => abortRef.current?.abort();
  }, []);

  // The upload tab listens for Ctrl+V anywhere while it is open. A paste that
  // already landed on a word, chunk, or question is left to that row.
  useEffect(() => {
    if (tab !== "upload") return;
    function onPaste(event: ClipboardEvent) {
      if (event.defaultPrevented) return;
      const node = event.target;
      if (!(node instanceof Node)) return;
      // Rows add the picture themselves. Handling it here as well would
      // attach a second copy to the picker's slot.
      if (node instanceof Element && node.closest(".glossary-item, .chunk-block, .question-item, .reading-block, .ql-editor")) {
        return;
      }
      const files = filesFromClipboard(event.clipboardData);
      if (files.length === 0) return;
      event.preventDefault();
      onAddFiles(files, "paste");
    }
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
  }, [tab, onAddFiles]);

  //*******************************************************************************
  // The tab is the upload control. The file input stays in the DOM, visually
  // hidden, so this click can open the same chooser from any tab.
  function showUpload() {
    setTab("upload");
    setStatus("idle");
    fileRef.current?.click();
  }

  //*******************************************************************************
  async function runSearch() {
    const trimmed = query.trim();
    if (trimmed === "" || tab === "upload") return;
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setStatus("loading");
    try {
      if (tab === "arasaac") {
        const hits = await searchArasaac(trimmed, controller.signal);
        if (controller.signal.aborted) return;
        setArasaacHits(hits);
        setStatus(hits.length === 0 ? "empty" : "idle");
      } else {
        const hits = await searchWikimedia(trimmed, controller.signal);
        if (controller.signal.aborted) return;
        setWikiHits(hits);
        setStatus(hits.length === 0 ? "empty" : "idle");
      }
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") return;
      if (controller.signal.aborted) return;
      setStatus("error");
    }
  }

  //*******************************************************************************
  const errorText = tab === "arasaac"
    ? "Kunde inte hämta bildstöd. Försök igen."
    : "Kunde inte hämta foton. Försök igen.";

  return (
    <div className="image-picker no-print" role="dialog" aria-label="Lägg till bild">
      <div className="image-picker-header">
        <p className="image-picker-title">Lägg till bild</p>
        <button type="button" onClick={onClose}>Stäng</button>
      </div>
      <input
        ref={fileRef}
        className="image-picker-file-input"
        type="file"
        accept="image/*"
        multiple
        aria-label="Välj bilder"
        onChange={(event) => {
          onAddFiles(filesFromList(event.currentTarget.files), "upload");
          event.currentTarget.value = "";
        }}
      />
      <div className="image-picker-tabs" role="tablist" aria-label="Bildkälla">
        <button type="button" role="tab" aria-selected={tab === "upload"} onClick={showUpload}>
          Ladda upp / Klistra in
        </button>
        <button type="button" role="tab" aria-selected={tab === "arasaac"} onClick={() => { setTab("arasaac"); setStatus("idle"); }}>
          Bildstöd (ARASAAC)
        </button>
        <button type="button" role="tab" aria-selected={tab === "wikimedia"} onClick={() => { setTab("wikimedia"); setStatus("idle"); }}>
          Foton (Wikimedia)
        </button>
      </div>
      {tab === "upload" && (
        <div className="image-picker-panel" role="tabpanel">
          <p className="image-picker-hint">Du kan också klistra in en bild med Ctrl+V.</p>
        </div>
      )}
      {tab !== "upload" && (
        <div className="image-picker-panel" role="tabpanel">
          <form
            className="image-picker-search"
            onSubmit={(event) => {
              event.preventDefault();
              void runSearch();
            }}
          >
            <input
              aria-label={tab === "arasaac" ? "Sök bildstöd" : "Sök foton"}
              value={query}
              autoComplete="off"
              onChange={(event) => setQuery(event.target.value)}
            />
            <button type="submit" disabled={query.trim() === "" || status === "loading"}>Sök</button>
          </form>
          {status === "loading" && <p className="image-picker-status" role="status">Hämtar bilder…</p>}
          {status === "empty" && <p className="image-picker-status" role="status">Inga bilder hittades.</p>}
          {status === "error" && <p className="image-picker-status" role="alert">{errorText}</p>}
          {tab === "arasaac" && arasaacHits.length > 0 && (
            <ul className="image-picker-results">
              {arasaacHits.map((hit) => (
                <li key={hit.id}>
                  <button
                    type="button"
                    aria-label={`Välj bildstöd ${hit.label}`}
                    onClick={() => onAddRemote(hit.url, hit.label, "arasaac")}
                  >
                    <img src={hit.url} alt="" />
                  </button>
                </li>
              ))}
            </ul>
          )}
          {tab === "wikimedia" && wikiHits.length > 0 && (
            <ul className="image-picker-results">
              {wikiHits.map((hit) => (
                <li key={hit.thumburl}>
                  <button
                    type="button"
                    aria-label={`Välj foto ${hit.title}`}
                    onClick={() => onAddRemote(hit.thumburl, hit.title, "wikimedia")}
                  >
                    <img src={hit.thumburl} alt="" />
                  </button>
                </li>
              ))}
            </ul>
          )}
          <p className="image-picker-note">
            {tab === "arasaac"
              ? "Piktogram från ARASAAC (CC BY-NC-SA)."
              : "Foton från Wikimedia Commons. Kontrollera licensen innan du delar elevbladet."}
          </p>
        </div>
      )}
    </div>
  );
}

//*******************************************************************************
// The typed caption stays on screen. The figcaption is the same words on paper,
// so print never shows the input chrome. Klar hides the field: the preview
// is no longer an editor, and only a written caption remains.
function PictureCaption({
  image,
  onCaption,
  editable,
}: {
  readonly image: WorksheetImageItem;
  readonly onCaption: (id: string, caption: string) => void;
  // Klar hides the field. The written words stay in the figcaption.
  readonly editable: boolean;
}) {
  const trimmed = image.caption.trim();
  return (
    <>
      {editable && (
        <input
          className="worksheet-caption-input no-print"
          type="text"
          aria-label="Bildtext"
          placeholder="Bildtext (valfri)..."
          value={image.caption}
          onChange={(event) => onCaption(image.id, event.target.value)}
        />
      )}
      {trimmed !== "" && <figcaption className="worksheet-caption-print">{trimmed}</figcaption>}
    </>
  );
}

//*******************************************************************************
// Compact row for a word or a question. The thumb size is fixed in CSS so
// several pictures share one line. The picture itself can still be dragged
// onto another slot.
function InlineGallery({
  images,
  resizingImageId,
  onRemove,
  onCaption,
  onDragStart,
  onDragEnd,
  showCaption = true,
  captionEditable,
}: {
  readonly images: readonly WorksheetImageItem[];
  readonly resizingImageId: string | null;
  readonly onRemove: (id: string) => void;
  readonly onCaption: (id: string, caption: string) => void;
  readonly onDragStart: (event: ReactDragEvent<HTMLElement>, id: string) => void;
  readonly onDragEnd: () => void;
  // Ordlista keeps the caption under the word so it does not open a gap
  // between the picture and the term.
  readonly showCaption?: boolean;
  // The field exists only while Redigera is on.
  readonly captionEditable: boolean;
}) {
  if (images.length === 0) return null;
  return (
    <div className="worksheet-inline-gallery">
      {images.map((image) => (
        <figure
          key={image.id}
          className="worksheet-inline-figure"
          draggable={resizingImageId !== image.id}
          onDragStart={(event) => onDragStart(event, image.id)}
          onDragEnd={onDragEnd}
        >
          <div className="worksheet-image-frame">
            <img className="worksheet-inline-thumb" src={image.url} alt={image.alt} draggable={false} />
            <button
              type="button"
              className="inline-image-remove no-print"
              aria-label="Ta bort bild"
              onClick={() => onRemove(image.id)}
            >
              ×
            </button>
          </div>
          {showCaption && <PictureCaption image={image} onCaption={onCaption} editable={captionEditable} />}
        </figure>
      ))}
    </div>
  );
}

//*******************************************************************************
// A chunk or standalone figure. The corner grip is the only size control, and
// the whole figure moves when the teacher drags it to another slot.
function SectionFigure({
  image,
  isResizingImage,
  onResizeStart,
  onRemove,
  onCaption,
  onDragStart,
  onDragEnd,
  captionEditable,
}: {
  readonly image: WorksheetImageItem;
  readonly isResizingImage: boolean;
  readonly onResizeStart: (event: ReactPointerEvent<HTMLButtonElement>, image: WorksheetImageItem) => void;
  readonly onRemove: (id: string) => void;
  readonly onCaption: (id: string, caption: string) => void;
  readonly onDragStart: (event: ReactDragEvent<HTMLElement>, id: string) => void;
  readonly onDragEnd: () => void;
  // The field exists only while Redigera is on.
  readonly captionEditable: boolean;
}) {
  const beside = image.target.kind === "section" && image.target.position === "beside-text";
  return (
    <figure
      className={beside ? "worksheet-figure worksheet-figure--beside-text" : "worksheet-figure"}
      style={{ width: `${image.widthPercent}%` }}
      draggable={!isResizingImage}
      onDragStart={(event) => onDragStart(event, image.id)}
      onDragEnd={onDragEnd}
    >
      <div className="worksheet-image-frame">
        <img className="worksheet-figure-image" src={image.url} alt={image.alt} draggable={false} />
        <button
          type="button"
          className="inline-image-remove no-print"
          aria-label="Ta bort bild"
          onClick={() => onRemove(image.id)}
        >
          ×
        </button>
        <button
          type="button"
          className="worksheet-image-resize-handle no-print"
          aria-label="Ändra bildstorlek genom att dra"
          draggable={false}
          onMouseDown={(event) => {
            // mousedown is what arms a native drag on the draggable figure.
            // Once that drag starts, the browser stops sending pointermove
            // and the corner grip cannot change the width.
            event.preventDefault();
          }}
          onPointerDown={(event) => onResizeStart(event, image)}
          onDragStart={(event) => event.preventDefault()}
        />
      </div>
      <PictureCaption image={image} onCaption={onCaption} editable={captionEditable} />
    </figure>
  );
}

// --- Helpers ---

// A section is one # heading plus the paragraphs under it. Text that arrives
// before the first heading is its own section, so the sheet gets one + Bild
// for each title-and-text group instead of one button per sentence.
// @param rawText Continuous adapted text, including # subheadings.
// @returns Sections in reading order.
function passageSections(rawText: string): { heading: string | null; paragraphs: string[] }[] {
  const sections: { heading: string | null; paragraphs: string[] }[] = [];
  for (const block of readingBlocks(rawText)) {
    if (block.startsWith("#")) {
      sections.push({ heading: stripHeadingMarks(block), paragraphs: [] });
      continue;
    }
    const current = sections.at(-1);
    if (!current) {
      sections.push({ heading: null, paragraphs: [block] });
      continue;
    }
    current.paragraphs.push(block);
  }
  return sections;
}

//*******************************************************************************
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
// Pictures are omitted: the clipboard is for an LMS that does not receive the
// in-memory blob urls.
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
// Image controls are only passed for Läsförståelsefrågor. Chunk check-ins stay
// text-only so the picture button is not repeated on every small question.
// @param questions E-level questions, optionally with a sentence starter.
// @returns An ordered list with starters and ruled answer lines.
function QuestionList({
  questions,
  images = [],
  activeTarget = null,
  draggingImageId = null,
  resizingImageId = null,
  showAddButton = false,
  onTogglePicker,
  onPasteImages,
  onRemoveImage,
  onCaption,
  onDragStart,
  onDragEnd,
  onDropImage,
  renderPicker,
}: {
  readonly questions: readonly ComprehensionQuestion[];
  readonly images?: readonly WorksheetImageItem[];
  readonly activeTarget?: WorksheetImageTarget | null;
  readonly draggingImageId?: string | null;
  readonly resizingImageId?: string | null;
  readonly showAddButton?: boolean;
  readonly onTogglePicker?: (target: WorksheetImageTarget) => void;
  readonly onPasteImages?: (event: ReactClipboardEvent<HTMLElement>, target: WorksheetImageTarget) => void;
  readonly onRemoveImage?: (id: string) => void;
  readonly onCaption?: (id: string, caption: string) => void;
  readonly onDragStart?: (event: ReactDragEvent<HTMLElement>, id: string) => void;
  readonly onDragEnd?: () => void;
  readonly onDropImage?: (event: ReactDragEvent<HTMLElement>, target: WorksheetImageTarget) => void;
  readonly renderPicker?: (target: WorksheetImageTarget) => ReactNode;
}) {
  return (
    <ol className="question-list">
      {questions.map((item, index) => {
        const target: WorksheetImageTarget = { kind: "question", index };
        const slotImages = onTogglePicker ? imagesFor(images, target) : [];
        return (
          // Text and type together identify the question, so a regenerated list
          // keeps each row attached to the same wording and question type.
          <li
            key={`${item.question}::${item.question_type}`}
            className="question-item"
            tabIndex={onPasteImages ? 0 : undefined}
            onPaste={onPasteImages ? (event) => onPasteImages(event, target) : undefined}
            onDragOver={draggingImageId && onDropImage ? (event) => event.preventDefault() : undefined}
            onDrop={draggingImageId && onDropImage ? (event) => onDropImage(event, target) : undefined}
          >
            <div className="question-header">
              <span className="question-text">{item.question}</span>
              {item.question_type && (
                <span className="question-tag">{item.question_type}</span>
              )}
              {showAddButton && onTogglePicker && (
                <button
                  type="button"
                  className="add-image-btn no-print"
                  data-opens-image-picker=""
                  aria-expanded={activeTarget !== null && sameTarget(activeTarget, target)}
                  onClick={() => onTogglePicker(target)}
                >
                  + Bild
                </button>
              )}
            </div>
            {renderPicker?.(target)}
            {onRemoveImage && onCaption && onDragStart && onDragEnd && (
              <InlineGallery
                images={slotImages}
                resizingImageId={resizingImageId}
                onRemove={onRemoveImage}
                onCaption={onCaption}
                onDragStart={onDragStart}
                onDragEnd={onDragEnd}
                captionEditable={showAddButton}
              />
            )}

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
        );
      })}
    </ol>
  );
}

//*******************************************************************************
// --- Toolbar icons ---

// Stroke icons share the sample button's 24px grid so the toolbar reads as one
// product. aria-hidden keeps the Swedish label as the button's accessible name.
// @param children Stroke paths drawn in currentColor.
// @returns A decorative 1rem icon.
function ToolbarGlyph({ children }: { readonly children: ReactNode }) {
  return (
    <svg
      className="toolbar-btn-icon"
      aria-hidden="true"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {children}
    </svg>
  );
}

//*******************************************************************************

// A pencil while the sheet is still the generated view, a check once the
// teacher is editing and the button means "Klar".
// @param editing True while Redigera is active.
// @returns The icon for the edit toggle.
function EditGlyph({ editing }: { readonly editing: boolean }) {
  if (editing) {
    return (
      <ToolbarGlyph>
        <path d="M20 6 9 17l-5-5" />
      </ToolbarGlyph>
    );
  }
  return (
    <ToolbarGlyph>
      <path d="M12 20h9" />
      <path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z" />
    </ToolbarGlyph>
  );
}

//*******************************************************************************

// Two pages until the copy lands, then a check for "Kopierat!".
// @param copied True for the brief confirmation after a successful copy.
// @returns The icon for the copy button.
function CopyGlyph({ copied }: { readonly copied: boolean }) {
  if (copied) {
    return (
      <ToolbarGlyph>
        <path d="M20 6 9 17l-5-5" />
      </ToolbarGlyph>
    );
  }
  return (
    <ToolbarGlyph>
      <rect width="14" height="14" x="8" y="8" rx="2" />
      <path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2" />
    </ToolbarGlyph>
  );
}

//*******************************************************************************
// --- Main Component ---

// Show the generated worksheet on screen and offer edit, copy, print, pictures,
// and a way to leave the sheet behind.
// @param worksheet Structured E-level payload from POST /api/adapt.
// @param subject Teacher-selected subject, printed alone at the top right of the sheet.
// @param onDismiss Ask App to remove this elevblad. Absent in isolated preview tests.
// @param dismissDisabled True while adaptText() is running, so the button cannot fire.
// @param ref Section App scrolls into view when this worksheet object is new.
// @returns The preview toolbar and the printable A4 sheet.
export function WorksheetPreview({
  worksheet,
  subject,
  onDismiss,
  dismissDisabled = false,
  ref,
}: WorksheetPreviewProps) {
  const [copied, setCopied] = useState(false);
  const [isEditing, setIsEditing] = useState(false);
  // null until the teacher's first real edit, so an untouched sheet keeps the
  // structured render (CSS ruled lines, glossary grid) instead of the HTML copy.
  const [editedHtml, setEditedHtml] = useState<string | null>(null);
  // Worksheet the edits belong to. Compared by identity: App only creates a new
  // object when adaptText() succeeds, which is exactly when edits must be dropped.
  const [editedFor, setEditedFor] = useState(worksheet);
  const [images, setImages] = useState<WorksheetImageItem[]>([]);
  const [activePickerTarget, setActivePickerTarget] = useState<WorksheetImageTarget | null>(null);
  const [draggingImageId, setDraggingImageId] = useState<string | null>(null);
  const [resizingImageId, setResizingImageId] = useState<string | null>(null);
  const imagesRef = useRef(images);
  const sheetRef = useRef<HTMLElement>(null);
  const [pageMarks, setPageMarks] = useState<PageBreakMark[]>([]);
  const blobUrlsRef = useRef<Set<string>>(new Set());
  const draggingRef = useRef<string | null>(null);
  const resizeCleanupRef = useRef<(() => void) | null>(null);

  if (editedFor !== worksheet) {
    setEditedFor(worksheet);
    setEditedHtml(null);
    setIsEditing(false);
    setImages([]);
    setActivePickerTarget(null);
    setDraggingImageId(null);
    setResizingImageId(null);
  }

  // Releasing blob urls during render would run twice in Strict Mode and
  // break pictures that are still on screen. The cleanup runs when this
  // worksheet object is replaced or the preview unmounts. On the first
  // mount the set is empty, so the strict-mode replay has nothing to revoke.
  useEffect(() => {
    const urls = blobUrlsRef.current;
    return () => {
      releaseAllTracked(urls);
    };
  }, [worksheet]);

  useEffect(() => {
    return () => resizeCleanupRef.current?.();
  }, []);

  // Handlers read these after paint. Writing them during render trips the
  // refs lint and is unnecessary: a click cannot land before this effect.
  useEffect(() => {
    imagesRef.current = images;
  }, [images]);

  // The printed page is 269mm of this column. Measure after layout, and again
  // when a picture loads or the sheet changes width, so the line stays on the
  // first line of the next page. Marks are screen-only (.no-print).
  useLayoutEffect(() => {
    const sheet = sheetRef.current;
    if (!sheet) return;
    let cancelled = false;
    const update = () => {
      if (cancelled) return;
      const next = measureSheetPageBreaks(sheet);
      setPageMarks((current) => (samePageMarks(current, next) ? current : next));
    };
    update();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(update);
    observer?.observe(sheet);
    sheet.addEventListener("load", update, true);
    void document.fonts?.ready?.then(() => update());
    return () => {
      cancelled = true;
      observer?.disconnect();
      sheet.removeEventListener("load", update, true);
    };
  }, [worksheet, images, isEditing, editedHtml]);

  // A click outside the popover closes it. The opener itself is ignored so
  // its own click can toggle instead of fighting this listener.
  useEffect(() => {
    if (!activePickerTarget) return;
    function onPointerDown(event: PointerEvent) {
      const node = event.target;
      if (!(node instanceof Element)) return;
      if (node.closest(".image-picker, [data-opens-image-picker]")) return;
      setActivePickerTarget(null);
    }
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") setActivePickerTarget(null);
    }
    document.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [activePickerTarget]);

  const hasEdits = editedHtml !== null;

  //*******************************************************************************
  function togglePicker(target: WorksheetImageTarget) {
    setActivePickerTarget((current) => (current && sameTarget(current, target) ? null : target));
  }

  //*******************************************************************************
  function renderPicker(target: WorksheetImageTarget): ReactNode {
    if (!activePickerTarget || !sameTarget(activePickerTarget, target)) return null;
    return (
      <ImagePicker
        initialQuery={queryForTarget(target, worksheet)}
        onAddFiles={(files, source) => addFiles(files, source, target)}
        onAddRemote={(url, alt, source) => addRemote(url, alt, source, target)}
        onClose={() => setActivePickerTarget(null)}
      />
    );
  }

  //*******************************************************************************
  // A glossary word already showing a picture loses that picture. Other slots
  // keep every picture they have. Blob urls for the dropped pictures are revoked.
  // @param target Slot that is about to receive a picture.
  // @param keepId Picture that is moving onto the slot and must stay.
  function clearGlossarySlot(target: WorksheetImageTarget, keepId?: string) {
    if (!isGlossarySlot(target)) return;
    const displaced = imagesRef.current.filter(
      (image) => image.id !== keepId && sameTarget(image.target, target),
    );
    for (const image of displaced) releaseTracked(blobUrlsRef.current, image.url);
    setImages((current) => current.filter((image) => image.id === keepId || !sameTarget(image.target, target)));
  }

  //*******************************************************************************
  function addFiles(files: readonly File[], source: "upload" | "paste", target: WorksheetImageTarget) {
    if (files.length === 0) return;
    // One file for an Ordlista word, even when the chooser or clipboard offers several.
    const accepted = isGlossarySlot(target) ? files.slice(0, 1) : files;
    const additions: WorksheetImageItem[] = accepted.map((file) => {
      const url = URL.createObjectURL(file);
      blobUrlsRef.current.add(url);
      return {
        id: crypto.randomUUID(),
        url,
        alt: source === "paste" || file.name === "" ? "Inklistrad bild" : file.name,
        source,
        widthPercent: defaultWidthPercent(target),
        caption: "",
        target,
      };
    });
    if (isGlossarySlot(target)) {
      clearGlossarySlot(target);
      setActivePickerTarget(null);
    }
    setImages((current) => [...current, ...additions]);
  }

  //*******************************************************************************
  function addRemote(url: string, alt: string, source: "arasaac" | "wikimedia", target: WorksheetImageTarget) {
    if (isGlossarySlot(target)) {
      clearGlossarySlot(target);
      setActivePickerTarget(null);
    }
    setImages((current) => [
      ...current,
      {
        id: crypto.randomUUID(),
        url,
        alt,
        source,
        widthPercent: defaultWidthPercent(target),
        caption: "",
        target,
      },
    ]);
  }

  //*******************************************************************************
  function handleRowPaste(event: ReactClipboardEvent<HTMLElement>, target: WorksheetImageTarget) {
    const files = filesFromClipboard(event.clipboardData);
    if (files.length === 0) return;
    event.preventDefault();
    event.stopPropagation();
    addFiles(files, "paste", target);
  }

  //*******************************************************************************
  function removeImage(id: string) {
    const target = imagesRef.current.find((image) => image.id === id);
    if (!target) return;
    releaseTracked(blobUrlsRef.current, target.url);
    setImages((current) => current.filter((image) => image.id !== id));
  }

  //*******************************************************************************
  function setCaption(id: string, caption: string) {
    setImages((current) => current.map((image) => (image.id === id ? { ...image, caption } : image)));
  }

  //*******************************************************************************
  function setWidth(id: string, widthPercent: number) {
    setImages((current) => current.map((image) => {
      if (image.id !== id) return image;
      const next = Math.min(maxWidthPercent(image.target), Math.max(minWidthPercent(image.target), widthPercent));
      if (next === image.widthPercent) return image;
      return { ...image, widthPercent: next };
    }));
  }

  //*******************************************************************************
  function moveImageTo(id: string, target: WorksheetImageTarget) {
    if (isGlossarySlot(target)) clearGlossarySlot(target, id);
    setImages((current) => current.map((image) => (image.id === id ? retargetImage(image, target) : image)));
  }

  //*******************************************************************************
  function beginResize(event: ReactPointerEvent<HTMLButtonElement>, image: WorksheetImageItem) {
    event.preventDefault();
    event.stopPropagation();
    const handle = event.currentTarget;
    const figure = handle.closest(".worksheet-figure");
    // Clear this before the browser's drag controller sees the following
    // mousemove. A native drag never emits the pointermove events below.
    if (figure instanceof HTMLElement) figure.draggable = false;
    const parentWidth = slotWidth(handle, image);
    if (parentWidth <= 0) {
      if (figure instanceof HTMLElement) figure.draggable = true;
      return;
    }
    try {
      handle.setPointerCapture(event.pointerId);
    } catch {
      // jsdom has no pointer capture. Window listeners still see the test events.
    }
    resizeCleanupRef.current?.();
    const startX = event.clientX;
    const startWidth = image.widthPercent;
    const max = maxWidthPercent(image.target);
    const min = minWidthPercent(image.target);
    setResizingImageId(image.id);
    const onMove = (moveEvent: PointerEvent) => {
      const delta = ((moveEvent.clientX - startX) / parentWidth) * 100;
      const next = Math.round(Math.min(max, Math.max(min, startWidth + delta)));
      setWidth(image.id, next);
    };
    const onUp = () => {
      if (handle.hasPointerCapture?.(event.pointerId)) handle.releasePointerCapture(event.pointerId);
      setResizingImageId(null);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
      resizeCleanupRef.current = null;
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
    resizeCleanupRef.current = onUp;
  }

  //*******************************************************************************
  function handleFigureDragStart(event: ReactDragEvent<HTMLElement>, id: string) {
    const node = event.target;
    if (node instanceof Element && node.closest("button, input, select, textarea")) {
      event.preventDefault();
      return;
    }
    event.dataTransfer?.setData("text/plain", id);
    if (event.dataTransfer) event.dataTransfer.effectAllowed = "move";
    draggingRef.current = id;
    setDraggingImageId(id);
  }

  //*******************************************************************************
  function handleFigureDragEnd() {
    draggingRef.current = null;
    setDraggingImageId(null);
  }

  //*******************************************************************************
  function handleFigureDrop(event: ReactDragEvent<HTMLElement>, target: WorksheetImageTarget) {
    event.preventDefault();
    event.stopPropagation();
    const id = draggingRef.current ?? draggingImageId;
    if (!id) return;
    moveImageTo(id, target);
    draggingRef.current = null;
    setDraggingImageId(null);
  }

  //*******************************************************************************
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
  // "Redigera" only reveals the + Bild controls. The formatted sheet
  // stays mounted so each heading and paragraph can take a picture.
  function handleToggleEdit() {
    setIsEditing((current) => !current);
  }

  //*******************************************************************************
  function renderSectionSlot(position: WorksheetSectionPosition): ReactNode {
    const slotImages = imagesFor(images, { kind: "section", position });
    const showDrop = draggingImageId !== null;
    if (slotImages.length === 0 && !showDrop) return null;
    return (
      <div
        className="worksheet-section-slot"
        data-position={position}
        onDragOver={showDrop ? (event) => event.preventDefault() : undefined}
        onDrop={showDrop ? (event) => handleFigureDrop(event, { kind: "section", position }) : undefined}
      >
        {showDrop && (
          <div
            className="worksheet-drop-zone no-print"
            onDragOver={(event) => event.preventDefault()}
            onDrop={(event) => handleFigureDrop(event, { kind: "section", position })}
          >
            Släpp bilden: {SECTION_LABELS[position]}
          </div>
        )}
        {slotImages.length > 0 && (
          <div className="worksheet-section-gallery">
            {slotImages.map((image) => (
              <SectionFigure
                key={image.id}
                image={image}
                isResizingImage={resizingImageId === image.id}
                onResizeStart={beginResize}
                onRemove={removeImage}
                onCaption={setCaption}
                onDragStart={handleFigureDragStart}
                onDragEnd={handleFigureDragEnd}
                captionEditable={isEditing}
              />
            ))}
          </div>
        )}
      </div>
    );
  }

  //*******************************************************************************
  // One + Bild per section (the heading and the paragraphs under it). The
  // picker has to live in the heading row: that row is the positioned anchor,
  // so the popover opens under the button instead of at the bottom of the page.
  // @param rawText Continuous adapted text, including # subheadings.
  // @returns The reading sections with their picture slots.
  function renderPassage(rawText: string) {
    return passageSections(rawText).map((section, index) => {
      const target: WorksheetImageTarget = { kind: "passage", index };
      const slotImages = imagesFor(images, target);
      return (
        <div
          key={`passage-${index}`}
          className="reading-block"
          onPaste={(event) => handleRowPaste(event, target)}
          onDragOver={draggingImageId ? (event) => event.preventDefault() : undefined}
          onDrop={draggingImageId ? (event) => handleFigureDrop(event, target) : undefined}
        >
          <div className="chunk-heading-row">
            {section.heading && <h4 className="body-subheading">{section.heading}</h4>}
            {isEditing && (
              <button
                type="button"
                className="add-image-btn no-print"
                data-opens-image-picker=""
                aria-expanded={activePickerTarget !== null && sameTarget(activePickerTarget, target)}
                onClick={() => togglePicker(target)}
              >
                + Bild
              </button>
            )}
            {isEditing && renderPicker(target)}
          </div>
          {slotImages.length > 0 && (
            <div className="worksheet-section-slot" data-position={`passage-${index}`}>
              <div className="worksheet-section-gallery">
                {slotImages.map((image) => (
                  <SectionFigure
                    key={image.id}
                    image={image}
                    isResizingImage={resizingImageId === image.id}
                    onResizeStart={beginResize}
                    onRemove={removeImage}
                    onCaption={setCaption}
                    onDragStart={handleFigureDragStart}
                    onDragEnd={handleFigureDragEnd}
                    captionEditable={isEditing}
                  />
                ))}
              </div>
            </div>
          )}
          {section.paragraphs.map((paragraph, paragraphIndex) => (
            <p key={`${index}-${paragraphIndex}`}>{paragraph}</p>
          ))}
        </div>
      );
    });
  }

  //*******************************************************************************
  function renderChunk(chunk: AdaptationResponse["chunks"][number], index: number) {
    const target: WorksheetImageTarget = { kind: "chunk", index };
    const slotImages = imagesFor(images, target);
    return (
      // Heading plus body identifies the section. The visible label still uses the list position as Del N.
      <section
        key={`${chunk.heading}::${chunk.text}`}
        className="sheet-section chunk-block"
        tabIndex={0}
        onPaste={(event) => handleRowPaste(event, target)}
        onDragOver={draggingImageId ? (event) => event.preventDefault() : undefined}
        onDrop={draggingImageId ? (event) => handleFigureDrop(event, target) : undefined}
      >
        <div className="chunk-heading-row">
          <h3>
            Del {index + 1}: {stripHeadingMarks(chunk.heading)}
          </h3>
          {isEditing && (
            <button
              type="button"
              className="add-image-btn no-print"
              data-opens-image-picker=""
              aria-expanded={activePickerTarget !== null && sameTarget(activePickerTarget, target)}
              onClick={() => togglePicker(target)}
            >
              + Bild
            </button>
          )}
          {isEditing && renderPicker(target)}
        </div>
        {slotImages.length > 0 && (
          <div className="worksheet-section-slot" data-position={`chunk-${index}`}>
            <div className="worksheet-section-gallery">
              {slotImages.map((image) => (
                <SectionFigure
                  key={image.id}
                  image={image}
                  isResizingImage={resizingImageId === image.id}
                  onResizeStart={beginResize}
                  onRemove={removeImage}
                  onCaption={setCaption}
                  onDragStart={handleFigureDragStart}
                  onDragEnd={handleFigureDragEnd}
                  captionEditable={isEditing}
                />
              ))}
            </div>
          </div>
        )}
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
    );
  }

  //*******************************************************************************
  return (
    <section
      ref={ref}
      className={[
        "worksheet-wrapper",
        isEditing ? "is-editing" : "",
        resizingImageId ? "is-resizing-image" : "",
        draggingImageId ? "is-dragging-image" : "",
      ].filter(Boolean).join(" ")}
      aria-label="Genererat elevblad"
    >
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
            <EditGlyph editing={isEditing} />
            {isEditing ? "Klar" : "Redigera"}
          </button>
          <button
            type="button"
            className="secondary-btn"
            onClick={handleCopyText}
          >
            <CopyGlyph copied={copied} />
            {copied ? "Kopierat!" : "Kopiera text"}
          </button>
          {/* clear-btn matches the form's destructive actions. The toolbar is
              already .no-print, so this never reaches the A4 sheet (US6). */}
          <button
            type="button"
            className="clear-btn"
            onClick={onDismiss}
            disabled={dismissDisabled}
          >
            <ToolbarGlyph>
              <path d="M3 6h18" />
              <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6" />
              <path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
            </ToolbarGlyph>
            Ta bort
          </button>
          <button
            type="button"
            className="primary-btn"
            onClick={() => window.print()}
          >
            <ToolbarGlyph>
              <path d="M6 9V2h12v7" />
              <path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2" />
              <path d="M6 14h12v8H6z" />
            </ToolbarGlyph>
            Skriv ut / Spara PDF
          </button>
        </div>
      </div>
      {// Printable A4 student document
      }
      <article ref={sheetRef} className="worksheet-sheet" lang="und" spellCheck={false} translate="no">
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
        {!hasEdits && (
          <>
            {renderSectionSlot("top")}
            <h2 className="sheet-title">{stripHeadingMarks(worksheet.adapted_title)}</h2>

            {// Optional Glossary placed before the text as pre-reading support
            }
            {worksheet.glossary.length > 0 && (
              <section className="sheet-section glossary-box">
                <h3>Ordlista</h3>
                <dl className="glossary-list">
                  {worksheet.glossary.map((entry, index) => {
                    const target: WorksheetImageTarget = { kind: "glossary", index };
                    const slotImages = imagesFor(images, target);
                    return (
                      // Term plus explanation identifies the entry when the list is regenerated.
                      <div
                        key={`${entry.term}::${entry.explanation}`}
                        className="glossary-item"
                        tabIndex={0}
                        onPaste={(event) => handleRowPaste(event, target)}
                        onDragOver={draggingImageId ? (event) => event.preventDefault() : undefined}
                        onDrop={draggingImageId ? (event) => handleFigureDrop(event, target) : undefined}
                      >
                        <div className="glossary-term">
                          {/* The picture cell is the first column. + Bild is there
                              only while the word has no picture, so it cannot
                              replace the image. Deleting the picture brings
                              the button back. */}
                          {(isEditing || slotImages.length > 0) && (
                            <div className="glossary-picture">
                              <InlineGallery
                                images={slotImages}
                                resizingImageId={resizingImageId}
                                onRemove={removeImage}
                                onCaption={setCaption}
                                onDragStart={handleFigureDragStart}
                                onDragEnd={handleFigureDragEnd}
                                captionEditable={isEditing}
                              />
                              {isEditing && slotImages.length === 0 && (
                                <button
                                  type="button"
                                  className="add-image-btn no-print"
                                  data-opens-image-picker=""
                                  aria-expanded={activePickerTarget !== null && sameTarget(activePickerTarget, target)}
                                  onClick={() => togglePicker(target)}
                                >
                                  + Bild
                                </button>
                              )}
                              {isEditing && slotImages.length === 0 && renderPicker(target)}
                            </div>
                          )}
                          <div className="glossary-term-row">
                            <dt>{entry.term}</dt>
                          </div>
                        </div>
                        <dd>{entry.explanation}</dd>
                      </div>
                    );
                  })}
                </dl>
              </section>
            )}

            {renderSectionSlot("before-text")}

            {// Mode A: Chunked text with inline check-in questions
            }
            {worksheet.chunks.length > 0 && (
              <div className="chunks-container worksheet-reading-row">
                {renderSectionSlot("beside-text")}
                {worksheet.chunks.map((chunk, index) => renderChunk(chunk, index))}
              </div>
            )}

            {// Mode B & C: Continuous simplified or verbatim original text
            }
            {worksheet.chunks.length === 0 && worksheet.adapted_text && (
              <section className="sheet-section reading-body worksheet-reading-row">
                {renderSectionSlot("beside-text")}
                {renderPassage(worksheet.adapted_text)}
              </section>
            )}

            {worksheet.chunks.length === 0 && !worksheet.adapted_text && renderSectionSlot("beside-text")}

            {renderSectionSlot("after-text")}

            {// Bottom comprehension questions (for non-chunked modes)
            }
            {worksheet.questions.length > 0 && (
              <section className="sheet-section questions-section">
                <h3>Läsförståelsefrågor</h3>
                <QuestionList
                  questions={worksheet.questions}
                  images={images}
                  activeTarget={activePickerTarget}
                  draggingImageId={draggingImageId}
                  resizingImageId={resizingImageId}
                  showAddButton={isEditing}
                  onTogglePicker={togglePicker}
                  onPasteImages={handleRowPaste}
                  onRemoveImage={removeImage}
                  onCaption={setCaption}
                  onDragStart={handleFigureDragStart}
                  onDragEnd={handleFigureDragEnd}
                  onDropImage={handleFigureDrop}
                  renderPicker={renderPicker}
                />
              </section>
            )}

            {renderSectionSlot("bottom")}
          </>
        )}
        {// Screen-only. printPageBreaks.ts places each line where the next A4 page starts.
        }
        {pageMarks.map((mark) => (
          <div
            key={mark.page}
            className="page-break-mark no-print"
            style={{ top: `${mark.topPx}px` }}
            aria-hidden="true"
          >
            <span className="page-break-mark-label">Sida {mark.page}</span>
          </div>
        ))}
      </article>
    </section>
  );
}

//*******************************************************************************
