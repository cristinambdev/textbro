"""HTTP checks for textbook photos sent to Gemini without text extraction.

A .png or .jpg within 5 MB must arrive as an image part. A larger file must
return 400 before generate_adaptation. Original mode must keep the model's
transcription and the selected scaffolds. Files are bytes in memory.
Affects: backend/file_parser.py, backend/adapter_service.py, and backend/main.py.
"""

from types import SimpleNamespace
from typing import Any

import pytest
from adapter_service import IMAGE_ORIGINAL_INSTRUCTION, IMAGE_UNREADABLE_DETAIL
from fastapi.testclient import TestClient
from file_parser import IMAGE_EMPTY_DETAIL, IMAGE_TOO_LARGE_DETAIL, MAX_IMAGE_BYTES
from google.genai import types
from main import MAX_SOURCE_CHARS, app
from schemas import AdaptationResponse, ComprehensionQuestion, GlossaryItem, TextChunk

client = TestClient(app)

# --- Fixtures ---


def _worksheet(**overrides: Any) -> AdaptationResponse:
    """Build a schema-valid worksheet, with fields replaced per test.

    Args:
        overrides: AdaptationResponse fields for this case.

    Returns:
        The worksheet the fake Gemini client will parse.
    """
    payload: dict[str, Any] = {
        "adapted_title": "Fotosyntes",
        "adapted_text": "Växter gör socker.",
        "chunks": [],
        "glossary": [GlossaryItem(term="klorofyll", explanation="Grönt ämne.")],
        "questions": [
            ComprehensionQuestion(
                question="Vad gör växter?",
                question_type="Hitta i texten",
                sentence_starter="Växter ",
            )
        ],
    }
    payload.update(overrides)
    return AdaptationResponse(**payload)


def _capture_generation(monkeypatch: pytest.MonkeyPatch) -> list[dict[str, Any]]:
    """Replace generate_adaptation so a rejected image cannot reach Gemini.

    Args:
        monkeypatch: Pytest helper that restores the real function afterwards.

    Returns:
        A list the fake appends to. One dict per call, with the keyword arguments.
    """
    calls: list[dict[str, Any]] = []

    def _generate(**kwargs: Any) -> AdaptationResponse:
        calls.append(kwargs)
        return _worksheet()

    monkeypatch.setattr("main.generate_adaptation", _generate)
    return calls


def _forbid_text_extraction(monkeypatch: pytest.MonkeyPatch) -> None:
    """Fail the test if an image is sent through the document extractor.

    Args:
        monkeypatch: Pytest helper that restores extract_text_from_upload.
    """

    def _extract(file: Any, content: bytes) -> str:
        """Stand-in that records a routing bug instead of parsing bytes.

        Args:
            file: Upload metadata. The filename names the file that was misrouted.
            content: Raw bytes. Unused because this path must not run.

        Returns:
            This function never returns.
        """
        raise AssertionError(f"text extraction ran for {file.filename} ({len(content)} bytes)")

    monkeypatch.setattr("main.extract_text_from_upload", _extract)


class _GeminiResponse:
    """Minimal generate_content response. Only parsed and usage are read."""

    def __init__(self, worksheet: AdaptationResponse) -> None:
        """Store the worksheet generate_adaptation will treat as model output.

        Args:
            worksheet: Schema-valid body returned as response.parsed.
        """
        self.parsed = worksheet
        self.text = None
        self.usage_metadata = None


def _install_gemini(
    monkeypatch: pytest.MonkeyPatch,
    worksheet: AdaptationResponse,
) -> list[dict[str, Any]]:
    """Replace the GenAI client and record each generate_content call.

    The route still runs generate_adaptation, so the contents list is the one
    Gemini would receive. No network call is made.

    Args:
        monkeypatch: Pytest helper that restores genai.Client afterwards.
        worksheet: Body the fake model returns.

    Returns:
        A list of recorded generate_content keyword arguments.
    """
    calls: list[dict[str, Any]] = []

    class _Models:
        """Fake models resource with the one method the service calls."""

        def generate_content(self, *, model: str, contents: object, config: object) -> _GeminiResponse:
            """Record the multimodal request and return the prepared worksheet.

            Args:
                model: Candidate model id.
                contents: Prompt string, or prompt plus image part.
                config: Structured-output config. Stored so a test can inspect it.

            Returns:
                A response whose parsed worksheet is the one this fixture built.
            """
            calls.append({"model": model, "contents": contents, "config": config})
            return _GeminiResponse(worksheet)

    def _client(*, api_key: str) -> SimpleNamespace:
        """Build a client that never leaves the test process.

        Args:
            api_key: Value generate_adaptation read from the environment.

        Returns:
            An object with a models resource.
        """
        assert api_key == "test-key"
        return SimpleNamespace(models=_Models())

    monkeypatch.setenv("GEMINI_API_KEY", "test-key")
    monkeypatch.setattr("adapter_service.genai.Client", _client)
    return calls


