# Spendly – Technical Design

This document describes how I will build the Spendly app: what parts it consists of, what data it stores, what rules it calculates by and in what order I will code it. What the app must do is in [SPEC.md](SPEC.md). Why I am building it is in [project.md](project.md). Numbers like *2.1* refer to features in SPEC.md.

## 1. Goal and scope

**Goal:** a web app on its own domain over HTTPS that I can install on my phone. I log payments and income in it, the app sorts them into categories, shows me how much I spent and on what, and once a month helps me check my entries against my bank statement.

**Contains:** password login, payments and income, categories with suggestions based on the merchant, a monthly overview, a statement check (CSV and PDF from Slovenská sporiteľňa and Revolut), backup, and installation on the phone.

**In scope:** every feature in SPEC.md, section Features (1.1 to 9.1).
**Out of scope:** everything in SPEC.md, section Out of scope.

**How to use this document:**
- If this design and SPEC.md disagree, SPEC.md wins.
- **MUST** marks a requirement.
- This document is the input for the `/implement DESIGN.md <step>` pipeline (`.claude/skills/implement`). The steps are in section 13, the check commands in section 12.2.
- The app's interface and all names in the code are in English. Texts in double quotes are exact texts from SPEC.md. Texts in „Slovak quotes“ are what the bank statements contain; the parsers look for them, so they stay in Slovak.

## 2. Architecture

```
 ┌───────────────┐  HTTPS  ┌──────────────┐  HTTP   ┌───────────────────────────┐        ┌──────────────┐
 │ phone / PC    │ ──────► │ Caddy        │ ──────► │ Node.js + Express         │ ─────► │ SQLite       │
 │ browser,      │         │ certificate, │ :3000   │ routes → auth → controller│        │ spendly.db   │
 │ PWA           │ ◄────── │ redirect     │ ◄────── │ → service → model         │ ◄───── │ (volume)     │
 └───────────────┘   JSON  └──────────────┘         └───────────────────────────┘        └──────────────┘
```

The server and the frontend live in one repository and run in one Docker container. The frontend is static files served by Express itself.

### 2.1 Layers (MVC)

| Layer | Where | What it does | What it doesn't do |
|---|---|---|---|
| Model | `src/models/` | SQL over one table, turns a row into JSON (`toJson()`) | knows nothing about HTTP |
| Service | `src/services/` | logic across several tables: category suggestion, overview, statement, matching, backup | knows nothing about HTTP |
| Controller | `src/controllers/` | validates input, calls a model or service, returns JSON | writes no SQL |
| View | `public/` + JSON responses | screens in the browser | calculates no totals |

The frontend is split in a similar way: `api.js` talks to the server, `views/*` draw the screens, `main.js` switches between them.

### 2.2 Key decisions

| Decision | Why |
|---|---|
| Amounts in **whole cents** (`amount_c`), never decimals. The API accepts `"12,50"`, `"12.5"` and `12.5` and returns `amount_c`. Only the frontend formats it as `€12.50`. | Totals must be exact to the cent (9.1). |
| A date is the text `YYYY-MM-DD` without time. "Today" and the current month are calculated by the browser. | No off-by-one-day shifts from time zones. |
| The overview is calculated by **one function** on the server. The Payments and Overview screens read the same response. | Numbers on two screens can never differ (4.1). |
| The statement check first only compares. It writes only after "Save changes", in one transaction. | Nothing changes by mistake (5.1, 5.3). |
| The category on a payment is a foreign key, not text. | Renaming a category rewrites nothing (3.1). |
| `createApp({ dbPath, password, secure, seedDemo })` in `src/app.js`; `server.js` only reads the environment. | Tests run the app on an in-memory database. |
| No real bank data in the repository. Demo data is made up. | It is personal data. |

## 3. Technologies

| I need | I will use | Why this one |
|---|---|---|
| server and API | Node.js 22 + Express 5 | one language on server and frontend, a small well-known framework |
| a database | SQLite | a single file, no extra service on the server |
| screens | HTML, CSS, plain JavaScript (ES modules) | the app is small, no framework or build needed |
| reading PDFs | `pdf.js` | extracts text from PDF statements |
| tests | `node:test` | part of Node, no extra tool |
| running on the server | Docker + docker-compose | same environment locally and on the server, data in a volume |
| HTTPS | Caddy | sets up the certificate and the HTTP redirect by itself |
| phone | PWA (manifest + service worker) | install on the home screen without an app store |

The frontend uses no framework, library or build step.

## 4. Data

### 4.1 Tables

**categories**

| Column | Type | Rule |
|---|---|---|
| `id` | integer PK | |
| `name` | text | required, unique, including emoji ("🛒 Groceries") |
| `position` | integer | order in lists, from 0 |

**payments**

| Column | Type | Rule |
|---|---|---|
| `id` | integer PK | |
| `date` | text | `YYYY-MM-DD`, indexed |
| `amount_c` | integer | in cents, always > 0 |
| `merchant` | text | merchant / payee, default `''` |
| `note` | text | note, default `''` |
| `category_id` | integer, null | → `categories.id`, **on delete restrict**, `NULL` = uncategorised, indexed |
| `source` | text | source: `bank`, `revolut` or `cash` |
| `reconciled` | 0/1 | 1 = reconciled with a statement |
| `own_transfer` | 0/1 | 1 = transfer to my own account |
| `created_at` | text | creation time, set by the database |

