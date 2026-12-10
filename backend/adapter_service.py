"""Pedagogical prompt assembly and Gemini structured-output calls for Trisco.

Text sources are one prompt string. A textbook photo is the same prompt plus
an image part, because file_parser does not OCR images.
Affects: backend/main.py (caller), backend/file_parser.py (image bytes and
MIME type), and backend/schemas.py (response contract).
"""

import html
import logging
import os
import time
from typing import Literal
from fastapi import HTTPException
from google import genai
from google.genai import errors, types
from schemas import AdaptationResponse, ComprehensionQuestion, GlossaryItem, TextChunk

logger = logging.getLogger(__name__)

# Teacher-facing failures. The Gemini status and any missing configuration stay
# in the server log; these sentences are what HTTP responses may show.
# Affects: backend/main.py (forwards them as HTTP detail; overload uses HTTP 503).
TEACHER_WORKSHEET_FAILED = (
    "Det gick inte att skapa elevbladet just nu. Försök igen om en stund."
)
TEACHER_SERVICE_OVERLOADED = (
    "Tjänsten är tillfälligt överbelastad. Vänta en stund och försök igen."
)
# A photo can be sharp enough to upload and still contain no readable words.
# main.py re-raises this HTTPException so the generic 502 handler does not hide it.
# Affects: backend/main.py and frontend (the detail string is shown as-is).
IMAGE_UNREADABLE_DETAIL = (
    "Det gick inte att läsa någon text från bilden. Prova en skarpare bild eller klistra in texten i stället."
)

# --- Types & Constants ---
TextMode = Literal["simplified", "chunked", "original"]
# gemini-3.5-flash-lite is the current default, but a 503 means that one model is out of capacity. 
# The next names are separate Flash models, so a busy lite model can still be skipped.
MODEL_CANDIDATES = ("gemini-3.5-flash-lite", "gemini-3.6-flash", "gemini-3.1-flash-lite")

# Dictionary lookup makes adding future text modes (e.g., specs/002) a single entry.
TEXT_MODE_INSTRUCTIONS: dict[TextMode, str] = {
    # adapted_text is plain text with blank lines (\n\n) between blocks and
    # section headings that start with "# ". WorksheetPreview.tsx
    # renderTextBlocks turns each "# " line into a subheading and treats the
    # \n\n gaps as the breaks between those headings and the body paragraphs.
    "simplified": (
        "Skriv om texten på målspråket till E-nivå. Skriv korta, tydliga meningar "
        "i aktiv form och med vardagsnära men ämneskorrekt språk. "
        "Bind meningarna med naturliga sambandsord på målspråket (motsvarande "
        "t.ex. sedan, därför och när), så att texten flyter. "
        "Samla meningarna i sammanhängande stycken med 2–4 meningar i varje stycke. "
        "Skilj styckena åt med en tom rad (\\n\\n). "
        "Undvik enmeningsstycken (om inte hela källtexten bara är 1–2 meningar). "
        "Lägg in 2–3 korta underrubriker. Varje underrubrik ska börja med '# ' "
        "(fyrkant och mellanslag), stå på en egen rad och ha en tom rad före och efter. "
        "Fyll i 'adapted_text' med hela den anpassade texten och lämna 'chunks' "
        "som en tom lista []. "
        "Avsluta varje mening med punkt, frågetecken eller utropstecken."
    ),
    "chunked": (
        "Dela upp texten i 3–5 korta, logiska avsnitt ('chunks') på målspråket. "
        "Under varje avsnitt ska du lägga 1–2 korta kontrollfrågor på stödspråket. "
        "I varje avsnitts text: avsluta varje mening med . ? eller ! och låt varje "
        "mening vara ett eget stycke med en tom rad emellan. "
        "Lämna 'adapted_text' som null och den yttre 'questions'-listan tom."
    ),
    "original": (
        "Ändra INTE originaltexten. Lämna 'adapted_text' som null och 'chunks' tom; "
        "generera endast de valda stödmodulerna (ordlista och/eller frågor)."
    ),
}

