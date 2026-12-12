# Spendly – project rules

School project: a web app (PWA) for tracking personal spending. Requirements are in `SPEC.md`, the technical design in `DESIGN.md`, background, initiative and user stories in `project.md`.

- Documents, the app's interface and all names in the code are in English. Texts that SPEC.md quotes must appear in the app exactly as written.
- Stack: Node.js 22.13 or newer + Express 5 + SQLite (`node:sqlite`), plain JS frontend without libraries. MVC architecture (DESIGN.md sections 2.1 and 10).
- Money in whole cents, never floats.
- Never put real bank data in the repository; `.env`, `data/` and `*.db` are not committed.
- Checks before finishing: `npm run lint` and `npm test` (DESIGN.md section 12.2).
- Implementation: `/implement DESIGN.md <step>`, one step per run (DESIGN.md section 13).
