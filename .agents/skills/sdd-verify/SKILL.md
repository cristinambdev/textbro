---
name: sdd-verify
description: Run automated SDD, constitution, and smoke-test verification checks before marking a task complete in tasks.md. Use when asked to "verify task", "run checks", "audit before commit", or validate acceptance criteria.
---

# SDD Task & Acceptance Verification

1. Read `AGENTS.md`, `constitution.md`, `specs/001-e-level-adapter/spec.md`, `plan.md`, and `tasks.md`.
2. Inspect `git status -s` and `git diff` to verify:
   - Only files belonging to the target task were modified.
   - Zero temporary or uploaded files exist on disk (`constitution.md` RAM-only rule).
   - No unapproved dependencies were added to `package.json` or `requirements.txt`.
   - Changed code files include top header docstrings with `Influences:` / `Affects:` notes (`AGENTS.md`).
3. Run static checks for the touched stack:
   - Backend: `python -m py_compile backend/*.py`
   - Frontend: `cd frontend && npx tsc --noEmit -p tsconfig.app.json && npx oxlint src && npm run build`
4. For API or end-to-end tasks (`T004`, `T012`, or backend changes), run an in-memory FastAPI `TestClient` check verifying `GET /api/health` and `POST /api/adapt` across `simplified`, `chunked`, and `original` modes plus `.txt`, `.pdf`, and `.docx` uploads (mocking the Gemini API call unless live testing is explicitly requested).
5. Report pass/fail per gate in a compact checklist, and list any remaining manual browser checks (such as `Ctrl + P` A4 print preview) required before checking off `[x]` in `tasks.md`.6