# Non-image original mode copies the source string in Python after the call.
# A photo has no extracted string, so the model must transcribe it and still
# build the scaffolds the teacher toggled on.
# Affects: backend/main.py (only set when image bytes are passed).
IMAGE_ORIGINAL_INSTRUCTION = (
    "Skriv av den text som syns i bilden ordagrant i 'adapted_text'. "
    "Ändra inte ord, stavning eller styckeindelning, och hitta inte på text som inte går att läsa. "
    "Lämna 'chunks' som en tom lista []. "
    "Generera de stödmoduler läraren valt (ordlista, frågor och/eller meningsstartare) "
    "utifrån den avskrivna texten. Följ STÖDMODULER nedan när en modul ska lämnas tom."
)


# --- Prompt Builders ---
def _mode_instruction(text_mode: TextMode, from_image: bool) -> str:
    """Return the text-mode rules for this source.
    A pasted or extracted original is copied in Python, so the model is told
    to leave adapted_text null. A photo cannot be copied that way.
    Args:
        text_mode: Teacher-selected adaptation mode.
        from_image: True when the source is image bytes rather than a string.
    Returns:
        The instruction paragraph inserted under TEXTLÄGE.
    """
    if text_mode == "original" and from_image:
        return IMAGE_ORIGINAL_INSTRUCTION
    return TEXT_MODE_INSTRUCTIONS[text_mode]


def _source_block(text: str, from_image: bool) -> str:
    """Describe where the source text is.
    The unused paste is left out on purpose. An image replaces it, and a long
    leftover paste would spend the token budget the 12,000-character cap exists
    to protect.
    Affects: backend/main.py (skips that cap for images).
    Args:
        text: Extracted or pasted source. Ignored when from_image is True.
        from_image: True when a following image part holds the page.
    Returns:
        The closing source section of the prompt.
    """
    if from_image:
        return (
            "KÄLLA: Bilden som följer med anropet är texten. Läs det som syns i bilden. "
            "Om ingen text går att läsa, lämna textfälten tomma i stället för att hitta på innehåll."
        )
    return f"ORIGINALTEXT:\n{text}"


def _build_prompt(
    text: str,
    grade: str,
    subject: str,
    text_language: str,
    support_language: str,
    text_mode: TextMode,
    include_glossary: bool,
    include_questions: bool,
    include_sentence_starters: bool,
    from_image: bool = False,
) -> str:
    """Assemble a clear pedagogical instruction prompt for Gemini.
    Args:
        text: Source passage. Empty when the source is a photo.
        grade: Target grade label.
        subject: School subject label.
        text_language: Language of the source and adapted text.
        support_language: Language for glossary notes and questions.
        text_mode: Adaptation mode.
        include_glossary: Whether the worksheet needs a glossary.
        include_questions: Whether the worksheet needs comprehension questions.
        include_sentence_starters: Whether each question needs a starter.
        from_image: True when the passage is an image part, not this string.
    Returns:
        The full prompt placed in Gemini contents beside an optional image part.
    """
    scaffold_rules: list[str] = []

    if include_glossary:
        scaffold_rules.append(
            f"- Ordlista: Välj ut 5–8 viktiga nyckelord/uttryck från texten (på {text_language}) "
            f"och förklara eller översätt dem tydligt på {support_language}."
        )
    else:
        scaffold_rules.append("- Ordlista: Lämna 'glossary' som en tom lista [].")

    # In 'chunked' mode, questions live inside each chunk rather than at the bottom.
    if include_questions and text_mode != "chunked":
        scaffold_rules.append(
            f"- Läsförståelsefrågor: Skapa 4–5 frågor på E-nivå på {support_language} "
            "(3–4 'Hitta i texten' och 1–2 'Resonera enkelt')."
        )
    elif text_mode != "chunked":
        scaffold_rules.append("- Läsförståelsefrågor: Lämna 'questions' som en tom lista [].")

    if include_sentence_starters:
        scaffold_rules.append(
            f"- Meningsstartare: Ge varje fråga en hjälpsam 'sentence_starter' på {support_language}."
        )
    else:
        scaffold_rules.append(
            "- Meningsstartare: Sätt 'sentence_starter' till null på samtliga frågor."
        )

    scaffolds_block = "\n".join(scaffold_rules)

    return (
        "Du är en erfaren svensk specialpedagog och ämneslärare som anpassar texter "
        "för att hjälpa elever nå betyg E enligt Lgr22/Gy25.\n\n"
        f"Årskurs / nivå: {grade}\n"
        f"Ämne: {subject}\n"
        f"Textens språk (målspråk): {text_language}\n"
        f"Stödspråk för förklaringar och frågor: {support_language}\n\n"
        f"TEXTLÄGE ({text_mode}):\n{_mode_instruction(text_mode, from_image)}\n\n"
        f"STÖDMODULER:\n{scaffolds_block}\n\n"
        "Bevara alltid textens centrala fakta och ämnesbegrepp.\n"
        f"{_spanish_punctuation_rule(text_language, support_language)}\n"
        f"{_source_block(text, from_image)}"
    )


