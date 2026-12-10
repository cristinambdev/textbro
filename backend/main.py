"""FastAPI entry point, CORS setup, and HTTP routes for Trisco.

Keeps HTTP request handling thin by delegating file extraction to file_parser.py
and pedagogical AI adaptation to adapter_service.py.
Affects: frontend/src/App.tsx (silent GET /health warm-up and the 5 MB image guard),
frontend/src/services/adaptApi.ts (POST /api/adapt, MAX_SOURCE_CHARS, and MAX_IMAGE_BYTES),
frontend/src/components/InputForm.tsx (same character cap and image size warning),
backend/tests/test_health.py (GET /health),
backend/tests/test_source_limit.py (POST /api/adapt length guard),
backend/tests/test_file_extraction.py (table text and empty uploads), and
backend/tests/test_image_upload.py (photo bytes sent to Gemini).
"""

import logging
import os

from dotenv import load_dotenv
from fastapi import FastAPI, File, Form, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware

from adapter_service import (
    TEACHER_SERVICE_OVERLOADED,
    TEACHER_WORKSHEET_FAILED,
    TextMode,
    generate_adaptation,
)
from file_parser import extract_text_from_upload, is_image_filename, validate_image_upload
from schemas import AdaptationResponse

# Load GEMINI_API_KEY from a local .env file if present during development.
load_dotenv()

# adapter_service logs token counts at INFO. This must run before FastAPI is
# created so those lines show in the Uvicorn console. Uvicorn leaves the root
# logger at WARNING, which would hide them.
logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] %(name)s: %(message)s",
)
logger = logging.getLogger(__name__)

# --- App & CORS Setup ---
app = FastAPI(
    title="Trisco API",
    description="Textanpassning, ordlistor och läsförståelse i ett steg, med valbara textlägen och stödmoduler.",
    version="0.1.0",
)

# Allow the local Vite + React dev server to call this API during development.
# allow_methods "*" includes GET, so the page-load warm-up can reach /health
# from those origins. Affects: frontend/src/App.tsx.
default_origins = "http://localhost:5173,http://127.0.0.1:5173"
allowed_origins = [
    origin.strip()
    for origin in os.environ.get("CORS_ORIGINS", default_origins).split(",")
    if origin.strip()
]
# Multipart uploads send Content-Type. "*" lets that preflight through for
# every origin listed above.
allowed_headers = ["*"]
app.add_middleware(
    CORSMiddleware,
    allow_origins=allowed_origins,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=allowed_headers,
)

# --- Health Check ---
# /health is the silent warm-up target. /api/health stays so the existing
# contract (specs T004) keeps returning the same payload. Neither path calls
# Gemini or reads uploads.
@app.get("/health")
@app.get("/api/health")
def health_check() -> dict[str, str]:
    """Verify that the backend process is awake without calling an external API.

    Returns:
        A static status object. A normal return is HTTP 200.
    """
    return {"status": "ok"}


# Free-tier Gemini calls time out and exhaust the token budget on a long chapter.
# 12_000 characters is the cap for pasted text and for text extracted from an
# upload. The teacher form mirrors this constant.
# Affects: frontend/src/services/adaptApi.ts and frontend/src/components/InputForm.tsx.
MAX_SOURCE_CHARS = 12_000

