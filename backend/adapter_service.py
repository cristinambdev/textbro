"""Pedagogical prompt assembly and Gemini structured-output calls for Trisco.
Affects: backend/main.py (caller) and backend/schemas.py (response contract).
"""

import html
import logging
import os
import time
from typing import Literal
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


# --- Prompt Builders ---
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
) -> str:
    """Assemble a clear pedagogical instruction prompt for Gemini."""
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
        f"TEXTLÄGE ({text_mode}):\n{TEXT_MODE_INSTRUCTIONS[text_mode]}\n\n"
        f"STÖDMODULER:\n{scaffolds_block}\n\n"
        "Bevara alltid textens centrala fakta och ämnesbegrepp.\n"
        f"{_spanish_punctuation_rule(text_language, support_language)}\n"
        f"ORIGINALTEXT:\n{text}"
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


def _generate_content(client: genai.Client, prompt: str, text_mode: TextMode):
    """Call Gemini, moving to the next Flash model when one is overloaded.
    A 404 means that model id is not on this key, so the next candidate is
    tried immediately. A 503 waits briefly, because demand spikes pass.
    Token counts are logged after a successful response and never include
    the prompt.
    @param client Configured GenAI client.
    @param prompt Pedagogical instruction including the source text.
    @param text_mode Teacher-selected mode, recorded beside the token counts.
    @returns The raw generate_content response from the first model that answers.
    @raises ValueError: When every candidate is overloaded.
    """
    last_error: errors.APIError | None = None
    for index, model in enumerate(MODEL_CANDIDATES):
        try:
            response = client.models.generate_content(
                model=model,
                contents=prompt,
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
) -> AdaptationResponse:
    """Call Gemini with structured JSON enforcement and return a validated worksheet.

    Raises:
        ValueError: Teacher-facing message when GEMINI_API_KEY is missing.
            The missing variable name is written to the server log only.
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
    )

    # Low temperature (0.3) is set in _generate_content so school facts stay close
    # to the source. That helper also leaves a model that answers 503.
    response = _generate_content(client, prompt, text_mode)

    result = (
        response.parsed
        if isinstance(response.parsed, AdaptationResponse)
        else AdaptationResponse.model_validate_json(response.text or "{}")
    )
    result = _plain_worksheet(result)

    # Guarantee 100% verbatim source text in 'original' mode without relying on LLM copying.
    if text_mode == "original":
        result.adapted_text = text.strip()
        result.chunks = []

    return result