def _assert_image_part(contents: object, raw: bytes, mime: str) -> None:
    """Require the prompt and a matching image part, in that order.

    Args:
        contents: Value passed to generate_content.
        raw: Image bytes uploaded in the request.
        mime: MIME type the extension should have selected.
    """
    assert isinstance(contents, list)
    assert len(contents) == 2
    prompt, part = contents
    assert isinstance(prompt, str)
    assert "KÄLLA:" in prompt
    assert "ORIGINALTEXT:" not in prompt
    assert isinstance(part, types.Part)
    blob = part.inline_data
    assert blob is not None
    assert blob.mime_type == mime
    assert blob.data == raw


# --- Tests ---


@pytest.mark.parametrize(
    ("filename", "mime"),
    [
        ("sida.png", "image/png"),
        ("sida.jpg", "image/jpeg"),
        ("foto.jpeg", "image/jpeg"),
        ("sida.webp", "image/webp"),
    ],
)
def test_image_upload_reaches_gemini_as_an_image_part(
    monkeypatch: pytest.MonkeyPatch,
    filename: str,
    mime: str,
) -> None:
    """A page photo is a Part.from_bytes entry, not extracted text."""
    _forbid_text_extraction(monkeypatch)
    raw = b"\x89PNG-or-jpeg-bytes"
    calls = _install_gemini(monkeypatch, _worksheet())

    response = client.post(
        "/api/adapt",
        data={"text": "PASTED_NOT_THE_PAGE " + ("a" * 40)},
        files={"file": (filename, raw, mime)},
    )

    assert response.status_code == 200
    assert response.json()["adapted_text"] == "Växter gör socker."
    assert len(calls) == 1
    _assert_image_part(calls[0]["contents"], raw, mime)
    prompt = calls[0]["contents"][0]
    assert isinstance(prompt, str)
    assert "PASTED_NOT_THE_PAGE" not in prompt


