# AGENTS.md — Textbro

## Architecture & File Structure
Keep files small and focused on a single responsibility:
- `backend/schemas.py`: Pydantic data contracts for requests and Gemini JSON outputs.
- `backend/file_parser.py`: In-memory text extraction for `.txt`, `.pdf`, and `.docx` files.
- `backend/adapter_service.py`: Pedagogical prompt assembly and Google GenAI API calls.
- `backend/main.py`: FastAPI app setup, CORS middleware, and thin HTTP endpoints.
- `frontend/src/types/textbro.ts`: TypeScript interfaces matching `backend/schemas.py`.
- `frontend/src/components/`: Modular UI components (input form, worksheet preview, export controls).

## Code Quality & Documentation Standards
- **File Headers:** Every file must begin with a concise docstring or block comment explaining its responsibility.
- **Function Docstrings:** Every Python function and TypeScript helper must include a clear docstring describing its purpose, parameters, and return value.
- **Meaningful Comments & Impact Notes:** Comment *why* a pedagogical or architectural choice was made (e.g., schema constraints, E-level scaffolding rules), and explicitly note cross-file dependencies when changing a contract or option affects other layers (e.g., `# Influences: frontend/src/types/textbro.ts and adapter_service.py`).
- **Section Dividers:** Use clean section headers (e.g., `# --- Prompt Builders ---`) to group related functions and constants.
- **Type Safety:** Use explicit type hints in Python (`str | None`, `list[...]`) and strict interfaces in TypeScript.

## Working Rules
- Read `constitution.md` and `specs/001-e-level-adapter/` before writing or editing code.
- Keep `backend/schemas.py` and `frontend/src/types/textbro.ts` synchronized.
- Keep all user-facing UI labels in clear, natural Swedish.
