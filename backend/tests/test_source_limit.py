"""HTTP checks for the 12,000-character source cap on POST /api/adapt.

Gemini is replaced with a recorder. A passing test is a 400 whose recorder
stayed empty, or a 200 whose recorder received the stripped source. Uploads
are built in memory. Affects: backend/main.py (MAX_SOURCE_CHARS).
"""

import io
from typing import Any

import docx
import pytest
from fastapi.testclient import TestClient
from main import MAX_SOURCE_CHARS, app
from schemas import AdaptationResponse

client = TestClient(app)

TOO_LONG = (
    "Texten är för lång (max 12 000 tecken). Korta ner den eller ladda upp ett kortare avsnitt."
)
EMPTY_SOURCE = "Klistra in en text eller ladda upp en fil (.txt, .pdf, .docx, .jpg, .png, .webp) först."

# --- Fixtures ---


def _worksheet() -> AdaptationResponse:
    """Build the smallest schema-valid worksheet the route can return.

    Returns:
        An AdaptationResponse with a title and one sentence of adapted text.
    """
    return AdaptationResponse(adapted_title="Titel", adapted_text="Kort.")


def _capture_generation(monkeypatch: pytest.MonkeyPatch) -> list[dict[str, Any]]:
    """Replace generate_adaptation so a test can see whether Gemini would run.

    Args:
        monkeypatch: Pytest helper that restores the real function afterwards.

    Returns:
        A list the fake appends to. One dict per call, with the keyword arguments.
    """
    calls: list[dict[str, Any]] = []

    def _generate(**kwargs: Any) -> AdaptationResponse:
        calls.append(kwargs)
        return _worksheet()

    # Patch the name adapt_text calls, not the definition in adapter_service.
    monkeypatch.setattr("main.generate_adaptation", _generate)
    return calls


def _docx_bytes(text: str) -> bytes:
    """Pack one paragraph into a .docx byte string without touching the disk.

    Args:
        text: Paragraph text file_parser will extract back out.

    Returns:
        The .docx archive as bytes.
    """
    buffer = io.BytesIO()
    document = docx.Document()
    document.add_paragraph(text)
    document.save(buffer)
    return buffer.getvalue()


# --- Tests ---


def test_pasted_text_over_the_cap_never_calls_gemini(monkeypatch: pytest.MonkeyPatch) -> None:
    """12,001 pasted characters return 400 and do not call generate_adaptation."""
    calls = _capture_generation(monkeypatch)

    response = client.post("/api/adapt", data={"text": "a" * (MAX_SOURCE_CHARS + 1)})

    assert response.status_code == 400
    assert response.json()["detail"] == TOO_LONG
    assert calls == []


def test_pasted_text_at_the_cap_reaches_generation(monkeypatch: pytest.MonkeyPatch) -> None:
    """Exactly 12,000 characters is accepted, and surrounding whitespace is stripped first."""
    calls = _capture_generation(monkeypatch)
    source = "ä" * MAX_SOURCE_CHARS

    response = client.post("/api/adapt", data={"text": f"  {source}\n", "text_mode": "chunked"})

    assert response.status_code == 200
    assert calls[0]["text"] == source
    assert calls[0]["text_mode"] == "chunked"
    assert len(calls) == 1


def test_whitespace_only_stays_the_empty_source_error(monkeypatch: pytest.MonkeyPatch) -> None:
    """Spaces strip to an empty source, so the length error must not replace that message."""
    calls = _capture_generation(monkeypatch)

    response = client.post("/api/adapt", data={"text": " " * (MAX_SOURCE_CHARS + 50)})

    assert response.status_code == 400
    assert response.json()["detail"] == EMPTY_SOURCE
    assert calls == []


def test_each_text_mode_still_reaches_generation(monkeypatch: pytest.MonkeyPatch) -> None:
    """A short source in simplified, chunked, and original still calls generate_adaptation."""
    calls = _capture_generation(monkeypatch)

    for mode in ("simplified", "chunked", "original"):
        response = client.post(
            "/api/adapt",
            data={"text": "Vatten avdunstar.", "text_mode": mode},
        )
        assert response.status_code == 200
        assert calls[-1]["text_mode"] == mode

    assert len(calls) == 3