def test_original_mode_transcribes_the_image_and_keeps_scaffolds(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Originaltext on a photo keeps the transcription plus glossary and questions."""
    _forbid_text_extraction(monkeypatch)
    transcription = "Vatten avdunstar från havet."
    worksheet = _worksheet(
        adapted_title="Kretsloppet",
        adapted_text=transcription,
        chunks=[TextChunk(heading="Ska bort", text="Inte en avskrift.", questions=[])],
        glossary=[GlossaryItem(term="avdunstar", explanation="Blir till ånga.")],
        questions=[
            ComprehensionQuestion(
                question="Varifrån avdunstar vattnet?",
                question_type="Hitta i texten",
                sentence_starter="Vattnet avdunstar från ",
            )
        ],
    )
    calls = _install_gemini(monkeypatch, worksheet)
    raw = b"\xff\xd8\xff jpg-page"

    response = client.post(
        "/api/adapt",
        data={"text": "Den här inklistrade meningen ska inte bli elevtexten.", "text_mode": "original"},
        files={"file": ("sida.jpg", raw, "image/jpeg")},
    )

    assert response.status_code == 200
    body = response.json()
    assert body["adapted_text"] == transcription
    assert body["chunks"] == []
    assert body["glossary"] == [{"term": "avdunstar", "explanation": "Blir till ånga."}]
    assert body["questions"][0]["sentence_starter"] == "Vattnet avdunstar från "
    prompt = calls[0]["contents"][0]
    assert isinstance(prompt, str)
    assert IMAGE_ORIGINAL_INSTRUCTION in prompt
    assert "Den här inklistrade meningen" not in prompt
    _assert_image_part(calls[0]["contents"], raw, "image/jpeg")


def test_chunked_image_accepts_text_on_the_chunks(monkeypatch: pytest.MonkeyPatch) -> None:
    """Chunked mode leaves adapted_text null. The passage lives on the chunks."""
    calls = _install_gemini(
        monkeypatch,
        _worksheet(
            adapted_text=None,
            chunks=[
                TextChunk(
                    heading="Avdunstning",
                    text="Vatten blir ånga.",
                    questions=[
                        ComprehensionQuestion(
                            question="Vad blir vattnet?",
                            question_type="Hitta i texten",
                            sentence_starter="Vattnet blir ",
                        )
                    ],
                )
            ],
            questions=[],
        ),
    )

    response = client.post(
        "/api/adapt",
        data={"text_mode": "chunked"},
        files={"file": ("sida.png", b"png-chunked", "image/png")},
    )

    assert response.status_code == 200
    assert response.json()["adapted_text"] is None
    assert response.json()["chunks"][0]["text"] == "Vatten blir ånga."
    assert len(calls) == 1


def test_unreadable_image_returns_400(monkeypatch: pytest.MonkeyPatch) -> None:
    """Blank adapted_text after a photo call is a 400, not an empty worksheet."""
    _install_gemini(monkeypatch, _worksheet(adapted_text="   ", glossary=[], questions=[]))

    response = client.post(
        "/api/adapt",
        data={"text_mode": "original"},
        files={"file": ("suddig.png", b"png-blur", "image/png")},
    )

    assert response.status_code == 400
    assert response.json()["detail"] == IMAGE_UNREADABLE_DETAIL


def test_image_over_5mb_never_calls_gemini(monkeypatch: pytest.MonkeyPatch) -> None:
    """One byte past 5 MB is rejected before extraction and before Gemini."""
    _forbid_text_extraction(monkeypatch)
    calls = _capture_generation(monkeypatch)

    response = client.post(
        "/api/adapt",
        data={"text": "Kort text som inte ska rädda en för stor bild."},
        files={"file": ("stor.png", b"x" * (MAX_IMAGE_BYTES + 1), "image/png")},
    )

    assert response.status_code == 400
    assert response.json()["detail"] == IMAGE_TOO_LARGE_DETAIL
    assert calls == []


def test_image_of_exactly_5mb_reaches_generation(monkeypatch: pytest.MonkeyPatch) -> None:
    """5 MB is the largest photo that still becomes an image part."""
    _forbid_text_extraction(monkeypatch)
    calls = _capture_generation(monkeypatch)
    raw = b"y" * MAX_IMAGE_BYTES

    response = client.post(
        "/api/adapt",
        files={"file": ("grans.png", raw, "image/png")},
    )

    assert response.status_code == 200
    assert calls[0]["image_bytes"] == raw
    assert calls[0]["image_mime_type"] == "image/png"
    assert calls[0]["text"] == ""
    assert len(calls) == 1


def test_empty_image_never_calls_gemini(monkeypatch: pytest.MonkeyPatch) -> None:
    """Zero bytes are not a page, so Gemini is not asked to read them."""
    calls = _capture_generation(monkeypatch)

    response = client.post(
        "/api/adapt",
        files={"file": ("tom.jpg", b"", "image/jpeg")},
    )

    assert response.status_code == 400
    assert response.json()["detail"] == IMAGE_EMPTY_DETAIL
    assert calls == []


def test_oversized_paste_does_not_block_a_small_image(monkeypatch: pytest.MonkeyPatch) -> None:
    """The character cap measures extracted text. A photo has none."""
    calls = _capture_generation(monkeypatch)

    response = client.post(
        "/api/adapt",
        data={"text": "ä" * (MAX_SOURCE_CHARS + 1), "text_mode": "simplified"},
        files={"file": ("sida.png", b"small-png", "image/png")},
    )

    assert response.status_code == 200
    assert calls[0]["text"] == ""
    assert calls[0]["image_mime_type"] == "image/png"
    assert calls[0]["text_mode"] == "simplified"


def test_gif_is_still_rejected(monkeypatch: pytest.MonkeyPatch) -> None:
    """An extension outside the image set still uses the document error."""
    calls = _capture_generation(monkeypatch)

    response = client.post(
        "/api/adapt",
        files={"file": ("anim.gif", b"GIF89a", "image/gif")},
    )

    assert response.status_code == 400
    assert "Filformatet stöds inte" in response.json()["detail"]
    assert calls == []
