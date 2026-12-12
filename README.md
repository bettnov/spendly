# Spendly

A personal web app for tracking spending. I log payments and income as they happen, the app sorts them into categories and shows me how much I spent and on what. Once a month I upload my bank statement and the app checks it against my entries.

School project. The app runs in the browser and can be added to the phone's home screen as a PWA.

| Document | What it contains |
|---|---|
| [project.md](project.md) | Background: the problem, users, MVP, what is left out, technologies, initiative, epics and user stories |
| [SPEC.md](SPEC.md) | Requirements: features with acceptance criteria (feature numbers like *5.2* come from here) |
| [DESIGN.md](DESIGN.md) | Technical design: architecture, data, rules, API, screens, tests, implementation steps, risks |
| [CLAUDE.md](CLAUDE.md) | Rules for the AI agents that build the project |

## Features

- **Login** – a single password, the login lasts 90 days.
- **Payments and income** – add, edit and delete, browse month by month, change the date of a payment.
- **Categories** – my own categories with emoji; the app suggests a category from the merchant and learns from my corrections.
- **Monthly overview** – spending, income and balance, totals per category and a category × month table.
- **Statement check** – upload a Revolut PDF statement (this version does not support statements from other banks) or a simple CSV; the app matches it with my entries even when the date is a few days off, shows what is missing and changes nothing until I confirm.
- **Backup** – download all data as a file and restore it.
- **Phone** – install on the home screen, light and dark mode.

## Tech stack

| Part | Technology |
|---|---|
| Server | Node.js, Express, MVC |
| Database | SQLite |
| Frontend | HTML, CSS and plain JavaScript, PWA |
| PDF statements | pdf.js |
| Tests | `node:test` |
| Deployment | Docker, reverse proxy with HTTPS |

## Status

The documents are finished, the code is not written yet. The app will be built in 15 steps (DESIGN.md, section 13) with the command `/implement DESIGN.md <step>` in Claude Code: one agent writes the code of the step, another one checks it against the design. Both agents and the command are in `.claude/`. Instructions for running the app will be added in the last step.

## Privacy

The repository contains no real bank data; the demo data is made up. My own data gets into the app through Settings → Restore from backup.