# --- API Endpoints ---
@app.post("/api/adapt", response_model=AdaptationResponse)
async def adapt_text(
    text: str = Form(default=""),
    file: UploadFile | None = File(default=None),
    grade: str = Form(default="Åk 7–9"),
    subject: str = Form(default="SO / NO"),
    text_language: str = Form(default="Svenska"),
    support_language: str = Form(default="Svenska"),
    text_mode: TextMode = Form(default="simplified"),
    include_glossary: bool = Form(default=True),
    include_questions: bool = Form(default=True),
    include_sentence_starters: bool = Form(default=True),
) -> AdaptationResponse:
    """Extract input text in memory and return an E-level adapted worksheet.

    Args:
        text: Pasted source text from the teacher (used if no file is uploaded).
        file: Optional .txt, .pdf, .docx, or image (.jpg, .jpeg, .png, .webp)
            processed in RAM. Images are not extracted to text.
        grade: Target grade level (e.g., 'Åk 4–6', 'Åk 7–9', 'Gymnasiet').
        subject: School subject (e.g., 'SO / NO', 'Engelska', 'Spanska').
        text_language: Language of the source and adapted text.
        support_language: Language for glossary explanations and questions.
        text_mode: Adaptation mode ('simplified', 'chunked', or 'original').
        include_glossary: Whether to generate a 5–8 term glossary.
        include_questions: Whether to generate E-level comprehension questions.
        include_sentence_starters: Whether to attach sentence starters to questions.

    Returns:
        A validated AdaptationResponse JSON payload.

    Raises:
        HTTPException: 400 when the form has no source, when an uploaded file
            has no readable text, when the source is longer than
            MAX_SOURCE_CHARS, when an image is empty or larger than 5 MB, or
            when Gemini cannot read a photo. The size and length checks run
            before generate_adaptation. An unreadable photo is a 400 raised
            inside generate_adaptation and re-raised here so it is not a 502.
    """
    source_text = text.strip()
    # A named upload is not the same as an empty form. A scanned PDF can
    # extract to "" even though the teacher did attach a file.
    # Affects: backend/tests/test_file_extraction.py.
    has_uploaded_file = file is not None and bool(file.filename)
    image_bytes: bytes | None = None
    image_mime_type: str | None = None

    # Uploaded files take priority over pasted text and are read strictly in RAM.
    # An image is not run through the .txt/.pdf/.docx extractor: pypdf would
    # reject a PNG, and the page text is what Gemini's image part is for.
    # Affects: backend/file_parser.py and backend/adapter_service.py.
    if has_uploaded_file and file is not None:
        raw_bytes = await file.read()
        if is_image_filename(file.filename):
            image_mime_type = validate_image_upload(file.filename, raw_bytes)
            image_bytes = raw_bytes
        else:
            source_text = extract_text_from_upload(file, raw_bytes).strip()

    # A photo is a source even when the textarea is empty, and its size was
    # already checked. The character cap measures extracted text, which a
    # photo does not have. A long unused paste must not block the image.
    if image_bytes is None:
        if not source_text and has_uploaded_file is True:
            raise HTTPException(
                status_code=400,
                detail="Det gick inte att hitta någon läsbar text i filen. Om det är en skannad PDF eller ett dokument med bilder, prova att klistra in texten direkt i rutan i stället.",
            )

        if not source_text:
            raise HTTPException(
                status_code=400,
                detail="Klistra in en text eller ladda upp en fil (.txt, .pdf, .docx, .jpg, .png, .webp) först.",
            )

        # Count characters after strip() and after file extraction, so a long .pdf,
        # .docx, .txt, or paste all hit the same guard. Affects: adaptApi.ts.
        if len(source_text) > MAX_SOURCE_CHARS:
            raise HTTPException(
                status_code=400,
                detail="Texten är för lång (max 12 000 tecken). Korta ner den eller ladda upp ett kortare avsnitt.",
            )

    try:
        return generate_adaptation(
            # The paste is not the source once a photo is attached. Passing it
            # through would let original mode overwrite the transcription.
            text="" if image_bytes is not None else source_text,
            grade=grade,
            subject=subject,
            text_language=text_language,
            support_language=support_language,
            text_mode=text_mode,
            include_glossary=include_glossary,
            include_questions=include_questions,
            include_sentence_starters=include_sentence_starters,
            image_bytes=image_bytes,
            image_mime_type=image_mime_type,
        )
    except HTTPException:
        # generate_adaptation raises 400 when a photo has no legible text.
        # The handler below would otherwise turn that into 502.
        raise
    except ValueError as err:
        # adapter_service logs the missing key or Gemini status, then raises a
        # teacher-facing sentence. Log the chained cause here as well so an
        # operator reading only this module still sees the underlying failure.
        # Affects: adapter_service.py (TEACHER_SERVICE_OVERLOADED / TEACHER_WORKSHEET_FAILED).
        logger.exception("Worksheet generation failed: %s", err.__cause__ or err)
        status_code = 503 if str(err) == TEACHER_SERVICE_OVERLOADED else 500
        raise HTTPException(status_code=status_code, detail=str(err)) from err
    except Exception as err:
        logger.exception("Unexpected error during worksheet generation")
        raise HTTPException(
            status_code=502,
            detail=TEACHER_WORKSHEET_FAILED,
        ) from err
