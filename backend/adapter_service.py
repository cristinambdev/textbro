"""Pedagogical prompt assembly and Gemini structured-output calls for Textbro.

Kept intentionally free of FastAPI web imports so core adaptation logic stays
plain, testable Python.
Affects: backend/main.py (caller) and backend/schemas.py (response contract).
"""

import os
from typing import Literal
from google import genai
from google.genai import types
from schemas import AdaptationResponse

# --- Types & Constants ---
TextMode = Literal["simplified", "chunked", "original"]
# gemini-2.5-flash returns 404 for new API keys. Google names gemini-3.5-flash-lite
# as the replacement that still accepts generateContent structured output.
DEFAULT_MODEL = "gemini-3.5-flash-lite"

# Dictionary lookup makes adding future text modes (e.g., specs/002) a single entry.
TEXT_MODE_INSTRUCTIONS: dict[TextMode, str] = {
    "simplified": (
        "Skriv om texten på målspråket till E-nivå: använd korta meningar, "
        "aktiv form, vardagsnära men ämneskorrekt språk och tydliga underrubriker. "
        "Fyll i 'adapted_text' och lämna 'chunks' som en tom lista."
    ),
    "chunked": (
        "Dela upp texten i 3–5 korta, logiska avsnitt ('chunks') på målspråket. "
        "Under varje avsnitt ska du lägga 1–2 korta kontrollfrågor på stödspråket. "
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
        "Bevara alltid textens centrala fakta och ämnesbegrepp.\n\n"
        f"ORIGINALTEXT:\n{text}"
    )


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
        ValueError: If GEMINI_API_KEY is missing from environment variables.
    """
    api_key = os.environ.get("GEMINI_API_KEY")
    if not api_key:
        raise ValueError("GEMINI_API_KEY saknas i miljövariablerna.")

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

    # Low temperature (0.3) keeps factual school content faithful to the source text.
    response = client.models.generate_content(
        model=DEFAULT_MODEL,
        contents=prompt,
        config=types.GenerateContentConfig(
            response_mime_type="application/json",
            response_schema=AdaptationResponse,
            temperature=0.3,
        ),
    )

    result = (
        response.parsed
        if isinstance(response.parsed, AdaptationResponse)
        else AdaptationResponse.model_validate_json(response.text or "{}")
    )

    # Guarantee 100% verbatim source text in 'original' mode without relying on LLM copying.
    if text_mode == "original":
        result.adapted_text = text.strip()
        result.chunks = []

    return result