**incomes**: the same columns as `payments` except `category_id` and `created_at`.

**rules**

| Column | Type | Rule |
|---|---|---|
| `id` | integer PK | |
| `pattern` | text | normalised merchant (`norm`), unique |
| `category_id` | integer | → `categories.id`, **on delete cascade** |

**settings**

| Column | Type | Rule |
|---|---|---|
| `key` | text PK | `secret` or `owner_name` (account owner name) |
| `value` | text | value |

In the API, `reconciled` and `own_transfer` are returned as `true/false`. No column has the type `REAL`.

### 4.2 Relationships

```
categories 1 ─── * payments
categories 1 ─── * rules
incomes      (no relations)
settings     (key → value)
```

### 4.3 Database constraints

- Amounts are positive whole numbers (cents). No column stores a decimal number.
- A category that is used by a payment cannot be deleted. Deleting a category deletes its rules.
- Category names and rule patterns are unique.
- `source` is one of `bank`, `revolut`, `cash`.
- `reconciled` and `own_transfer` are 0 or 1.
- Dates are indexed, because every screen filters by month.
- The tables are created on every start if they do not exist yet, so starting the app again breaks nothing.

### 4.4 Derived values

These values are not stored; they are calculated from the tables.

| Value | Calculation |
|---|---|
| **Is spending** | `!(own_transfer && category_id == null)` |
| **Spending of month m** | Σ `amount_c` of payments with `substr(date,1,7) = m` that are spending |
| **Own transfers of month m** | Σ `amount_c` of payments in m that are not spending |
| **Income of month m** | Σ `amount_c` of income in m with `own_transfer = 0` |
| **Balance** | income − spending (in cents) |
| **Months with data** | `DISTINCT substr(date,1,7)` from payments and income, ascending |

### 4.5 Data on first start

- Empty `categories` table → 12 categories are inserted: 🛒 Groceries, 🚗 Transport / Car, 📞 Subscriptions, ☕ Eating out / Coffee, 👗 Clothes, 🫧 Cosmetics & Drugstore, 🍿 Entertainment, ✈️ Travel, 💪 Health & Fitness, 🎁 Gifts, 🏠 Housing, 📂 Other.
- If `SEED_DEMO=1` is also set, `seed/demo.json` (made-up data) is loaded and rules are derived from history (R4). Demo data is never loaded in production.

## 5. App logic

Every rule has a label (M1, R2, C4 …) so tests and reviews can refer to it.

### 5.1 Money and dates (`src/lib/`)

- **M1.** `parseAmount(x)` accepts a number or text with a dot or a comma and optional spaces ("12.5", "12,50", "1 234,56"). It returns whole cents. A negative amount becomes positive. Zero, empty, not a number or more than 2 decimal places → `INVALID_AMOUNT` "Amount must be a positive number." (SPEC 2.1).
- **M2.** `isDate(s)` accepts only real dates in the form `YYYY-MM-DD` (rejects `2026-02-30`). Otherwise `INVALID_DATE` "Invalid date."
- **M3.** `isMonth(s)` accepts `YYYY-MM`.

### 5.2 Text (`src/lib/`)

- **X1.** `norm(s)` makes text comparable: lowercase, no diacritics, only letters and digits separated by single spaces.
- **X2.** `similarity(a, b)` returns a number from 0 to 1 that says how many words two merchants share. Words that are the start of each other count a little less than equal words.
- **X3.** `daysBetween(a, b)` returns the number of days between two dates.

### 5.3 Categories (`CategoryModel`, `categoriesController`)

- **K1.** The name is trimmed, has 1–60 characters and is unique (exact match). Otherwise 400 `CATEGORY_EXISTS` "You already have this category." or `NAME_EMPTY` "Name is empty." (SPEC 3.1).
- **K2.** A new category gets `position = MAX(position) + 1`.
- **K3.** `POST /api/categories/order { ids: [...] }`: `ids` MUST be a permutation of all existing ids, otherwise 400 `INVALID_ORDER`. Sets `position = index` in a transaction.
- **K4.** Delete: if N > 0 payments use the category → 400 `CATEGORY_IN_USE` "This category has N payments. Move them to another category first." (SPEC 3.1).
- **K5.** All category lists are sorted `ORDER BY position, id`.

### 5.4 Category suggestion and learning (`RuleModel`, `services/categorize.js`)

- **R1.** `suggest(merchant)` → `category_id` or `null`. `n = norm(merchant)`; if empty → `null`. A rule matches if its pattern appears in the normalised merchant as whole words, or if a longer pattern is the start of it. The longest matching pattern wins (SPEC 3.2).
- **R2.** `learn(merchant, category_id)`: if `norm(merchant)` is not empty and the category is not `null` → create the rule or overwrite the category of the existing one. Called in `PUT /api/payments/:id` when the category changed and the payment has a merchant (SPEC 3.3).
- **R3.** `POST /api/rules { pattern, category_id }`: `pattern = norm(pattern)`. Empty pattern or non-existent category → 400 `INVALID_RULE` "Fill in both the merchant and the category." An existing pattern is overwritten (SPEC 3.4).
- **R4.** `deriveFromHistory()` (SPEC 3.3), from payments with a category and a merchant:
  - (a) for each **first word** of the merchant that is not just a number and always has the **same** category → rule `first word → category`;
  - (b) for each whole `norm(merchant)` whose first word was not used in (a) → rule `whole merchant → most frequent category`.
  - Existing rules are never overwritten.

