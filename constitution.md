# Textbro Constitution

1. **Pedagogical Integrity:** Preserve core subject facts and key terms, while simplifying sentence structure and layout to help students reach Swedish grade E (Lgr22/Gy25).
2. **Strict Schema Boundaries:** All AI outputs must return validated JSON matching our Pydantic (`schemas.py`) and TypeScript (`textbro.ts`) models—never raw markdown blobs.
3. **Zero-Friction Demo:** Include a one-click Swedish sample text so anyone reviewing the app can test it immediately without preparing a file.
4. **Privacy by Design:** Process uploaded files and text strictly in memory; never save student or teacher documents to disk or a database.