def _spanish_punctuation_rule(text_language: str, support_language: str) -> str:
    """Tell Gemini to write ¿ and ¡ when the text or the support language is Spanish.

    @param text_language Language of the source and adapted text.
    @param support_language Language of glossary notes and questions.
    @returns An extra prompt paragraph, or an empty string for other languages.
    """
    if text_language != "Spanska" and support_language != "Spanska":
        return ""
    return (
        "\nSPANSK SKRIVNING: Använd tecknen ¿ och ¡. Varje spansk fråga ska börja "
        "med ¿ och sluta med ?. Skriv aldrig HTML-koder som &iquest; eller &iexcl;.\n"
    )


def _plain_text(value: str | None) -> str | None:
    """Decode HTML entities so a leading ¿ is the character, not the text &iquest;.
    Gemini sometimes stores Spanish punctuation as an HTML entity inside JSON.
    The worksheet then prints those letters literally.
    @param value One worksheet string, or None.
    @returns The same text with entities decoded, or None.
    """
    if value is None:
        return None
    current = value
    # A second pass turns a double-encoded &amp;iquest; into ¿.
    for _ in range(2):
        decoded = html.unescape(current)
        if decoded == current:
            break
        current = decoded
    return current


def _plain_question(question: ComprehensionQuestion) -> None:
    """Decode punctuation in one question and its sentence starter.
    @param question Question object mutated in place.
    """
    question.question = _plain_text(question.question) or ""
    question.question_type = _plain_text(question.question_type) or ""
    question.sentence_starter = _plain_text(question.sentence_starter)


def _plain_worksheet(result: AdaptationResponse) -> AdaptationResponse:
    """Decode HTML entities on every string the student sheet can show.
    @param result Validated worksheet from Gemini.
    @returns The same worksheet, with entities such as &iquest; replaced by ¿.
    """
    result.adapted_title = _plain_text(result.adapted_title) or ""
    result.adapted_text = _plain_text(result.adapted_text)
    for item in result.glossary:
        _plain_glossary_item(item)
    for question in result.questions:
        _plain_question(question)
    for chunk in result.chunks:
        _plain_chunk(chunk)
    return result


def _plain_glossary_item(item: GlossaryItem) -> None:
    """Decode punctuation in one glossary entry.
    @param item Glossary entry mutated in place.
    """
    item.term = _plain_text(item.term) or ""
    item.explanation = _plain_text(item.explanation) or ""


def _plain_chunk(chunk: TextChunk) -> None:
    """Decode punctuation in one chunk and its check-in questions.
    @param chunk Chunk mutated in place.
    """
    chunk.heading = _plain_text(chunk.heading) or ""
    chunk.text = _plain_text(chunk.text) or ""
    for question in chunk.questions:
        _plain_question(question)