### 5.5 Payments and income

- **P1.** Create a payment: `amount` (M1), `date` (M2), `merchant` and `note` (trimmed), `category_id` (`null` or an existing id, otherwise 400 `CATEGORY_NOT_FOUND`), `source` ∈ {bank, revolut, cash} (any other value → `bank`).
  - If `category_id` is missing and the merchant is not empty → `category_id = suggest(merchant)` (SPEC 2.1).
  - `own_transfer = 1` if the note contains "own account" (SPEC 2.1).
  - `reconciled = 0`. Response `201 { id, category_id }`.
- **P2.** Editing a payment is partial: missing fields stay as they are. Validation as in P1. `own_transfer` changes only if it is in the body. If the category changed and the merchant is not empty → R2. Non-existent id → 404 `NOT_FOUND`.
- **P3.** Delete: 204. Non-existent id → 404.
- **P4.** `GET /api/payments`: either `month=YYYY-MM`, or `from=YYYY-MM&to=YYYY-MM` (both inclusive). Without them 400 `MONTH_REQUIRED`. Optionally `category=<id>` or `category=none` (= `category_id IS NULL AND own_transfer = 0`). When filtering by category, payments that are not spending are left out. Sorted `date DESC, id DESC` (SPEC 2.3).
- **P5.** Income: the same rules without a category.
- **P6.** `GET /api/merchants`: the 200 most frequent non-empty payment merchants (autocomplete).

### 5.6 Overview (`services/overview.js`)

- **O1.** A **single** function `calculate(db)` returns `{ months, categories: [{id, name}], matrix: {[id]: {[m]: c}}, none: {[m]: c}, spending: {[m]: c}, income: {[m]: c}, own_transfers: {[m]: c} }`. Everything in cents. Every month from `months` is in every map, also with the value 0. It is used by `GET /api/overview`. The Payments and Overview screens read only this response (SPEC 4.1).
- **O2.** For every month: `Σ matrix[*][m] + none[m] = spending[m]` (SPEC 4.4).

### 5.7 Reading a statement (`services/statement.js`)

`readStatement(buffer, fileName, ownerName)` → `{ source, rows: [{ date, amount_c, merchant, own_transfer }] }`. `amount_c` is signed: negative = spending, positive = income.

- **V1. CSV** (by the `.csv` extension) has the columns `date;amount;description`, separated by `;` or a tab. The date is `YYYY-MM-DD` or `D.M.YYYY`. Invalid rows (including a header) are skipped.
- **V2. PDF** is first turned into text lines with `pdf.js`. Then the bank is detected (`detectBank`): Revolut statements by the name "Revolut Bank", Slovenská sporiteľňa statements by the bank name in the header. Anything else → 400 `UNKNOWN_STATEMENT` "I don't recognise this statement. Supported are Slovenská sporiteľňa and Revolut (PDF), or CSV with the columns date;amount;description."
- **V3.** No rows found → 400 `EMPTY_STATEMENT` "No payments found in the statement." File larger than 20 MB → 413 `FILE_TOO_LARGE` "The file is too large (max 20 MB)." (SPEC 5.1).
- **V4. Slovenská sporiteľňa** (`parseSlsp`): every transaction has a date, a description with the counterparty name, the amount and the balance. The merchant is the counterparty name, or the shop name for card payments. A transfer is an own transfer if it goes to Revolut and the counterparty name matches the account owner name from Settings (word order and diacritics do not matter). With an empty owner name no transfer is recognised as own.
- **V5. Revolut** (`parseRevolut`): every transaction has a date, a description and the amount. A top-up ("Dobitie…") or a payment from the account owner ("Platba od <owner name>") is an own transfer.
- **V6.** Amounts are converted to cents from the text, without decimal numbers.
- **V7.** The parsers work on **text**, not on the PDF, so they can be tested without PDF files. No name is hard-coded (SPEC 5.6). If a bank changes its layout, only its parser has to change.

### 5.8 Comparing with the statement (`services/matching.js`)

`compare(db, source, rows)` → `{ source, from, to, rows: [...], extra: [...], statementTotal_c, counts }`. It **writes nothing** to the database (SPEC 5.1).

- **C1.** Candidates: payments and income of the given `source` dated in the statement period or a few days around it. Revolut rows with `own_transfer = true` are left out completely.
- **C2.** A row with `amount_c < 0` looks among payments, otherwise among income. `abs = |amount_c|`.
- **C3. Match:** an unreconciled candidate, the same amount and a date at most 4 days apart. The closest date wins, then the more similar merchant; each row and each candidate is used at most once. `state = 'match'` (SPEC 5.2).
- **C4. Possible match:** for the remaining rows, an unreconciled unused candidate, the amount differs by at most €2 or 30 % (whichever is more), the date by at most 3 days, and the merchant is similar or missing in the app. The most similar merchant wins, then the smaller amount difference. `state = 'possible'`.
- **C5. Already reconciled:** for the remaining rows, the first reconciled unused candidate with the same amount and a date at most 1 day apart. `state = 'already'` (SPEC 5.5).
- **C6. Missing:** otherwise `state = 'missing'` and `suggested_category_id = suggest(merchant)` for spending that is not an own transfer, otherwise `null`.
- **C7. Extra:** unreconciled unused candidates dated within `[from, to]`.
- **C8.** `statementTotal_c` = Σ `abs` of spending in the statement, except Revolut own transfers.
- **C9.** Every row has `id` = its index in the array (stable within one response).

