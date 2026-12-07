"""In-memory text extraction for uploaded teacher documents (.txt, .pdf, .docx).

Satisfies constitution.md Rule 4 (Privacy by Design) by reading file bytes
directly from RAM without writing temporary files to disk.
Influences: backend/main.py (called by the /api/adapt endpoint).
"""

import io
import docx
from fastapi import HTTPException, UploadFile  
from pypdf import PdfReader

# --- Constants ---
SUPPORTED_EXTENSIONS: tuple[str, ...] = (".txt", ".pdf", ".docx")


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
        # .docx files are zipped XML archives; BytesIO avoids writing temp files to disk.
        document = docx.Document(io.BytesIO(content))
        return "\n".join(paragraph.text for paragraph in document.paragraphs)

    supported = ", ".join(SUPPORTED_EXTENSIONS)
    raise HTTPException(
        status_code=400,
        detail=f"Filformatet stöds inte. Använd {supported}.",
    )