def _log_token_usage(
    model: str,
    text_mode: TextMode,
    response: types.GenerateContentResponse,
) -> None:
    """Log input, output, and total token counts for one successful Gemini call.
    Only the counts are written. The prompt and the source text stay out of the
    log so student material is never written to disk.
    getattr plus an int check keeps pytest mocks that omit usage_metadata, or
    store a non-integer there, from raising TypeError.
    @param model Model id that produced this response.
    @param text_mode Teacher-selected adaptation mode for this call.
    @param response Successful generate_content response.
    """
    usage = getattr(response, "usage_metadata", None)
    input_tokens = getattr(usage, "prompt_token_count", None)
    output_tokens = getattr(usage, "candidates_token_count", None)
    total_tokens = getattr(usage, "total_token_count", None)
    logger.info(
        "Gemini tokens | model=%s mode=%s input=%s output=%s total=%s",
        model,
        text_mode,
        input_tokens if isinstance(input_tokens, int) else None,
        output_tokens if isinstance(output_tokens, int) else None,
        total_tokens if isinstance(total_tokens, int) else None,
    )


def _is_model_capacity_error(err: errors.APIError) -> bool:
    """Return whether this Gemini error is a temporary overload of one model.
    @param err Error raised by google-genai.
    @returns True for HTTP 429/503 and for UNAVAILABLE or RESOURCE_EXHAUSTED.
    """
    return err.code in {429, 503} or err.status in {"UNAVAILABLE", "RESOURCE_EXHAUSTED"}


def _image_had_no_legible_text(result: AdaptationResponse, text_mode: TextMode) -> bool:
    """Return whether a photo adaptation came back without a readable passage.
    Chunked mode stores the passage on each chunk. The other modes store it
    in adapted_text. Blank fields mean the photo had nothing to transcribe.
    @param result Worksheet after entity decoding.
    @param text_mode Teacher-selected mode for this call.
    @returns True when the passage fields are blank.
    """
    if text_mode == "chunked":
        return not any(chunk.text.strip() for chunk in result.chunks)
    return not (result.adapted_text or "").strip()


def _generate_content(
    client: genai.Client,
    prompt: str,
    text_mode: TextMode,
    image_bytes: bytes | None = None,
    image_mime_type: str | None = None,
):
    """Call Gemini, moving to the next Flash model when one is overloaded.
    A 404 means that model id is not on this key, so the next candidate is
    tried immediately. A 503 waits briefly, because demand spikes pass.
    Token counts are logged after a successful response and never include
    the prompt or the image bytes.
    A photo is a second contents entry. Text-only calls stay a single string
    so the existing text path does not change shape.
    Affects: backend/file_parser.py (does not OCR these bytes) and backend/main.py.
    @param client Configured GenAI client.
    @param prompt Pedagogical instruction. For a photo, the passage is not in this string.
    @param text_mode Teacher-selected mode, recorded beside the token counts.
    @param image_bytes Raw image bytes, or None for a text source.
    @param image_mime_type MIME type for those bytes, such as image/png.
    @returns The raw generate_content response from the first model that answers.
    @raises ValueError: When every candidate is overloaded.
    """
    # Both values are required. A MIME type without bytes would invent a part.
    if image_bytes is not None and image_mime_type:
        contents: str | list[str | types.Part] = [
            prompt,
            types.Part.from_bytes(data=image_bytes, mime_type=image_mime_type),
        ]
    else:
        contents = prompt

    last_error: errors.APIError | None = None
    for index, model in enumerate(MODEL_CANDIDATES):
        try:
            response = client.models.generate_content(
                model=model,
                contents=contents,
                config=types.GenerateContentConfig(
                    response_mime_type="application/json",
                    response_schema=AdaptationResponse,
                    temperature=0.3,
                ),
            )
            _log_token_usage(model, text_mode, response)
            return response
        except errors.APIError as err:
            last_error = err
            if err.code == 404:
                continue
            if _is_model_capacity_error(err) and index < len(MODEL_CANDIDATES) - 1:
                time.sleep(1.5)
                continue
            if _is_model_capacity_error(err):
                logger.exception(
                    "Gemini model %s is overloaded (code=%s status=%s)",
                    model,
                    err.code,
                    err.status,
                )
                raise ValueError(TEACHER_SERVICE_OVERLOADED) from err
            raise
    logger.error(
        "All Gemini model candidates failed: %s",
        last_error,
        exc_info=last_error,
    )
    raise ValueError(TEACHER_SERVICE_OVERLOADED) from last_error