### 5.9 Confirming the check

`POST /api/statement/confirm { source, items: [...] }` → `{ matched, added }` (SPEC 5.3). All in **one transaction**.

- **C10.** `{ action: 'match', type: 'payment' | 'income', id, row }`: sets `amount_c = |row.amount_c|`, `date` and `merchant` from the row and `reconciled = 1`. If the previous merchant was not empty, the new merchant is clearly different → note = previous merchant (+ " – " + previous note, if any). A payment without a category gets `suggest(row.merchant)`. A non-existent id is skipped.
- **C11.** `{ action: 'add', row, category_id }`: spending → a new payment (`source` from the request, `reconciled = 1`, `own_transfer = row.own_transfer`, for an own transfer the note "transfer to own account"). Income → a new income the same way.
- **C12.** `{ action: 'mark', type, id }`: only `reconciled = 1`.
- **C13.** `row` from the client MUST be validated again (M1, M2). An invalid item → 400 and the whole transaction is rolled back.

### 5.10 Backup (`services/backup.js`)

- **Z1.** `GET /api/backup` returns the JSON file `spendly-backup-YYYY-MM-DD.json` with a `version` (1), the creation time, and the lists `categories`, `payments`, `incomes`, `rules` and the `settings` (`owner_name`). Payments and rules refer to a category by its **name**, and amounts are in **euros**, so the file is readable without the database. The backup **never** contains `secret` (SPEC 6.1).
- **Z2.** `POST /api/restore` (limit 20 MB): if `version !== 1` or `payments` is not an array → 400 `INVALID_BACKUP` "This is not a backup from this app." In one transaction:
  1. delete `payments`, `incomes`, `rules`, `categories`;
  2. insert the categories;
  3. insert the payments, matching categories by name (an unknown name creates the category at the end of the order) and converting amounts to cents;
  4. insert the income;
  5. insert the rules (a rule with an unknown category is skipped);
  6. set `owner_name` if it is in the backup.

  Any error → nothing changes (SPEC 6.2). `secret` stays, so the login remains valid after restoring.

### 5.11 Settings

- **N1.** `GET /api/settings` → `{ owner_name }`. `PUT /api/settings { owner_name }` (trimmed, max 100 characters).

### 5.12 Concurrent requests

The app is used by one person, so concurrent edits are rare.

- Operations that change several rows (category order, confirming the check, restoring a backup) run in one database transaction.
- With two edits of the same payment, the last one wins.

## 6. Login and security

### 6.1 Who can do what

Only I use the app, so there are no roles. There is only a difference between logged in and logged out.

| What | Logged out | Logged in |
|---|---|---|
| `POST /api/login`, `POST /api/logout`, `GET /api/me` | ✓ | ✓ |
| static files (`/`, `/js/*`, `/css/*`, manifest, `sw.js`) | ✓ | ✓ |
| every other `/api/*` | ✗ 401 `NOT_LOGGED_IN` | ✓ |

### 6.2 How login works

1. The password is set in the server configuration (`APP_PASSWORD`).
2. With the correct password the server sets a signed cookie that lasts 90 days. It is `HttpOnly` and `SameSite=Lax`, and in production also `Secure`.
3. The cookie is signed with a secret key that is stored in the database and created on the first start. That is why the login survives a restart (1.2).
4. A protected route checks the signature and the expiry of the cookie. The check MUST run before all protected routes (1.1); hiding things in the UI is not enough.
5. On any 401 response, the frontend shows the login screen.
6. Logging out clears the cookie (1.3).
7. Outside production a default password is used and the server prints a warning. In production the server does not start without `APP_PASSWORD` (7.3).

### 6.3 Attempt limit (1.4)

- The server counts failed logins per IP address in memory. After 5 wrong attempts within a minute, every further attempt returns 429 `TOO_MANY_ATTEMPTS`, even with the correct password. After a minute the counter resets.
- In production the server trusts the reverse proxy for the client address.

### 6.4 Other protection

- SQL only through prepared statements, never built from input text.
- User texts are shown in the frontend as plain text, never as HTML (protection against XSS from statement merchants).
- The cookie is `SameSite=Lax` and data changes only go through `POST`, `PUT` and `DELETE`.
- The password and `secret` never appear in logs, responses or the backup.
- Error responses contain no stack trace.
- The request size is limited (20 MB, for statements and backups).
- `.env`, `data/` and `*.db` are in `.gitignore`.

## 7. API

Everything is JSON, except uploading a statement (raw bytes) and downloading a backup (a file). Every route except login requires being logged in (6.1).

### 7.1 Routes

**Login**

