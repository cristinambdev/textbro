---
name: sdd-task
description: Implement one numbered task from tasks.md following Textbro's Spec-Driven Development rules.
---

# SDD Single-Task Execution

1. Read `AGENTS.md`, `constitution.md`, `specs/001-e-level-adapter/spec.md`, `specs/001-e-level-adapter/plan.md`, and `specs/001-e-level-adapter/tasks.md`.
2. Confirm all prerequisite tasks and referenced files exist on disk before writing code. If a dependency or contract is missing, stop and report the blocker.
3. Implement ONLY the requested task ID and stop. Do not modify unrelated files.
4. Enforce `constitution.md` (RAM-only processing, zero unapproved dependencies) and `AGENTS.md` (header docstrings with `Influences:` notes and section comments).
5. End with the exact verification steps needed to test the task against `spec.md` before checking it off in `tasks.md`.