# --- Public Service Functions ---
def generate_adaptation(
    text: str,
    grade: str,
    subject: str,
    text_language: str,
    support_language: str,
    text_mode: TextMode,
    include_glossary: bool,
    include_questions: bool,
    include_sentence_starters: bool,
    image_bytes: bytes | None = None,
    image_mime_type: str | None = None,
) -> AdaptationResponse:
    """Call Gemini with structured JSON enforcement and return a validated worksheet.
    Args:
        text: Source passage. Empty when image_bytes is the source.
        grade: Target grade label.
        subject: School subject label.
        text_language: Language of the source and adapted text.
        support_language: Language for glossary notes and questions.
        text_mode: Adaptation mode.
        include_glossary: Whether the worksheet needs a glossary.
        include_questions: Whether the worksheet needs comprehension questions.
        include_sentence_starters: Whether each question needs a starter.
        image_bytes: Photo or screenshot bytes, or None for pasted and extracted text.
        image_mime_type: MIME type paired with image_bytes.
    Returns:
        A validated worksheet. In non-image original mode, adapted_text is the
        source string. For a photo in original mode, adapted_text is the
        transcription Gemini returned.
    Raises:
        ValueError: Teacher-facing message when GEMINI_API_KEY is missing.
            The missing variable name is written to the server log only.
        HTTPException: 400 when a photo yields no readable passage.
    """
    api_key = os.environ.get("GEMINI_API_KEY")
    if not api_key:
        # Chained so main.py's logger.exception still prints the variable name.
        # The ValueError text itself stays teacher-facing.
        logger.error("GEMINI_API_KEY saknas i miljövariablerna.")
        raise ValueError(TEACHER_WORKSHEET_FAILED) from RuntimeError(
            "GEMINI_API_KEY saknas i miljövariablerna."
        )

    client = genai.Client(api_key=api_key)
    from_image = image_bytes is not None and bool(image_mime_type)
    prompt = _build_prompt(
        text=text,
        grade=grade,
        subject=subject,
        text_language=text_language,
        support_language=support_language,
        text_mode=text_mode,
        include_glossary=include_glossary,
        include_questions=include_questions,
        include_sentence_starters=include_sentence_starters,
        from_image=from_image,
    )

    # Low temperature (0.3) is set in _generate_content so school facts stay close
    # to the source. That helper also leaves a model that answers 503.
    response = _generate_content(
        client,
        prompt,
        text_mode,
        image_bytes=image_bytes,
        image_mime_type=image_mime_type,
    )

    result = (
        response.parsed
        if isinstance(response.parsed, AdaptationResponse)
        else AdaptationResponse.model_validate_json(response.text or "{}")
    )
    result = _plain_worksheet(result)

    # A text original is copied here so the model cannot paraphrase it.
    # A photo has no string to copy; the transcription in adapted_text stays,
    # and chunks are still cleared so original mode does not render sections.
    if text_mode == "original" and not from_image:
        result.adapted_text = text.strip()
        result.chunks = []
    elif text_mode == "original":
        result.chunks = []
        if result.adapted_text is not None:
            stripped = result.adapted_text.strip()
            result.adapted_text = stripped or None

    if from_image and _image_had_no_legible_text(result, text_mode):
        raise HTTPException(status_code=400, detail=IMAGE_UNREADABLE_DETAIL)

    return result