| Route | Input | Output |
|---|---|---|
| `POST /api/login` | `{password}` | `{ok: true}` + cookie · 401 `WRONG_PASSWORD` · 429 |
| `POST /api/logout` | – | `{ok: true}`, cookie cleared |
| `GET /api/me` | – | `{loggedIn: boolean}` |

**Payments and income**

| Route | Input | Output |
|---|---|---|
| `GET /api/payments` | `?month=` or `?from=&to=`, optionally `&category=<id>\|none` | `[Payment]` |
| `POST /api/payments` | `{amount, date, merchant?, note?, category_id?, source?}` | 201 `{id, category_id}` |
| `PUT /api/payments/:id` | any subset of fields + `own_transfer?` | `{ok: true}` |
| `DELETE /api/payments/:id` | – | 204 |
| `GET /api/incomes` | `?month=` | `[Income]` |
| `POST`, `PUT`, `DELETE /api/incomes[/:id]` | `{amount, date, merchant?, note?, own_transfer?}` | same as payments |
| `GET /api/months` | – | `["2026-04", …]` |
| `GET /api/merchants` | – | `["Billa", …]` |

`Payment = { id, date, amount_c, merchant, note, category_id, source, reconciled, own_transfer }`. `Income` is the same without `category_id`.

**Categories, rules, settings**

| Route | Input | Output |
|---|---|---|
| `GET /api/categories` | – | `[{id, name, position}]` |
| `POST /api/categories` | `{name}` | 201 `{id}` |
| `PUT /api/categories/:id` | `{name}` | `{ok: true}` |
| `POST /api/categories/order` | `{ids}` | `{ok: true}` |
| `DELETE /api/categories/:id` | – | 204 · 400 `CATEGORY_IN_USE` |
| `GET /api/rules` | – | `[{id, pattern, category_id}]`, by category order, then pattern |
| `POST /api/rules` | `{pattern, category_id}` | `{ok: true}` |
| `DELETE /api/rules/:id` | – | 204 |
| `GET /api/suggest` | `?merchant=` | `{category_id: number \| null}` |
| `GET`, `PUT /api/settings` | `{owner_name}` | `{owner_name}` |

**Overview, statement check, backup**

| Route | Input | Output |
|---|---|---|
| `GET /api/overview` | – | result of O1 |
| `POST /api/statement/upload` | `?name=<file>`, raw bytes | result of C1–C9 |
| `POST /api/statement/confirm` | `{source, items}` | `{matched, added}` |
| `GET /api/backup` | – | file Z1 |
| `POST /api/restore` | JSON Z1 | `{ok: true}` |

### 7.2 Errors

Every error has the shape `{ "error": "<message>", "code": "<CODE>" }`. Errors are thrown as `ValidationError` or `NotFound` and turned into a response in one place (`errorHandler`).

| Status | Codes |
|---|---|
| 400 | `INVALID_AMOUNT`, `INVALID_DATE`, `MONTH_REQUIRED`, `CATEGORY_EXISTS`, `NAME_EMPTY`, `CATEGORY_IN_USE`, `CATEGORY_NOT_FOUND`, `INVALID_ORDER`, `INVALID_RULE`, `UNKNOWN_STATEMENT`, `EMPTY_STATEMENT`, `INVALID_BACKUP` |
| 401 | `WRONG_PASSWORD`, `NOT_LOGGED_IN` |
| 404 | `NOT_FOUND` |
| 413 | `FILE_TOO_LARGE` |
| 429 | `TOO_MANY_ATTEMPTS` |
| 500 | `INTERNAL` – "Something went wrong on the server.", the error is written to the console |

### 7.3 A request's path through the server

1. The body is parsed (JSON, or raw bytes for the statement upload), with a size limit.
2. Public login routes, then `requireAuth`, then protected routes.
3. The controller validates input, calls a model or service and returns JSON.
4. Errors are caught by `errorHandler` (7.2).
5. Other paths serve the static frontend files.

## 8. Interface

### 8.1 Screen map

```
Login ──► Payments ◄───────────────► Overview ◄─────────────────► Statement
          │  ‹ month ›                │  ‹ month ›                 │  pick a file
          │  [+] → payment form       │  category → its payments   │  → groups of rows
          │  income → income form     │  table by month            │  → Save changes
          │                           │                            │
          └──── ⚙️ ──► Settings (categories, rules, owner name, backup, log out)
```

| Screen | Hash | File | SPEC |
|---|---|---|---|
| Login | – | `views/login.js` | 1.1 |
| Payments | `#payments` | `views/payments.js` | 2.1–2.6, 3.5 |
| Payment / income form | (dialog over Payments) | `components/paymentForm.js`, `incomeForm.js` | 2.1, 2.2, 2.5, 3.2 |
| Overview | `#overview` | `views/overview.js` | 4.1–4.4 |
| Statement check | `#statement` | `views/statement.js` | 5.1–5.6 |
| Settings | `#settings` | `views/settings.js` | 1.3, 3.1, 3.4, 5.6, 6.1, 6.2 |

The bottom bar has three tabs: Payments, Overview, Statement. Settings open with ⚙️ in the header.

### 8.2 What is on the screens

**Login:** a password field and "Log in". On error, the text from the server ("Wrong password.").

