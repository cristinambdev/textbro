"""In-memory text extraction for uploaded teacher documents (.txt, .pdf, .docx).

Satisfies constitution.md Rule 4 (Privacy by Design) by reading file bytes
directly from RAM without writing temporary files to disk.
.docx text includes body paragraphs and table cells. A worksheet that lives
only in a table would otherwise extract as empty and never reach the
12,000-character guard in main.py.
Affects: backend/main.py (called by the /api/adapt endpoint) and
backend/tests/test_file_extraction.py.
"""

import io
import docx
from fastapi import HTTPException, UploadFile  
from pypdf import PdfReader

# --- Constants ---
SUPPORTED_EXTENSIONS: tuple[str, ...] = (".txt", ".pdf", ".docx")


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