def test_oversized_txt_upload_never_calls_gemini(monkeypatch: pytest.MonkeyPatch) -> None:
    """A .txt whose decoded text is over the cap is rejected after in-memory extraction."""
    calls = _capture_generation(monkeypatch)
    raw = ("ä" * (MAX_SOURCE_CHARS + 1)).encode("utf-8")

    response = client.post(
        "/api/adapt",
        data={"text": "kort"},
        files={"file": ("kapitel.txt", raw, "text/plain")},
    )

    assert response.status_code == 400
    assert response.json()["detail"] == TOO_LONG
    assert calls == []


def test_txt_at_the_cap_reaches_generation(monkeypatch: pytest.MonkeyPatch) -> None:
    """A .txt of exactly 12,000 characters is measured in characters, not UTF-8 bytes."""
    calls = _capture_generation(monkeypatch)
    source = "ä" * MAX_SOURCE_CHARS

    response = client.post(
        "/api/adapt",
        files={"file": ("kapitel.txt", source.encode("utf-8"), "text/plain")},
    )

    assert response.status_code == 200
    assert calls[0]["text"] == source


def test_oversized_docx_upload_never_calls_gemini(monkeypatch: pytest.MonkeyPatch) -> None:
    """A .docx is measured after paragraph extraction, still inside RAM."""
    calls = _capture_generation(monkeypatch)

    response = client.post(
        "/api/adapt",
        files={
            "file": (
                "kapitel.docx",
                _docx_bytes("b" * (MAX_SOURCE_CHARS + 1)),
                "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
            )
        },
    )

    assert response.status_code == 400
    assert response.json()["detail"] == TOO_LONG
    assert calls == []


def test_short_docx_reaches_generation(monkeypatch: pytest.MonkeyPatch) -> None:
    """A short .docx still proceeds, which proves the cap did not reject every upload."""
    calls = _capture_generation(monkeypatch)

    response = client.post(
        "/api/adapt",
        data={"text_mode": "original"},
        files={
            "file": (
                "kapitel.docx",
                _docx_bytes("Vatten avdunstar."),
                "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
            )
        },
    )

    assert response.status_code == 200
    assert calls[0]["text"] == "Vatten avdunstar."
    assert calls[0]["text_mode"] == "original"


def test_oversized_pdf_extract_never_calls_gemini(monkeypatch: pytest.MonkeyPatch) -> None:
    """The cap runs on the string file_parser returns, including a long PDF extract."""
    calls = _capture_generation(monkeypatch)

    def _long_extract(file: Any, content: bytes) -> str:
        """Stand in for file_parser and return a PDF extract over the cap.

        Args:
            file: Upload metadata. The filename must be the PDF under test.
            content: Raw bytes. Kept so the route still passed the upload through.

        Returns:
            A string one character past MAX_SOURCE_CHARS.
        """
        assert file.filename == "kapitel.pdf"
        assert content == b"%PDF-1.4"
        return "p" * (MAX_SOURCE_CHARS + 1)

    monkeypatch.setattr("main.extract_text_from_upload", _long_extract)

    response = client.post(
        "/api/adapt",
        data={"text": "a" * (MAX_SOURCE_CHARS + 1)},
        files={"file": ("kapitel.pdf", b"%PDF-1.4", "application/pdf")},
    )

    assert response.status_code == 400
    assert response.json()["detail"] == TOO_LONG
    assert calls == []


def test_short_pdf_extract_reaches_generation(monkeypatch: pytest.MonkeyPatch) -> None:
    """A PDF extract within the cap is what generate_adaptation receives, not the paste."""
    calls = _capture_generation(monkeypatch)
    monkeypatch.setattr(
        "main.extract_text_from_upload",
        lambda file, content: "  Ur pdf-filen.  ",
    )

    response = client.post(
        "/api/adapt",
        data={"text": "a" * (MAX_SOURCE_CHARS + 1), "text_mode": "simplified"},
        files={"file": ("kapitel.pdf", b"%PDF-1.4", "application/pdf")},
    )

    assert response.status_code == 200
    assert calls[0]["text"] == "Ur pdf-filen."
    assert calls[0]["text_mode"] == "simplified"