**Payments**
- Month picker ‹ ›. The default is the current month if it has data or if there is no data at all, otherwise the last month with data.
- Month summary from `/api/overview`: spending, income, balance.
- The "Uncategorised only (N)" toggle.
- The payment list; the category is changed with a `<select>` right in the row. An own transfer without a category has ↔️, is greyed out and has no category picker.
- A collapsible income section with "+ income" and a floating "+" for a new payment.

**Payment form:** Amount (`inputmode="decimal"`), Category, Merchant (`<datalist>` from `/api/merchants`), Note, Date, Paid with (💳 Card / account · Revolut · 💵 Cash). Buttons Delete (only when editing, with confirmation), Cancel, Save. 250 ms after typing the merchant, `/api/suggest` is called, but only if I haven't changed the category by hand (3.2). The **income form** is the same without a category.

**Overview:** month picker, summary, categories with percentage and bar (expandable into a list of payments), a sentence about own transfers if there are any, and the "By month" table that scrolls sideways.

**Statement check**
- File picker (`.pdf`, `.csv`) and a card with the difference between the statement and the app. When they match, "€0.00 ✓".
- Groups in `<details>`: Missing in the app (open, "Select all" / "Clear selection", a category for each row), Is it this payment? (Yes / No), Matched automatically, In the app, not in the statement, Already reconciled.
- A sticky "Save changes" button. After saving, the statement is compared again.

**Settings:** categories (↑ ↓, Rename, Delete, add), rules (filter, list, add, ✕), account owner name (5.6), backup (download, restore with confirmation), Log out.

### 8.3 Look and feel

- Mobile first. On a computer the content is centred in a narrower column.
- Light and dark mode following the system (`prefers-color-scheme`).
- **Emoji on categories:** every category name starts with an emoji (e.g. "🛒 Groceries", "☕ Eating out / Coffee"). It works as an icon in lists and in the Overview, so categories can be told apart at a glance even on a small screen. The emoji is part of the name (`format.emoji(k)` takes the first word, `format.withoutEmoji(k)` the rest), so no extra column or icon picker is needed.
- Formats: amount `€1,234.56`, month "November 2026", date in a list "3 Nov".
- Server errors are shown as a short message (toast) with the text from the `error` field.

### 8.4 Installing on the phone and offline

- The manifest gives the app its name "Spendly", icons and the standalone look (no browser bar).
- The service worker caches only the app's static files. Requests to `/api/*` are **never** cached; data always comes from the server.
- With a new version the cache is replaced.

## 9. When something goes wrong

| Situation | What the app does |
|---|---|
| No internet | The app opens from the cache but shows a message that it can't reach the server. Logging offline is out of scope. |
| Login expired (401) | Shows the login screen. After logging in it returns to the same tab. |
| Invalid amount or date | The form stays open and shows the message from the server. |
| Deleting a category in use | Message "This category has N payments. Move them to another category first.", nothing is deleted. |
| Unknown or empty statement | Message `UNKNOWN_STATEMENT` / `EMPTY_STATEMENT`, nothing is saved. |
| Statement larger than 20 MB | Message "The file is too large (max 20 MB)." |
| Error during "Save changes" | The transaction is rolled back, nothing is saved. The selection in the check stays, so it can be tried again. |
| Broken backup file | "This is not a backup from this app.", data stays as it was. |
| Payment deleted in another window | The edit returns 404 and the app reloads the list. |
| Two edits of the same payment | The last one wins. |

## 10. Project files

```
server.js                    # reads env, calls createApp(), listen()
src/
  app.js                     # createApp({dbPath, password, secure, seedDemo})
  routes.js                  # URL → controller, requireAuth
  db/        connection, schema, seed data
  lib/       money.js  date.js  text.js  errors.js
  middleware/auth.js         # login check, attempt limit
  models/    Category.js  Payment.js  Income.js  Rule.js  Setting.js
  services/  categorize.js  overview.js  statement.js  matching.js  backup.js
  controllers/
             authController.js  categoriesController.js  paymentsController.js
             incomesController.js  rulesController.js  overviewController.js
             statementController.js  backupController.js  settingsController.js
public/
  index.html                 # #view, bottom bar #tabs, #fab
  css/style.css
  js/
    main.js                  # start, switching between screens
    api.js                   # calls to the server; a 401 shows the login screen
    state.js                 # categories, month, months, overview
    format.js                # amount, month and date formatting, emoji helpers (no DOM, tested)
    dom.js                   # small helpers for building the page, dialogs, messages
    components/              # monthBar, monthSummary, categorySelect, paymentForm, incomeForm, listModal
    views/                   # login, payments, overview, statement, settings
  manifest.webmanifest  sw.js  icon.svg  icon-192.png  icon-512.png
seed/demo.json               # made-up demo data
scripts/gen-demo.js          # demo.json generator
scripts/check.js             # syntax check of all .js files (npm run lint)
test/                        # node:test, helpers.js
deploy/Caddyfile
Dockerfile  docker-compose.yml  .dockerignore  .env.example  .gitignore  README.md
```

## 11. Running and deployment

### 11.1 Environment variables

They are in `.env`, which is not committed. The repository has the template `.env.example`.

