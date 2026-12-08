"""Pydantic data contracts for Textbro's Gemini JSON output.

These models are the structured-output schema sent to Gemini and the JSON body
returned by POST /api/adapt. Field names and nullability must stay identical
to frontend/src/types/textbro.ts.
Affects: frontend/src/types/textbro.ts, backend/adapter_service.py, and backend/main.py.
"""

from pydantic import BaseModel, Field


class GlossaryItem(BaseModel):
    term: str = Field(description="Nyckelord eller uttryck från originaltexten")
    explanation: str = Field(description="Förklaring eller översättning på valt stödspråk")

class ComprehensionQuestion(BaseModel):
    # The description is part of the JSON schema Gemini follows. Naming ¿ here
    # keeps Spanish questions from being returned as the HTML entity &iquest;.
    # Affects: backend/adapter_service.py (structured output) and the question
    # text shown in frontend/src/components/WorksheetPreview.tsx.
    question: str = Field(
        description=(
            "Läsförståelsefråga på E-nivå. Skriv riktiga tecken, aldrig HTML-entiteter. "
            "En spansk fråga börjar med ¿ och slutar med ?."
        )
    )
    question_type: str = Field(description="T.ex. 'Hitta i texten' eller 'Resonera enkelt'")
    sentence_starter: str | None = Field(
        default=None,
        description="Meningsstartare om läraren valt det, annars null",
    )

class TextChunk(BaseModel):
    heading: str = Field(description="Kort underrubrik för textdelen")
    text: str = Field(description="Kort textstycke på målspråket")
    questions: list[ComprehensionQuestion] = Field(
        default_factory=list,
        description="1–2 kontrollfrågor direkt kopplade till denna textdel",
    )

class AdaptationResponse(BaseModel):
    adapted_title: str
    adapted_text: str | None = Field(
        default=None,
        description="Förenklad text eller originaltext (null om läget är 'chunked')",
    )
    chunks: list[TextChunk] = Field(
        default_factory=list,
        description="Uppdelad text med kontrollfrågor (endast när läget är 'chunked')",
    )
    glossary: list[GlossaryItem] = Field(
        default_factory=list,
        description="Ordlista med 5–8 begrepp (tom lista om ordlista inte valts)",
    )
    questions: list[ComprehensionQuestion] = Field(
        default_factory=list,
        description="Övergripande läsförståelsefrågor (tom lista om frågor inte valts eller om läget är 'chunked')",
    )
