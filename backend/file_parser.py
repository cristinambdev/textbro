"""In-memory text extraction for uploaded teacher documents (.txt, .pdf, .docx).

Satisfies constitution.md Rule 4 (Privacy by Design) by reading file bytes
directly from RAM without writing temporary files to disk.
.docx text includes body paragraphs and table cells. A worksheet that lives
only in a table would otherwise extract as empty and never reach the
12,000-character guard in main.py.
.jpg, .jpeg, .png, and .webp are not extracted here. main.py sends those
bytes to Gemini unchanged, so this module only checks the extension, that
the bytes are non-empty, and that they stay within 5 MB.
Affects: backend/main.py (called by the /api/adapt endpoint),
backend/adapter_service.py (receives image bytes this module does not decode),
backend/tests/test_file_extraction.py, and backend/tests/test_image_upload.py.
"""

import io
import docx
from fastapi import HTTPException, UploadFile  
from pypdf import PdfReader

# --- Constants ---
SUPPORTED_EXTENSIONS: tuple[str, ...] = (".txt", ".pdf", ".docx")

# Photos and screenshots skip extract_text_from_upload. The extension picks the
# MIME type Gemini needs; the bytes themselves are not decoded.
# Affects: backend/main.py and backend/adapter_service.py.
ALLOWED_IMAGE_EXTENSIONS = {".jpg", ".jpeg", ".png", ".webp"}
IMAGE_MIME_TYPES: dict[str, str] = {
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".png": "image/png",
    ".webp": "image/webp",
}
# 5 MB matches the teacher-facing sentence. Exactly this size is still accepted.
MAX_IMAGE_BYTES = 5 * 1024 * 1024
IMAGE_TOO_LARGE_DETAIL = (
    "Bilden är för stor (max 5 MB). Prova att beskära bilden eller ta en skärmdump med lägre upplösning."
)
IMAGE_EMPTY_DETAIL = "Bilden är tom. Ladda upp en bild som innehåller text."


# --- Image Uploads ---
def filename_suffix(filename: str | None) -> str:
    """Return the lower-case extension, including the dot.
    The last suffix wins, so "foto.jpg.txt" stays a text file and
    "sida.PNG" is an image. A name with no dot has no suffix.
    Args:
        filename: Original upload name, or None when the part was unnamed.
    Returns:
        A suffix such as ".png", or "" when the name has no extension.
    """
    name = (filename or "").strip().lower()
    dot = name.rfind(".")
    if dot < 0:
        return ""
    return name[dot:]


def is_image_filename(filename: str | None) -> bool:
    """Return whether this upload should skip text extraction.
    Args:
        filename: Original upload name, or None when the part was unnamed.
    Returns:
        True for .jpg, .jpeg, .png, and .webp.
    """
    return filename_suffix(filename) in ALLOWED_IMAGE_EXTENSIONS


def validate_image_upload(filename: str | None, content: bytes) -> str:
    """Reject an empty or oversized image and return its MIME type.
    The bytes are not opened. Gemini reads them, and writing a temp image
    would break the RAM-only rule in constitution.md.
    Affects: backend/main.py (400 before generate_adaptation) and
    frontend/src/services/adaptApi.ts (same 5 MB sentence).

    Args:
        filename: Upload name used to choose the MIME type.
        content: Raw image bytes already read into memory.

    Returns:
        MIME type such as "image/png".

    Raises:
        HTTPException: 400 when the extension is not an image, the bytes are
            empty, or the file is larger than MAX_IMAGE_BYTES.
    """
    mime_type = IMAGE_MIME_TYPES.get(filename_suffix(filename))
    if mime_type is None:
        supported = ", ".join(sorted(ALLOWED_IMAGE_EXTENSIONS))
        raise HTTPException(
            status_code=400,
            detail=f"Filformatet stöds inte. Använd {supported}.",
        )
    if len(content) == 0:
        raise HTTPException(status_code=400, detail=IMAGE_EMPTY_DETAIL)
    if len(content) > MAX_IMAGE_BYTES:
        raise HTTPException(status_code=400, detail=IMAGE_TOO_LARGE_DETAIL)
    return mime_type


# --- DOCX Extraction ---
def _extract_docx_text(content: bytes) -> str:
    """Read paragraph and table-cell text from a .docx held in memory.

    `document.paragraphs` skips text stored in tables, which is where many
    teacher worksheets keep the whole passage. Each non-empty piece is kept
    so the character count in main.py matches the words the teacher sees.
    A horizontally merged cell is the same XML element (`cell._tc`) repeated
    once per spanned column; recording those elements keeps that text from
    being appended again for every column.

    Args:
        content: Raw .docx bytes already read into memory.

    Returns:
        Non-empty paragraph and table-cell strings joined by newlines.
    """
    # .docx files are zipped XML archives; BytesIO avoids writing temp files to disk.
    document = docx.Document(io.BytesIO(content))
    pieces: list[str] = []
    seen_tcs: set[object] = set()

    for paragraph in document.paragraphs:
        text = paragraph.text.strip()
        if text:
            pieces.append(text)

    for table in document.tables:
        for row in table.rows:
            for cell in row.cells:
                # Merged columns share one <w:tc>. The second yield is the same cell.
                if cell._tc in seen_tcs:
                    continue
                seen_tcs.add(cell._tc)
                text = cell.text.strip()
                if text:
                    pieces.append(text)

    return "\n".join(pieces)


# --- Public Functions ---
def extract_text_from_upload(file: UploadFile, content: bytes) -> str:
    """Extract plain text in memory from an uploaded .txt, .pdf, or .docx file.

    Args:
        file: The FastAPI UploadFile metadata object (used to inspect filename).
        content: Raw file bytes already read into memory.

    Returns:
        Extracted plain text as a single string.

    Raises:
        HTTPException: 400 error if the file extension is unsupported.
    """
    filename = (file.filename or "").lower()

    if filename.endswith(".txt"):
        # Ignore invalid byte sequences so legacy Windows encodings do not crash the request.
        return content.decode("utf-8", errors="ignore")

    if filename.endswith(".pdf"):
        # Wrap bytes in BytesIO so pypdf parses the PDF strictly in memory.
        reader = PdfReader(io.BytesIO(content))
        return "\n".join(page.extract_text() or "" for page in reader.pages)

    if filename.endswith(".docx"):
        return _extract_docx_text(content)

    supported = ", ".join(SUPPORTED_EXTENSIONS)
    raise HTTPException(
        status_code=400,
        detail=f"Filformatet stöds inte. Använd {supported}.",
    )