| Variable | Meaning | Default |
|---|---|---|
| `APP_PASSWORD` | the app password | required in production, otherwise `demo` |
| `PORT` | server port | `3000` |
| `DATA_DIR` | folder with `spendly.db` | `./data` |
| `SEED_DEMO` | `1` = demo data on an empty database | `0` |
| `DOMAIN` | the app's domain for the reverse proxy; set only on the server | – |
| `NODE_ENV` | `production` turns on the `Secure` cookie and the required password | – |

### 11.2 Locally

```
npm ci
npm run dev
```

The app runs at http://localhost:3000 with demo data, password `demo`. The demo data (`seed/demo.json`) is made up: merchants like Billa, Lidl, Shell and the account owner "Jane Novak". `npm run demo` regenerates it, always the same. My own data gets into the app by restoring a backup in Settings, never through the repository.

### 11.3 On the server

- The app runs in a **Docker** container (`Dockerfile`, `docker-compose.yml`). The database lives in a Docker volume, so it survives updates (7.3).
- The container listens only on `127.0.0.1:3000`. A **reverse proxy** (Caddy, `deploy/Caddyfile`) sits in front of it, serves the app on its own domain over HTTPS and redirects HTTP to HTTPS (7.3).
- The domain is set only on the server (`DOMAIN`), not in the repository.
- **Update:** pull the new version and rebuild the container (`docker compose up -d --build`). Data and the login stay.
- **Backup of the database file:** copy it out of the volume; the in-app backup (Settings) also works.

## 12. Verification

### 12.1 How I test

1. **Automatically (A):** `npm test`. Unit tests for `lib/`, the parsers, matching, the overview and `format.js`. API tests with `fetch` against the app started on a random port. The database is in memory (`:memory:`) or a temporary file in `os.tmpdir()`, never `./data`. `test/helpers.js` starts the app on port 0, logs in and returns a `fetch` with the cookie.
2. **Manually (M):** a checklist in the README for things not tested automatically: how the screens look, installing on the phone, deployment.

Tests create their own data. Statement texts are made up and imitate the text of a PDF statement (merchants Billa, Lidl). No test uses a real statement.

### 12.2 Commands (agents use exactly these, from the repository root)

| Purpose | Command |
|---|---|
| install | `npm ci` |
| tests | `npm test` |
| syntax check | `npm run lint` |
| run locally | `npm run dev` |
| demo data | `npm run demo` |

The scripts are defined in `package.json` in step 1. Both agents in the pipeline MUST run `npm run lint` and `npm test` before reporting.

### 12.3 SPEC features and how they are verified

**Login**

| Feature | What I check | A / M |
|---|---|---|
| 1.1 | Wrong password 401 "Wrong password."; correct 200 and `Set-Cookie` contains `HttpOnly` and `SameSite=Lax`; every protected GET route without a cookie = 401. | A |
| 1.2 | Login → a new `createApp` instance over the same DB file → `/api/me` with the cookie = `true`; a cookie with `exp` in the past = `false`. | A |
| 1.3 | Logout → the login cookie is cleared. | A |
| 1.4 | 5× wrong password → 6th attempt with the correct password = 429. | A |

**Payments and income**

| Feature | What I check | A / M |
|---|---|---|
| 2.1 | `"12,5"`→1250, `"12.50"`→1250, `-3`→300, `"1 234,56"`→123456; `0`, `""`, `"abc"`, `"1.234"` → error; `2026-02-30` error. Rule `billa` → "BILLA 123" without a category gets Groceries; note "Transfer to OWN account" → `own_transfer=true`. | A |
| 2.1–2.6 (UI) | Form, switching months, empty states, "+", greyed-out own transfer. | M |
| 2.2 | PUT changes the amount and the date (also to another month); DELETE → not in the list or the overview; non-existent id 404. | A |
| 2.3 | Sorting `date DESC, id DESC`; `from/to` inclusive; without a month 400. | A |
| 2.4 | `category=none` leaves out own transfers. | A |
| 2.5 | Income CRUD; own-transfer income doesn't count in `income`. | A |
| 2.6, 8.1 | Own transfer without a category → `own_transfers`; with a category → `spending`. | A |

**Categories**

| Feature | What I check | A / M |
|---|---|---|
| 3.1 | Duplicate 400; renaming doesn't change payments' `category_id`; deleting a used one 400 with the count; reordering, and an invalid permutation 400. | A |
| 3.2 | Longest pattern wins; prefix ≥ 5; "Kaufland Žilina" matches `kaufland zilina`; nothing matches → `null`. | A |
| 3.3 | Category change → the rule exists. `deriveFromHistory`: 3× "Billa x" → rule `billa`; "Lidl" with two categories → rule for the whole merchant with the most frequent one. | A |
| 3.4 | An existing pattern is overwritten; empty pattern 400. | A |
| 3.5 | Category change in a row → the summary is recalculated. | M |

**Monthly overview**

| Feature | What I check | A / M |
|---|---|---|
| 4.1–4.4 | Invariant O2 for every month; 3 × €0.10 = exactly 30 c; a month without payments has 0 everywhere. | A |
| 4.x (UI) | Percentages, bars, expanding, table, the own-transfer sentence. | M |

**Statement check**

