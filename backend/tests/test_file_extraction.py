"""HTTP checks for .docx table text and uploads that extract to nothing.

Gemini is replaced with a recorder. A table-only .docx must reach that
recorder, a table longer than 12,000 characters must not, and a .pdf or
.docx that extracts to "" must return the unreadable-file error instead of
the empty-form error. Files are built in memory.
Affects: backend/file_parser.py (table cells) and backend/main.py.
"""

import io
from typing import Any

import docx
import pytest
from fastapi.testclient import TestClient
from main import MAX_SOURCE_CHARS, app
from pypdf import PdfWriter
from schemas import AdaptationResponse

client = TestClient(app)

TOO_LONG = (
    "Texten är för lång (max 12 000 tecken). Korta ner den eller ladda upp ett kortare avsnitt."
)
UNREADABLE_FILE = (
    "Det gick inte att hitta någon läsbar text i filen. "
    "Om det är en skannad PDF eller ett dokument med bilder, "
    "prova att klistra in texten direkt i rutan i stället."
)
DOCX_MEDIA_TYPE = "application/vnd.openxmlformats-officedocument.wordprocessingml.document"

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


def _table_docx_bytes(rows: list[list[str]], *, merge_first_row: bool = False) -> bytes:
    """Pack a table into a .docx byte string without touching the disk.

    Args:
        rows: Cell strings, one list per row. Every row has the same width.
        merge_first_row: Merge the first two cells of row 0 after their text
            is set. The reloaded row then yields that cell once per column.

    Returns:
        The .docx archive as bytes.
    """
    buffer = io.BytesIO()
    document = docx.Document()
    table = document.add_table(rows=len(rows), cols=len(rows[0]))
    for row_index, row in enumerate(rows):
        for column_index, value in enumerate(row):
            table.cell(row_index, column_index).text = value
    if merge_first_row:
        # Horizontal span: python-docx repeats this cell for each grid column.
        table.cell(0, 0).merge(table.cell(0, 1))
    document.save(buffer)
    return buffer.getvalue()


def _empty_docx_bytes() -> bytes:
    """Build a .docx whose only paragraph is empty.

    Returns:
        A .docx archive with no readable paragraph or table text.
    """
    buffer = io.BytesIO()
    docx.Document().save(buffer)
    return buffer.getvalue()


def _blank_pdf_bytes() -> bytes:
    """Build a one-page PDF that contains no text operators.

    Returns:
        PDF bytes whose extracted page text is an empty string.
    """
    buffer = io.BytesIO()
    writer = PdfWriter()
    writer.add_blank_page(width=200, height=200)
    writer.write(buffer)
    return buffer.getvalue()


# --- Tests ---


def test_docx_table_text_reaches_generation(monkeypatch: pytest.MonkeyPatch) -> None:
    """Text that lives only in a table is extracted and sent to generate_adaptation."""
    calls = _capture_generation(monkeypatch)

    response = client.post(
        "/api/adapt",
        files={
            "file": (
                "tabell.docx",
                _table_docx_bytes([["Avdunstning", "Vatten blir ånga."]]),
                DOCX_MEDIA_TYPE,
            )
        },
    )

    assert response.status_code == 200
    assert calls[0]["text"] == "Avdunstning\nVatten blir ånga."
    assert len(calls) == 1


def test_merged_table_cell_at_the_cap_is_counted_once(monkeypatch: pytest.MonkeyPatch) -> None:
    """A horizontally merged cell of exactly 12,000 characters is one copy, not two."""
    calls = _capture_generation(monkeypatch)
    source = "ä" * MAX_SOURCE_CHARS
    raw = _table_docx_bytes([[source, ""]], merge_first_row=True)
    # The fixture must actually span two columns, or this test would pass
    # even if merged cells were appended twice.
    document = docx.Document(io.BytesIO(raw))
    cells = document.tables[0].rows[0].cells
    assert len(cells) == 2
    assert cells[0]._tc is cells[1]._tc

    response = client.post(
        "/api/adapt",
        files={"file": ("sammanslagen.docx", raw, DOCX_MEDIA_TYPE)},
    )

    assert response.status_code == 200
    assert calls[0]["text"] == source
    assert len(calls[0]["text"]) == MAX_SOURCE_CHARS


def test_oversized_docx_table_never_calls_gemini(monkeypatch: pytest.MonkeyPatch) -> None:
    """More than 12,000 characters inside a table returns 400 before Gemini."""
    calls = _capture_generation(monkeypatch)

    response = client.post(
        "/api/adapt",
        files={
            "file": (
                "lang-tabell.docx",
                _table_docx_bytes([["b" * (MAX_SOURCE_CHARS + 1)]]),
                DOCX_MEDIA_TYPE,
            )
        },
    )

    assert response.status_code == 400
    assert response.json()["detail"] == TOO_LONG
    assert calls == []


def test_empty_docx_returns_unreadable_file_error(monkeypatch: pytest.MonkeyPatch) -> None:
    """A .docx that extracts to "" is the unreadable-file error, not the empty form."""
    calls = _capture_generation(monkeypatch)

    response = client.post(
        "/api/adapt",
        data={"text": "Den här inklistrade texten ska inte användas."},
        files={"file": ("tom.docx", _empty_docx_bytes(), DOCX_MEDIA_TYPE)},
    )

    assert response.status_code == 400
    assert response.json()["detail"] == UNREADABLE_FILE
    assert calls == []


def test_blank_pdf_returns_unreadable_file_error(monkeypatch: pytest.MonkeyPatch) -> None:
    """A PDF that extracts to "" is the same unreadable-file error."""
    calls = _capture_generation(monkeypatch)

    response = client.post(
        "/api/adapt",
        data={"text": "Den här inklistrade texten ska inte användas."},
        files={"file": ("skannad.pdf", _blank_pdf_bytes(), "application/pdf")},
    )

    assert response.status_code == 400
    assert response.json()["detail"] == UNREADABLE_FILE
    assert calls == []