| Feature | What I check | A / M |
|---|---|---|
| 5.1 | CSV: both date formats, tab and `;`, skipping the header. `detectBank`. Random bytes with a .pdf extension → 400. Uploading a CSV changes neither the number of entries nor `reconciled`. | A |
| 5.2 | Match (±4 days), possible match (amount +€1), already reconciled, missing (with a suggested category), extra; of two candidates the closer date wins; one entry is never matched twice. | A |
| 5.3 | Confirm → `matched/pridane` and ✓ in the DB; invalid row → 400 and nothing changed. | A |
| 5.4 | Difference card, "€0.00 ✓". | M |
| 5.5 | Upload CSV → confirm → upload again → everything `already`, no `missing`. | A |
| 5.6 | `parseSlsp`/`parseRevolut` on made-up text with the name "Jane Novak" and the setting `jane novak`; with an empty name the SLSP transfer is not recognised. No name is hard-coded (checked in review). | A |

**Backup**

| Feature | What I check | A / M |
|---|---|---|
| 6.1 | The backup doesn't contain `secret`; header with the file name. | A |
| 6.2 | Backup → changes → restore → `/api/overview` equals the state before the changes; `{version: 2}` → 400; an invalid payment in the middle → 400 and the number of payments is unchanged; decimal amounts (`2.6`) are converted exactly | A |

**App on the phone and on the server**

| Feature | What I check | A / M |
|---|---|---|
| 7.1–7.2 | DevTools → Application → Manifest "Installable"; an offline reload opens the app; `/api/*` is not in Cache Storage. | M |
| 7.3 | A: `NODE_ENV=production` without `APP_PASSWORD` → the process exits with a code ≠ 0. M: `curl -I http://<domain>` → 301/308; `docker compose up -d --build` → data and the login remain. | A + M |

**Shared rules**

| Feature | What I check | A / M |
|---|---|---|
| 9.1 | €0.10 + €0.20 = 30 c; no column in the schema is `REAL`. | A |

Frontend (`format.js`): `eur(123456)` = `"€1,234.56"`, `monthName('2026-11')` = `"November 2026"`, `shiftMonth('2026-12', 1)` = `'2027-01'`.

## 13. Step plan

Each step is **one run** of `/implement DESIGN.md <step>`. A run does only its own step, treats earlier steps as done, and all tests must stay green.

| Step | What gets built | Done when |
|---|---|---|
| 1. Skeleton | `package.json` (scripts from 12.2), `server.js`, `src/app.js`, `src/db/` (schema, `tx`), `src/lib/`, `errorHandler`, `scripts/check.js`, `.gitignore` | unit tests for `lib/` pass (M1–M3, X1–X3) |
| 2. Login | `middleware/auth.js`, `authController`, `routes.js` with `requireAuth`, `test/helpers.js` | tests 1.1–1.4 pass |
| 3. Categories and rules | models and controllers for categories, rules and settings, `services/categorize.js`, `db/seed.js` | tests 3.1–3.4 pass |
| 4. Payments and income | models and controllers, months, merchants, suggestion | tests 2.1–2.5 pass |
| 5. Overview | `services/overview.js` and endpoint | tests 2.6, 4.1–4.4, 9.1 pass |
| 6. Statement check | `services/statement.js`, `services/matching.js`, `statementController` | tests 5.1–5.6 pass |
| 7. Backup and demo | `services/backup.js` and controller, `scripts/gen-demo.js`, `seed/demo.json`, `SEED_DEMO` | tests 6.1, 6.2, 3.3 pass |
| 8. Frontend and Payments | `index.html`, `style.css`, `main.js`, `api.js`, `state.js`, `format.js` (+ tests), `dom.js`, login, Payments and the forms | `format.js` tests and the Payments manual checklist |
| 9. Overview UI | `views/overview.js` | Overview manual checklist |
| 10. Statement check and Settings UI | `views/statement.js`, `views/settings.js` | Statement check and Settings manual checklist |
| 11. Phone and server | manifest, icons, `sw.js`, `Dockerfile`, `docker-compose.yml`, `deploy/Caddyfile`, `.env.example`, README additions (running, deployment, manual checklist) | test 7.3 (A) and the PWA and deployment manual checklist |

## 14. Risks

| # | Risk | What to do about it |
|---|---|---|
| R1 | The built-in SQLite module of Node is relatively new. | The Node version is pinned in the Dockerfile. |
| R2 | The bank changes its PDF format and the parser finds no payments. | A clear `EMPTY_STATEMENT` error; CSV always works; the parsers are isolated in `statement.js`. |
| R3 | There are no real PDF statements in the repository (personal data). | Unit tests on made-up text; I check them by hand on a real statement. |
| R4 | Another proxy may already run on ports 80/443 on the server. | Compose doesn't publish 80/443, the app listens only on `127.0.0.1:3000`, so a reverse proxy can be placed in front of it. |
| R5 | The login attempt limit is in memory and a restart resets it. | Good enough for a single user. |
| R6 | Matching may pair wrongly (same amount, different merchant). | Possible matches must be confirmed, and nothing is saved without "Save changes". |
| R7 | One pipeline run over the whole document would be unreadable. | One run = one step (13). |
| R8 | Backup amounts are decimals in euros (e.g. `2.6`). | Amounts are rounded to whole cents when restoring. |

There are no open technical questions at the moment. Also outside this version: database migrations (the schema is stable), TypeScript and automated browser tests.
