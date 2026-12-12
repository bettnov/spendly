# Spendly – Technical Design

This document describes how I will build the Spendly app: what parts it consists of, what data it stores, what rules it calculates by and in what order I will code it. What the app must do is in [SPEC.md](SPEC.md). Why I am building it is in [project.md](project.md). Numbers like *2.1* refer to features in SPEC.md.

## 1. Goal and scope

**Goal:** a web app on its own domain over HTTPS that I can install on my phone. I log payments and income in it, the app sorts them into categories, shows me how much I spent and on what, and once a month helps me check my entries against my bank statement.

**Contains:** password login, payments and income, categories with suggestions based on the merchant, a monthly overview, a statement check (Revolut PDF or a CSV in the app's own format; this version does not support statements from other banks), backup, and installation on the phone.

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

One exception: `PaymentModel` gets the category suggestion and learning (R1, R2) from `services/categorize.js`, because they are part of saving a payment (P1, P2).

The frontend is split in a similar way: `api.js` talks to the server, `views/*` draw the screens, `main.js` switches between them.

### 2.2 Key decisions

| Decision | Why |
|---|---|
| Amounts in **whole cents** (`amount_c`), never decimals. The API accepts `"12,50"`, `"12.5"` and `12.5` and returns `amount_c`. Only the frontend formats it as `€12.50`. | Totals must be exact to the cent (9.1). |
| A date is the text `YYYY-MM-DD` without time. "Today" and the current month are calculated by the browser. | No off-by-one-day shifts from time zones. |
| The overview is calculated by **one function** on the server. The Payments and Overview screens read the same response. | Numbers on two screens can never differ (4.1). |
| The statement check first only compares. It writes only after "Save changes", in one transaction. | Nothing changes by mistake (5.1, 5.3). |
| The category on a payment is a foreign key, not text. | Renaming a category rewrites nothing (3.1). |
| `createApp({ dbPath, password, secure, seedDemo, now })` in `src/app.js`; `server.js` only reads the environment. `now` is the clock, by default `Date.now`. | Tests run the app on an in-memory database and can move the time (1.2, 1.4). |
| No real bank data in the repository. Demo data is made up. | It is personal data. |

## 3. Technologies

| I need | I will use | Why this one |
|---|---|---|
| server and API | Node.js 22.13 or newer (`engines` in `package.json`) + Express 5 | one language on server and frontend, a small well-known framework |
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
| `amount_c` | integer | in cents, always > 0 and at most 1,000,000,000 (€10,000,000) |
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
| `key` | text PK | `secret`, `owner_name` (account owner name) or `last_save` (the last saved statement check, C13) |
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
- If `SEED_DEMO=1` is also set and there are no payments and no income, `seed/demo.json` (made-up data) is loaded and rules are derived from history (R4). Demo data is never loaded in production.

## 5. App logic

Every rule has a label (M1, R2, C4 …) so tests and reviews can refer to it.

### 5.1 Money and dates (`src/lib/`)

- **M1.** `parseAmount(x)` accepts a number or text with a dot or a comma and optional spaces ("12.5", "12,50", "1 234,56"). It returns whole cents. A negative amount becomes positive. Zero, empty, not a number or more than 2 decimal places → `INVALID_AMOUNT` "Amount must be a positive number." More than €10,000,000 → `INVALID_AMOUNT` "Amount is too high (max €10,000,000)." (SPEC 2.1).
- **M2.** `isDate(s)` accepts only real dates in the form `YYYY-MM-DD` (rejects `2026-02-30`). Otherwise `INVALID_DATE` "Invalid date."
- **M3.** `isMonth(s)` accepts `YYYY-MM`.

### 5.2 Text (`src/lib/`)

- **X1.** `norm(s)` makes text comparable: lowercase, no diacritics, only letters and digits separated by single spaces.
- **X2.** `similarity(a, b)` returns a number from 0 to 1 that says how many words two merchants share:
  1. Split `norm(a)` and `norm(b)` into words. Leave out words that are only digits or shorter than 3 characters; if a merchant has no words left, keep all its words. If either merchant is empty, the result is 0.
  2. Pair the words, each at most once: first equal words (1 point), then words where one is the start of the other and the shorter has at least 4 characters (0.8 points).
  3. Result = points / number of words of the merchant with fewer words.

  Two merchants are **similar** if `similarity ≥ 0.5` (constant `SIMILAR = 0.5` in `lib/text.js`). C4, C5 and C10 use this limit.

  | a | b | Result | Similar |
  |---|---|---|---|
  | Billa | BILLA s.r.o. 123 | 1 | yes |
  | Decath | Decathlon Žilina | 0.8 | yes |
  | Kaufland Žilina | Kaufland Bratislava | 0.5 | yes |
  | Lidl | Shell | 0 | no |
- **X3.** `daysBetween(a, b)` returns the number of days between two dates.

### 5.3 Categories (`CategoryModel`, `categoriesController`)

- **K1.** The name is trimmed, has 1–60 characters and is unique (exact match). Otherwise 400 `CATEGORY_EXISTS` "You already have this category." or `NAME_EMPTY` "Name is empty.", and for a longer name `BAD_REQUEST` "Name is too long (max 60 characters)." (SPEC 3.1).
- **K2.** A new category gets `position = MAX(position) + 1`.
- **K3.** `POST /api/categories/order { ids: [...] }`: `ids` MUST be a permutation of all existing ids, otherwise 400 `INVALID_ORDER`. Sets `position = index` in a transaction.
- **K4.** Delete: if N > 0 payments use the category → 400 `CATEGORY_IN_USE` "This category has N payments. Move them to another category first.", for N = 1 "This category has 1 payment. Move it to another category first." (SPEC 3.1).
- **K5.** All category lists are sorted `ORDER BY position, id`.

### 5.4 Category suggestion and learning (`RuleModel`, `services/categorize.js`)

- **R1.** `suggest(merchant)` → `category_id` or `null`. `n = norm(merchant)`; if empty → `null`. A rule matches if its pattern appears in the normalised merchant as whole words, or if the pattern has at least 5 characters and the normalised merchant starts with it. The longest matching pattern wins (SPEC 3.2).
- **R2.** `learn(merchant, category_id)`: if `norm(merchant)` is not empty and the category is not `null` → create the rule for `norm(merchant)` or overwrite the category of the existing one. If `suggest(merchant)` already returns this category, nothing is saved, so accepted suggestions create no extra rules. Never called for an own transfer. Called when the request contains a category (SPEC 3.3): in `POST /api/payments`, in `PUT /api/payments/:id` when the category changed, and when adding a missing row (C11).
- **R3.** `POST /api/rules { pattern, category_id }`: `pattern = norm(pattern)`. Empty pattern or non-existent category → 400 `INVALID_RULE` "Fill in both the merchant and the category." An existing pattern is overwritten (SPEC 3.4).
- **R4.** `deriveFromHistory()` (SPEC 3.3), from payments with a category and a merchant:
  - (a) for each **first word** of the merchant that is not just a number and always has the **same** category → rule `first word → category`;
  - (b) for each whole `norm(merchant)` whose first word was not used in (a) → rule `whole merchant → most frequent category`.
  - Existing rules are never overwritten.

### 5.5 Payments and income

- **P1.** Create a payment: `amount` (M1), `date` (M2), `merchant` and `note` (trimmed), `category_id` (`null` or an existing id, otherwise 400 `CATEGORY_NOT_FOUND` "Category not found."), `source` ∈ {bank, revolut, cash} (any other value → `bank`).
  - `own_transfer` from the request. If it is missing, it is 1 when the note contains "own account", ignoring case, otherwise 0 (SPEC 2.1, 2.6).
  - `category_id: null` means that the user picked "Uncategorised" and it stays so. If `category_id` is missing, the merchant is not empty and `own_transfer = 0` → `category_id = suggest(merchant)` (SPEC 3.2). An own transfer gets a category only if the request contains one.
  - If the request contains a category → R2.
  - `reconciled = 0`. Response `201 { id, category_id }`.
- **P2.** Editing a payment is partial: missing fields stay as they are. Validation as in P1. `own_transfer` changes only if it is in the body; the form always sends it. If `own_transfer` changes from 0 to 1 and the body has no category, `category_id = NULL` (SPEC 2.6). If the amount, the date or the `source` of a reconciled entry changed → `reconciled = 0` (SPEC 5.5). If the category changed and the merchant is not empty → R2. Non-existent id → 404 `NOT_FOUND`.
- **P3.** Delete: 204. Non-existent id → 404.
- **P4.** `GET /api/payments?month=YYYY-MM`. Without a valid month 400 `MONTH_REQUIRED` "Month is required (YYYY-MM)." Optionally `category=<id>` or `category=none` (= `category_id IS NULL AND own_transfer = 0`); any other value is 400 `BAD_REQUEST`. When filtering by category, payments that are not spending are left out. Sorted `date DESC, id DESC` (SPEC 2.3).
- **P5.** Income: the same rules without a category, including `source`, `own_transfer` and clearing `reconciled`. Without the right `source` an income would never be matched with its statement (C1).
- **P6.** `GET /api/merchants`: the 200 most frequent non-empty payment merchants (autocomplete).

### 5.6 Overview (`services/overview.js`)

- **O1.** A **single** function `calculate(db)` returns `{ months, categories: [{id, name}], matrix: {[id]: {[m]: c}}, none: {[m]: c}, spending: {[m]: c}, income: {[m]: c}, own_transfers: {[m]: c}, balance: {[m]: c}, share: {[id]: {[m]: p}, none: {[m]: p}}, totals: { categories: {[id]: c}, none, spending, income, balance }, uncategorised: {[m]: n} }`. Amounts are in cents. `share` is the percentage of the month's spending rounded to one decimal place (0 if there is no spending), `totals` is the "Total" column of the table and `uncategorised` the number of payments from P4 `category=none`. The frontend only formats these numbers; the only thing it works out is the width of the bars. Every month from `months` is in every map, also with the value 0. For a month that is not in `months` the frontend shows zeros. It is used by `GET /api/overview`. The Payments and Overview screens read only this response (SPEC 4.1).
- **O2.** For every month: `Σ matrix[*][m] + none[m] = spending[m]` and `balance[m] = income[m] − spending[m]`. Every value in `totals` is the sum of its row over all months (SPEC 4.4).

### 5.7 Reading a statement (`services/statement.js`)

`readStatement(buffer, fileName, ownerName)` → `{ source, from, to, rows: [{ date, amount_c, merchant, own_transfer }] }`. `from` and `to` are the statement period: for Revolut the one printed on it (V4), for a CSV the earliest and the latest date. `amount_c` is signed: negative = spending, positive = income.

- **V1. CSV** (by the `.csv` extension) has the columns `date;amount;description`, separated by `;` or a tab. The date is `YYYY-MM-DD` or `D.M.YYYY`. Invalid rows (including a header) are skipped. The file is read as UTF-8 (a BOM is ignored); if it is not valid UTF-8, as Windows-1250 (`TextDecoder`). The separator of a row is the first `;` or tab in it, so a `;` in the description of a tab-separated row does no harm. A field may be in double quotes; a separator inside them does not split it. Columns after the third are ignored. The amount is read like in M1, but **keeps its sign**; a zero amount is an invalid row. The `source` is `bank`. The description is the merchant. A row is an own transfer if its description contains the word „revolut“ and all words of the account owner name (after `norm`, in any order); with an empty owner name no row is.
- **V2. PDF** is first turned into text with `pdf.js` (`pdfToText`): items whose vertical position differs by at most 2 points form one line, the lines go from top to bottom, the items in a line from left to right. Empty items are left out, items are separated by a tab, lines by `\n` and pages by `\f`. The text is a Revolut statement if it contains both „Revolut Bank“ and „Výpis transakcií“. Anything else, including a file that is not a PDF → 400 `UNKNOWN_STATEMENT` "I don't recognise this statement. Supported are Revolut (PDF), or CSV with the columns date;amount;description."
- **V3.** No rows found → 400 `EMPTY_STATEMENT` "No payments found in the statement." File larger than 20 MB → 413 `FILE_TOO_LARGE` "The file is too large (max 20 MB)." (SPEC 5.1).
- **V4. Revolut** (`parseRevolut(text, ownerName)`). The layout below was checked on a real Slovak statement (157 transactions); the examples are made up.

  The columns of the table are: date, description, category, amount („Pohyb peňazí“), balance, two tax columns and the fee. The text after V2 (`⇥` = tab):

  ```
  Pohyb⇥Zrazená
  Dátum⇥Popis⇥Kategória⇥Zostatok⇥Iné dane⇥Poplatky
  peňazí⇥daň
  3. 11. 2026⇥Dobitie Google Pay kartou *1234⇥Dobiť účet⇥50,00€⇥60,00€⇥0,00€⇥0,00€⇥0,00€
  4. 11. 2026⇥Billa⇥Predajca⇥-12,50€⇥47,50€⇥0,00€⇥0,00€⇥0,00€
  5. 11. 2026⇥Prevod príjemcovi PETER HORVATH Iné⇥-8,00€⇥39,50€⇥0,00€⇥0,00€⇥0,00€
  7. 11. 2026⇥Platba od HORVATHOVA⇥Dobiť účet⇥15,00€⇥54,50€⇥0,00€⇥0,00€⇥0,00€
  MARIA ANNA
  ```

  1. **Where the table is.** Reading starts after a line beginning `Dátum⇥Popis` and stops at a line beginning „Spolu“ or at a page break. The header repeats on every page. Everything else is ignored.
  2. **A transaction** is a line whose first cell is a date `D. M. YYYY` and whose last 5 cells are amounts in €. The first of them is the signed amount, the second is the balance.
  3. **The category** („Predajca“, „Dobiť účet“, „Iné“) is the cell before the amounts. With a long description it is stuck to the end of the description (the third transaction above). In both cases it is removed and not used.
  4. **A long description** continues on the next line, which has a single cell without a date. It is joined to the description with a space.
  5. **The fee** is already included in the amount, so it is never added or subtracted.
  6. **The merchant** is the description without the beginning „Prevod príjemcovi“, „Prevod od príjemcu“ or „Platba od“.
  7. **Own transfer:** the description starts with „Dobitie“, or it starts with „Platba od“, „Prevod od príjemcu“ or „Prevod príjemcovi“ and the rest has the same words as the account owner name (after `norm`, in any order). The same with another person is ordinary income or spending. With an empty owner name only „Dobitie“ is an own transfer.
  8. **Check:** for every two neighbouring transactions, previous balance + amount = balance, and the sum of all amounts equals the amount in the „Spolu“ line. If the statement has more accounts, each table (up to its „Spolu“) is checked separately and the transactions of all tables are joined. A table whose „Spolu“ line is in another currency is ignored, even if a description in it contains €. Every other table must be read completely. If a check fails, the layout has changed → 400 `UNKNOWN_STATEMENT`; wrong numbers are never shown.
  9. **Zero amounts** (e.g. a card verification) take part in the check, but are not returned, because nothing with a zero amount can be saved.
  10. **The period** is in the line `D. M. YYYY - D. M. YYYY` in the header of every page. If it is missing, the earliest and the latest date are used.

- **V5. Reference sample.** `test/fixtures/revolut.txt` is a whole made-up statement in the text form from V2. With the owner name `jane novak` the parser MUST return the period 2026-11-01 to 2026-11-30 and exactly these rows:

  | date | amount_c | merchant | own_transfer |
  |---|---|---|---|
  | 2026-11-03 | 5000 | Dobitie Google Pay kartou *1234 | true |
  | 2026-11-04 | -1250 | Billa | false |
  | 2026-11-05 | -800 | PETER HORVATH | false |
  | 2026-11-07 | 1500 | HORVATHOVA MARIA ANNA | false |
  | 2026-11-12 | 10000 | JANE NOVAK | true |
  | 2026-11-12 | -2347 | Lidl | false |
  | 2026-11-15 | -2020 | Online Shop | false |
  | 2026-11-18 | -3000 | NOVAK JANE | true |
  | 2026-11-20 | -599 | Poplatok za doručenie karty | false |

- **V6.** Amounts are converted to cents from the text, without decimal numbers. In a PDF the amount looks like `-12,50€`; a space or a dot between thousands is accepted too.
- **V7.** The parser works on **text**, not on the PDF, so it can be tested without PDF files. No name is hard-coded (SPEC 5.6). If Revolut changes its layout, only `parseRevolut` has to change.

### 5.8 Comparing with the statement (`services/matching.js`)

`compare(db, { source, from, to, rows })` → `{ source, from, to, rows: [...], extra: [...], statementTotal_c, appTotal_c, difference_c, counts }`. It **writes nothing** to the database (SPEC 5.1).

- **C1.** Candidates: payments and income of the given `source` dated from 4 days before `from` to 4 days after `to`, where `from` and `to` are the statement period (5.7). The rules C3–C6 are applied to all rows one after another in this order; each row and each candidate is used at most once. In every rule all possible pairs (row, candidate) are found first and sorted by the order given in the rule; they are then taken from the first one, and a pair whose row or candidate is already used is skipped. The last two sort keys are always the lower row index and the lower candidate `id`.
- **C2.** A row with `amount_c < 0` looks among payments, otherwise among income. `abs = |amount_c|`.
- **C3. Already reconciled:** a reconciled candidate with the same amount and the same date. Order: higher similarity, then rows that are not a Revolut own transfer first. `state = 'already'` (SPEC 5.5). It goes first, so a new payment with the same amount cannot take the place of a reconciled one. The date is always equal, because C10 and C11 save the date from the statement.
- **C4. Match:** for the remaining rows, an unreconciled candidate with the same amount and a date at most 4 days apart, whose merchant is similar (X2) or empty, or whose date is at most 1 day apart. `state = 'match'` (SPEC 5.2). Order: similar merchants (`similarity ≥ 0.5`) first, fewer days apart, higher similarity. Example 1: the statement has €2.50 on 1 Nov and 3 Nov from the same merchant, the app only on 3 Nov → the row from 3 Nov gets it. Example 2: the statement has Lidl on 4 Nov and Billa on 5 Nov, both €2.50, the app only Billa on 4 Nov → the Billa row gets it, although the Lidl row has a closer date, because banks often book a day later.
- **C5. Possible match:** for the remaining rows, an unreconciled candidate for which one of these holds. `state = 'possible'`.
  - (a) the same amount and a date at most 4 days apart (left over from C4 because the merchant is different);
  - (b) the amount differs by at most €2 or 30 % of the statement amount (whichever is more), the date by at most 3 days, and the merchant is similar (X2, `similarity ≥ 0.5`) or missing in the app.

  Order: higher similarity, smaller amount difference, fewer days apart.
- **C6. Missing:** otherwise `state = 'missing'` (SPEC 5.2). A Revolut row with `own_transfer = true` that ends here is not returned at all: the transfer is logged on the side of the bank. (A paired one is returned, so that C10 can mark a payment logged without the switch.) Rows in the states `missing`, `possible` and `match` have `suggested_category_id = suggest(merchant)` for spending that is not an own transfer, otherwise `null`; a possible match needs it in case the user answers No. Rows in the state `match` have it too, for the button "Not this one".
- **C7. Extra:** unused candidates dated within `[from, to]`, also reconciled ones, except Revolut own transfers. Everything unpaired that is counted in C8 is therefore visible here.
- **C8.** `statementTotal_c` = Σ `abs` of spending in the returned rows. `appTotal_c` = Σ `amount_c` of the payments paired with a row (`already`, `match`, `possible`), even when dated outside `[from, to]`, plus the payments in C7. Income is in neither. `difference_c = statementTotal_c − appTotal_c` (SPEC 5.4). The server calculates all three, the frontend only shows them.
- **C9.** Every row has `id` = its index in the statement (stable within one response).

### 5.9 Confirming the check

`POST /api/statement/confirm { save_id, source, items: [...] }` → `{ matched, added }` (SPEC 5.3). All in **one transaction**.

- **C10.** `{ action: 'match', type: 'payment' | 'income', id, row }`: sets `amount_c = |row.amount_c|`, `date` and `merchant` from the row and `reconciled = 1`. If `row.own_transfer` is true and the entry was not an own transfer, `own_transfer = 1` and `category_id = NULL`, otherwise it would still count as spending (4.4). If the previous merchant was not empty, and the new merchant is different and not similar (X2, `similarity < 0.5`) → note = previous merchant (+ " – " + previous note, if any). A payment without a category that is not an own transfer gets `suggest(row.merchant)`. A non-existent id is skipped.
- **C11.** `{ action: 'add', row, category_id, own_transfer }`: spending → a new payment (`source` from the request, `reconciled = 1`, for an own transfer the note "transfer to own account"); with a category → R2. Income → a new income the same way without a category. `own_transfer` is the state of the switch in the row, which starts at `row.own_transfer`.
- **C12.** `row` from the client MUST be validated again: `amount_c` is a non-zero whole number within the limit from 4.1, `date` passes M2, `merchant` is a text, and `category_id` is `null` or exists. `amount_c` is already in cents, so M1 (which converts euros) is **not** used here. For `match`, the sign of `row.amount_c` fits the `type` (C2), the entry has the `source` from the request, and no entry is matched twice in one request. An invalid item → 400 (`INVALID_AMOUNT` with the texts of M1, `INVALID_DATE`, `CATEGORY_NOT_FOUND`, otherwise `BAD_REQUEST`) and the whole transaction is rolled back.
- **C13. The same save only once** (SPEC 5.3). When a connection is reset, the browser itself may send the same request again, so a disabled button is not enough. The frontend makes one random `save_id` for each comparison it shows and sends it with the changes. In the same transaction as the changes, the server stores `{ id, matched, added }` under the key `last_save` in `settings`. When a request comes with the `save_id` that is stored there, nothing is written and the stored `{ matched, added }` is returned. After an error nothing is stored, so the same comparison can be saved again. `save_id` is a text of 16–64 letters, digits or `-`; a missing or other value → 400 `BAD_REQUEST`. `last_save` is not part of the backup. The id comes from `crypto.getRandomValues`, because `crypto.randomUUID` works only over HTTPS.

### 5.10 Backup (`services/backup.js`)

- **Z1.** `GET /api/backup` returns the JSON file `spendly-backup-YYYY-MM-DD.json` (SPEC 6.1):

  ```json
  {
    "version": 1,
    "created_at": "2026-11-30T18:00:00Z",
    "categories": ["🛒 Groceries", "📂 Other"],
    "payments": [
      { "date": "2026-11-04", "amount_c": 1250, "merchant": "Billa", "note": "", "category": "🛒 Groceries",
        "source": "revolut", "reconciled": true, "own_transfer": false, "created_at": "2026-11-04 17:20:00" }
    ],
    "incomes": [
      { "date": "2026-11-07", "amount_c": 1500, "merchant": "Maria", "note": "",
        "source": "revolut", "reconciled": false, "own_transfer": false }
    ],
    "rules": [{ "pattern": "billa", "category": "🛒 Groceries" }],
    "settings": { "owner_name": "Jane Novak" }
  }
  ```

  Amounts are in whole cents, as in the database. Categories are in their order, and payments and rules refer to them by **name** (`null` = uncategorised), because ids change when restoring. Payments and income are ordered by `id`, so the order in lists stays the same after restoring. The backup **never** contains `secret`.
- **Z2.** `POST /api/restore` (limit 20 MB): if `version !== 1`, `payments` is not an array, or any entry breaks a rule from 4.1 (an invalid date by M2, an `amount_c` that is not a positive whole number, an unknown `source`, a missing field), a category name breaks K1, a rule pattern is not normalised (X1) or `owner_name` breaks N1 → 400 `INVALID_BACKUP` "This is not a backup from this app." In one transaction:
  1. delete `payments`, `incomes`, `rules`, `categories`;
  2. insert the categories;
  3. insert the payments, matching categories by name (an unknown name creates the category at the end of the order);
  4. insert the income;
  5. insert the rules (a rule with an unknown category is skipped);
  6. set `owner_name` if it is in the backup.

  Any error → nothing changes (SPEC 6.2). `secret` stays, so the login remains valid after restoring. The Settings screen reads the chosen file itself; if it is not JSON, it shows the same message without calling the server.

### 5.11 Settings

- **N1.** `GET /api/settings` → `{ owner_name }`. `PUT /api/settings { owner_name }` (trimmed; more than 100 characters → 400 `BAD_REQUEST` "Name is too long (max 100 characters).").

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
3. The cookie is signed with the key `HMAC(secret, APP_PASSWORD)`. The `secret` is stored in the database and created on the first start, so the login survives a restart. Changing the password changes the key, so all devices are logged out (1.2).
4. A protected route checks the signature and the expiry of the cookie. The check MUST run before all protected routes (1.1); hiding things in the UI is not enough.
5. On any 401 response, the frontend shows the login screen.
6. Logging out clears the cookie (1.3).
7. Outside production a default password is used and the server prints a warning. In production the server does not start without `APP_PASSWORD` (7.3).

### 6.3 Attempt limit (1.4)

- The server counts failed logins per IP address in memory. After 5 wrong attempts within a minute, every further attempt returns 429 `TOO_MANY_ATTEMPTS`, even with the correct password. The block lasts 60 seconds from the fifth wrong attempt; attempts during it are not counted and do not extend it. Then the counter starts from zero, as it does after a successful login.
- In production the client address is taken from the reverse proxy (`app.set('trust proxy', 1)`), otherwise all attempts would seem to come from Caddy.

### 6.4 Other protection

- SQL only through prepared statements, never built from input text.
- User texts are shown in the frontend as plain text, never as HTML (protection against XSS from statement merchants).
- The cookie is `SameSite=Lax` and data changes only go through `POST`, `PUT` and `DELETE`.
- The password and `secret` never appear in logs, responses or the backup.
- Error responses contain no stack trace.
- The request size is limited (20 MB, for statements and backups).
- `.env`, `data/`, `*.db`, every `*.pdf` and downloaded backups are in `.gitignore`; step 15 puts the same into `.dockerignore`. A real statement never gets into the repository, the tests or the documents.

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
| `GET /api/payments` | `?month=`, optionally `&category=<id>\|none` | `[Payment]` |
| `POST /api/payments` | `{amount, date, merchant?, note?, category_id?, source?, own_transfer?}` | 201 `{id, category_id}` |
| `PUT /api/payments/:id` | any subset of fields + `own_transfer?` | `{ok: true}` |
| `DELETE /api/payments/:id` | – | 204 |
| `GET /api/incomes` | `?month=` | `[Income]` |
| `POST`, `PUT`, `DELETE /api/incomes[/:id]` | `{amount, date, merchant?, note?, source?, own_transfer?}` | same as payments |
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
| `POST /api/statement/confirm` | `{save_id, source, items}` | `{matched, added}` |
| `GET /api/backup` | – | file Z1 |
| `POST /api/restore` | JSON Z1 | `{ok: true}` |

### 7.2 Errors

Every error has the shape `{ "error": "<message>", "code": "<CODE>" }`. Errors are thrown as `ValidationError` or `NotFound` and turned into a response in one place (`errorHandler`).

| Status | Codes |
|---|---|
| 400 | `BAD_REQUEST` (a malformed request: broken JSON, a body that cannot be read, an address that cannot be decoded, or a name that is too long) – "Invalid request." unless the rule gives another text, `INVALID_AMOUNT`, `INVALID_DATE`, `MONTH_REQUIRED`, `CATEGORY_EXISTS`, `NAME_EMPTY`, `CATEGORY_IN_USE`, `CATEGORY_NOT_FOUND`, `INVALID_ORDER`, `INVALID_RULE`, `UNKNOWN_STATEMENT`, `EMPTY_STATEMENT`, `INVALID_BACKUP` |
| 401 | `WRONG_PASSWORD`, `NOT_LOGGED_IN` |
| 404 | `NOT_FOUND` |
| 413 | `FILE_TOO_LARGE` |
| 415 | `BAD_REQUEST` (an unsupported encoding or charset of the body) |
| 429 | `TOO_MANY_ATTEMPTS` |
| 500 | `INTERNAL` – "Something went wrong on the server.", the error is written to the console |

### 7.3 A request's path through the server

1. The body is parsed (JSON, or raw bytes for the statement upload), with a size limit.
2. Public login routes, then `requireAuth`, then protected routes.
3. The controller validates input, calls a model or service and returns JSON.
4. Errors are caught by `errorHandler` (7.2).
5. An unknown `/api/*` address returns 404 `NOT_FOUND` as JSON (401 when logged out). Other paths serve the static frontend files.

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
- Month picker ‹ ›. The default is the current month if it has data or if there is no data at all, otherwise the last month with data before the current one. If there is data only in future months, the current month stays (SPEC 2.3).
- Month summary from `/api/overview`: spending, income, balance.
- The "Uncategorised only (N)" toggle.
- The payment list; the category is changed with a `<select>` right in the row. An own transfer without a category has ↔️, is greyed out and has no category picker.
- A collapsible income section (an own transfer is greyed out with ↔️ and "not counted as income") with "+ income" and a floating "+" for a new payment.

**Payment form:** Amount (`inputmode="decimal"`), Category, Merchant (`<datalist>` from `/api/merchants`), Note, Date, Paid with (💳 Card / account · Revolut · 💵 Cash), the switch "Own transfer". Buttons Delete (only when editing, with confirmation), Cancel, Save. 250 ms after typing the merchant, `/api/suggest` is called, but only if I haven't changed the category by hand and, when editing, only if the payment has no category yet (3.2). If nothing was suggested or picked, the form leaves `category_id` out; `null` is sent only when "Uncategorised" was picked by hand. Typing "own account" in the note turns "Own transfer" on. Turning it on always clears the category, and while it is on nothing is suggested; a category picked afterwards is kept (2.6). The switch in the rows of the statement check works the same way. The **income form** is the same without a category; Merchant is called From and Paid with is called Received to.

**Overview:** month picker, summary, categories with percentage and bar (expandable into a list of payments), a sentence about own transfers if there are any, and the "By month" table that scrolls sideways.

**Statement check**
- File picker (`.pdf`, `.csv`) with its own button "Choose file", because the browser writes its own one in the language of the phone, and a card with the difference between the statement and the app. When they match, "€0.00 ✓".
- Groups in `<details>`: Missing in the app (open, "Select all" / "Clear selection", a category and the "Own transfer" switch for each row), Is it this payment? (Yes / No; after No the row moves to Missing and the payment to In the app, not in the statement; without an answer it is not saved), Matched automatically (each pair has "Not this one", which does the same as No; a Revolut own transfer just disappears from the list, only its payment moves), In the app, not in the statement, Already reconciled.
- A sticky "Save changes" button. While saving, the button, the file picker and everything in the groups are disabled, so nothing can be changed that would not be saved. Only one save runs at a time in the whole app: if I leave the tab and come back before it ends, the screen shows "Saving…" and a file can be chosen only after it ends. After saving, the statement is compared again: the frontend keeps the file and uploads it once more.

**Settings:** categories (↑ ↓, Rename, Delete, add), rules (filter, list, add, ✕), account owner name (5.6), backup (download, restore with confirmation), Log out.

### 8.3 Look and feel

- Mobile first. On a computer the content is centred in a narrower column.
- Light and dark mode following the system (`prefers-color-scheme`).
- **Emoji on categories:** every default category name starts with an emoji (e.g. "🛒 Groceries", "☕ Eating out / Coffee"). It works as an icon in lists and in the Overview, so categories can be told apart at a glance even on a small screen. The emoji is part of the name (`format.emoji(k)` takes the emoji at the beginning, also a flag or 1️⃣ and also without a space after it, `format.withoutEmoji(k)` the rest; if the name does not start with an emoji, `emoji` returns 🏷️ and `withoutEmoji` the whole name; if there is nothing but the emoji, `withoutEmoji` returns the whole name, so a name is never empty), so no extra column or icon picker is needed.
- Formats: amount `€1,234.56`, month "November 2026", month in the table "Nov 26", date in a list "3 Nov".
- Server errors are shown as a short message (toast) with the text from the `error` field.

### 8.4 Installing on the phone and offline

- The manifest gives the app its name "Spendly", icons and the standalone look (no browser bar).
- The service worker caches only the app's static files. Requests to `/api/*` are **never** cached; data always comes from the server.
- **New version:** at start the server calculates a hash of all files in `public/` and puts it into `sw.js` in place of `__VERSION__`; it is the name of the cache. Any change of a file therefore creates a new cache without editing a version by hand. `sw.js` and `index.html` are sent with `Cache-Control: no-cache`. The new service worker activates right away (`skipWaiting`), deletes the old caches and its files are used the next time the app is opened.

## 9. When something goes wrong

| Situation | What the app does |
|---|---|
| No internet | The app opens from the cache but shows a message that it can't reach the server. Logging offline is out of scope. |
| Login expired (401) | Shows the login screen. After logging in it returns to the same tab. |
| Invalid amount or date | The form stays open and shows the message from the server. |
| Deleting a category in use | Message "This category has N payments. Move them to another category first.", nothing is deleted. |
| Unknown or empty statement | Message `UNKNOWN_STATEMENT` / `EMPTY_STATEMENT`, nothing is saved. |
| Statement larger than 20 MB | Message "The file is too large (max 20 MB)." |
| Server error during "Save changes" | The transaction is rolled back, nothing is saved. The selection in the check stays, so it can be tried again. |
| No answer to "Save changes" (connection lost) | It is not known whether the server saved it, so the changes are not sent again. The statement is compared again; what was saved is in Already reconciled. |
| The browser sends "Save changes" twice by itself | The server recognises the same `save_id` and saves it only once (C13). |
| Double tap on Save in a form | The button is disabled until the server answers. |
| Broken backup file | "This is not a backup from this app.", data stays as it was. |
| Payment deleted in another window | The edit returns 404 and the app reloads the list. |
| Two edits of the same payment | The last one wins. |

## 10. Project files

```
server.js                    # reads env, calls createApp(), listen()
src/
  app.js                     # createApp({dbPath, password, secure, seedDemo, now})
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
test/                        # node:test, helpers.js, fixtures/revolut.txt (made-up statement)
deploy/Caddyfile
.claude/                     # skills/implement/SKILL.md, agents/implementer.md, agents/verifier.md
Dockerfile  docker-compose.yml  .dockerignore  .env.example  .gitignore  README.md
```

## 11. Running and deployment

### 11.1 Environment variables

They are in `.env`, which is not committed. `server.js` loads it with `process.loadEnvFile()` if the file exists; in Docker it is passed by `env_file` in `docker-compose.yml`. The repository has the template `.env.example`.

| Variable | Meaning | Default |
|---|---|---|
| `APP_PASSWORD` | the app password | required in production, otherwise `demo` |
| `PORT` | server port | `3000` |
| `HOST` | address the server listens on; the Dockerfile sets `0.0.0.0` | `127.0.0.1` |
| `DATA_DIR` | folder with `spendly.db` | `./data` |
| `SEED_DEMO` | `1` = demo data on an empty database; `npm run dev` turns it on with the `--demo` argument | `0` |
| `DOMAIN` | the app's domain; read by Caddy, not by the app; set only on the server | – |
| `NODE_ENV` | `production` turns on the `Secure` cookie and the required password | – |

### 11.2 Locally

```
npm ci
npm run dev
```

The app runs at http://localhost:3000 with demo data, password `demo`. Until step 9, when `seed/demo.json` is created, it starts with the default categories only. The demo data (`seed/demo.json`) is made up: merchants like Billa, Lidl, Shell and the account owner "Jane Novak". `npm run demo` regenerates it, always the same. My own data gets into the app by restoring a backup in Settings, never through the repository.

### 11.3 On the server

- The app runs in a **Docker** container (`Dockerfile`, `docker-compose.yml`). The database lives in a Docker volume, so it survives updates (7.3).
- Inside the container the app listens on `0.0.0.0:3000`. Compose publishes the port only for the server itself (`127.0.0.1:3000:3000`), so the app cannot be reached from the internet without HTTPS.
- The **reverse proxy** is Caddy installed directly on the server as a system service; it is not in `docker-compose.yml`. It uses `deploy/Caddyfile`, which takes the domain from `{$DOMAIN}` in Caddy's own environment, forwards requests to `127.0.0.1:3000`, and gets the certificate and redirects HTTP to HTTPS by itself (7.3).
- The domain is set only on the server (`DOMAIN`), not in the repository.
- **Update:** pull the new version and rebuild the container (`docker compose up -d --build`). Data and the login stay.
- **Backup of the database file:** copy it out of the volume; the in-app backup (Settings) also works.

## 12. Verification

### 12.1 How I test

1. **Automatically (A):** `npm test`. Unit tests for `lib/`, the parsers, matching, the overview and `format.js`. API tests with `fetch` against the app started on a random port. The database is in memory (`:memory:`) or a temporary file in `os.tmpdir()`, never `./data`. `test/helpers.js` starts the app on port 0, logs in and returns a `fetch` with the cookie.
2. **Manually (M):** the checklist in 12.4 for things not tested automatically: how the screens look, installing on the phone, deployment.

Tests create their own data. Statement texts are made up and imitate the text of a PDF statement (merchants Billa, Lidl). No test uses a real statement.

### 12.2 Commands (agents use exactly these, from the repository root)

| Purpose | Command | What it runs |
|---|---|---|
| install | `npm ci` | – |
| tests | `npm test` | `node --test` |
| syntax check | `npm run lint` | `node scripts/check.js` |
| run locally | `npm run dev` | `node --watch server.js --demo` |
| run on the server | `npm start` | `node server.js` |
| demo data | `npm run demo` | `node scripts/gen-demo.js` |

The scripts set no environment variables (`SEED_DEMO=1 node …` does not work on Windows). With `NODE_ENV=production` the `--demo` argument is ignored.

The scripts are defined in `package.json` in step 1. Both agents in the pipeline MUST run `npm run lint` and `npm test` before reporting.

### 12.3 SPEC features and how they are verified

**Login**

| Feature | What I check | A / M |
|---|---|---|
| 1.1 | Wrong password 401 "Wrong password."; correct 200 and `Set-Cookie` contains `HttpOnly` and `SameSite=Lax`; every protected route without a cookie = 401; an unknown `/api/x` = 401 without a cookie and 404 `NOT_FOUND` with it. | A |
| 1.2 | Login → a new `createApp` instance over the same DB file → `/api/me` with the cookie = `true`; a cookie with `exp` in the past = `false`; a new instance with a different password = `false`. | A |
| 1.3 | Logout → the login cookie is cleared. | A |
| 1.4 | 5× wrong password → 6th attempt with the correct password = 429; 61 seconds after the fifth one (with a simulated clock) it works, even if there were more attempts in between. | A |

**Payments and income**

| Feature | What I check | A / M |
|---|---|---|
| 2.1 | `"12,5"`→1250, `"12.50"`→1250, `-3`→300, `"1 234,56"`→123456; `0`, `""`, `"abc"`, `"1.234"` → error; `2026-02-30` error. Rule `billa` → "BILLA 123" without a category gets Groceries; note "Transfer to OWN account" → `own_transfer=true`, and with the merchant "Billa" `category_id` stays `null`; the same note with `own_transfer: false` → `false`; `category_id: null` with the merchant "Billa" stays `null`. | A |
| 2.1–2.6 (UI) | Form, switching months, empty states, "+", greyed-out own transfer. | M |
| 2.2 | PUT changes the amount and the date (also to another month); DELETE → not in the list or the overview; non-existent id 404; changing the amount, date or `source` of a reconciled payment → `reconciled=false`, changing the note keeps it; `own_transfer: true` without a category clears the category, with a category keeps it. | A |
| 2.3 | Sorting `date DESC, id DESC`; without a month 400. | A |
| 2.4 | `category=none` leaves out own transfers. | A |
| 2.5 | Income CRUD including `source`; own-transfer income doesn't count in `income`. | A |
| 2.6, 8.1 | Own transfer without a category → `own_transfers`; with a category → `spending`. | A |

**Categories**

| Feature | What I check | A / M |
|---|---|---|
| 3.1 | Duplicate 400; renaming doesn't change payments' `category_id`; deleting a used one 400 with the count; reordering, and an invalid permutation 400. | A |
| 3.2 | Longest pattern wins; a pattern of 5 characters matches as a prefix, one of 4 does not; "Kaufland Žilina" matches `kaufland zilina`; nothing matches → `null`. | A |
| 3.3 | Category change → the rule exists; adding a payment with a picked category → the next one with the same merchant gets it; picking what `suggest` already returns, or an own transfer → no new rule. `deriveFromHistory`: 3× "Billa x" → rule `billa`; "Lidl" with two categories → rule for the whole merchant with the most frequent one. | A |
| 3.4 | An existing pattern is overwritten; empty pattern 400. | A |
| 3.5 | Category change in a row → the summary is recalculated. | M |

**Monthly overview**

| Feature | What I check | A / M |
|---|---|---|
| 4.1–4.4 | Invariant O2 for every month; 3 × €0.10 = exactly 30 c; a month without payments has 0 everywhere; `balance`, `totals`, `share` (spending 1000 + 2000 → 33.3 and 66.7) and `uncategorised`. | A |
| 4.x (UI) | Percentages, bars, expanding, table, the own-transfer sentence. | M |

**Statement check**

| Feature | What I check | A / M |
|---|---|---|
| 5.1 | CSV: both date formats, tab and `;`, skipping the header, `-12,50` → -1250, a `;` inside quotes, „Železiarstvo“ in UTF-8 and in Windows-1250. A text with two tables → the transactions of both. PDF: `parseRevolut` on `test/fixtures/revolut.txt` returns the table in V5; a changed balance in it → 400; a transaction of `0,00€` is not returned and does not break the check; a text without „Výpis transakcií“ → 400; random bytes with a .pdf extension → 400. Uploading a CSV changes neither the number of entries nor `reconciled`. | A |
| 5.2 | Match (±4 days with a similar merchant, ±1 day with a different one), the same amount 3 days apart with a different merchant → possible, rows from 1 Nov and 3 Nov with one candidate from 3 Nov → the second row gets it, the same result with the rows in reverse order, possible match (amount +€1), already reconciled, missing (with a suggested category; a possible match has one too), extra; of two candidates with equally similar merchants the closer date wins; both examples from C4; with the period 1–30 Nov and the first row on 5 Nov, a payment from 2 Nov is in `extra`; a reconciled payment missing in the statement is in `extra`; one entry is never matched twice. `similarity` returns the values from the table in X2; a possible match at exactly 0.5 is offered, below 0.5 it is missing. | A |
| 5.3 | Confirm → `{matched, added}` and ✓ in the DB; a row added with `own_transfer: true` is an own transfer; a picked category creates a rule; a row with `amount_c: -1250` is saved as 1250, not 125000; a payment with a category matched with an own-transfer row loses the category; invalid row → 400 and nothing changed. The same request sent twice, also both at once → the same answer and the rows are added only once; after a 400 the same `save_id` with corrected items is saved; a new `save_id` with the same items adds them again; a missing or invalid `save_id` → 400. | A |
| 5.4 | A: `statementTotal_c`, `appTotal_c` and `difference_c` by C8; a payment dated 2 days before `from` and matched is counted; after confirming everything with no extra entries `difference_c = 0`, checked also on 1000 randomly generated statements (a fixed seed, so the test is always the same), where after uploading again every row is `already`. M: difference card, "€0.00 ✓". | A + M |
| 5.5 | Upload CSV → confirm → upload again → everything `already`, no `missing`. The same with a new unreconciled payment of the same amount added 2 days after a reconciled one: it stays unchanged. | A |
| 5.6 | The fixture with the setting `jane novak` or `Novák Jane` → 3 own transfers; with an empty name only „Dobitie“. A Revolut own transfer marked in the app and missing in the statement is neither in `extra` nor in `appTotal_c`; one in the statement and missing in the app is not returned; one logged in the app without the mark is matched and gets `own_transfer = true` after confirming. CSV "Prevod Revolut Jane Novak" → own transfer; with an empty name not. No name is hard-coded (checked in review). | A |

**Backup**

| Feature | What I check | A / M |
|---|---|---|
| 6.1 | The backup doesn't contain `secret`; header with the file name. | A |
| 6.2 | Backup → changes → restore → `/api/overview` equals the state before the changes; `{version: 2}` → 400; an invalid payment in the middle → 400 and the number of payments is unchanged; an `amount_c` of `2.6` or a `source` of `paypal` → 400 `INVALID_BACKUP`; the order of payments, ✓ and own transfers are the same after restoring | A |

**App on the phone and on the server**

| Feature | What I check | A / M |
|---|---|---|
| 7.2 | `/sw.js` contains no `__VERSION__`, has `Cache-Control: no-cache`, and its hash changes when a file in `public/` changes. | A |
| 7.1–7.2 | DevTools → Application → Manifest "Installable"; an offline reload opens the app; `/api/*` is not in Cache Storage. | M |
| 7.3 | A: `NODE_ENV=production` without `APP_PASSWORD` → the process exits with a code ≠ 0. M: `curl -I http://<domain>` → 301/308; `docker compose up -d --build` → data and the login remain. | A + M |

**Shared rules**

| Feature | What I check | A / M |
|---|---|---|
| 9.1 | €0.10 + €0.20 = 30 c; no column in the schema is `REAL`. | A |

Frontend (`format.js`): `eur(123456)` = `"€1,234.56"`, `monthName('2026-11')` = `"November 2026"`, `shiftMonth('2026-12', 1)` = `'2027-01'`, `monthShort('2026-11')` = `"Nov 26"`, `emoji('🛒 Groceries')` = `"🛒"`, `emoji('Rent')` = `"🏷️"`, `withoutEmoji('Rent')` = `"Rent"`, `withoutEmoji('🍕Pizza')` = `"Pizza"`, `emoji('🇸🇰 Trips')` = `"🇸🇰"`, `emoji('Rent🏠 x')` = `"🏷️"`, `withoutEmoji('🍕')` = `"🍕"`.

### 12.4 Manual checklist

For the things marked M in 12.3. Run it on the demo data at a width of 360 px and once on a computer. The agents do not tick these items: the implementer lists them in its report under Open questions, the verifier does not fail a step because of them, and I go through them by hand before merging. A UI step is done when every item of its part is true.

**Login** (step 10)

- [ ] A wrong password shows "Wrong password."; the correct one opens Payments. (1.1)
- [ ] The bottom bar and ⚙️ switch between the screens; the ones not built yet are empty. (7.1)

**Payments** (step 11)

- [ ] "+" opens "New payment" with the cursor in Amount, today's date and Card / account selected. (2.1)
- [ ] Typing "Billa" as the merchant fills in 🛒 Groceries; a category picked by hand is not overwritten. (3.2)
- [ ] Turning "Own transfer" on clears the category; a category picked afterwards stays. (2.6)
- [ ] Changing the merchant of a saved payment does not change its category; picking "Uncategorised" by hand is kept after saving. (3.2)
- [ ] With the note "own account" no category is suggested; the saved payment is greyed out with ↔️ and "not counted as spending". (2.6)
- [ ] The "Own transfer" switch can be turned on and off when adding and editing a payment and an income; the totals change. (2.6)
- [ ] After adding a payment with a new merchant and a picked category, the next one with that merchant suggests it. (3.3)
- [ ] Amount `0` keeps the form open and shows "Amount must be a positive number." (2.1)
- [ ] Saving a payment dated last month shows "Payment added" and switches the list to that month. (2.1)
- [ ] Editing shows "Saved"; deleting asks "Delete this payment?" and the summary changes. (2.2)
- [ ] ‹ › switch months; an empty month shows "No payments this month yet. Add one with the + button." (2.3)
- [ ] "Uncategorised only" shows the right count; picking a category in a row changes the count and the summary without a reload. (2.4, 3.5)
- [ ] Income can be added, edited and deleted in "Income this month (N)", including the account in "Received to". (2.5)

**Overview** (step 12)

- [ ] The summary shows the same numbers as Payments for the same month. (4.1)
- [ ] Categories go from the largest, with a percentage to one decimal place and a bar; "Uncategorised" is last. (4.2)
- [ ] Tapping a category expands its payments and their sum equals the category amount; another tap collapses them. (4.3)
- [ ] A month with own transfers shows the sentence about them; an empty month shows "No spending this month." (4.2)
- [ ] The "By month" table scrolls sideways at 360 px, the page itself does not; a zero shows "–" and months are written "Nov 26". (4.4)

**Statement check** (step 13)

- [ ] Uploading a CSV shows the difference card, the counts and all five groups. (5.2, 5.4)
- [ ] Leaving without "Save changes" changes nothing in Payments. (5.1)
- [ ] "No" in "Is it this payment?" and "Not this one" in "Matched automatically" moves the row to "Missing in the app" and the payment to "In the app, not in the statement". (5.2)
- [ ] "Select all" and "Clear selection" work and a category can be chosen for each row. (5.2)
- [ ] After "Save changes", "Done: X matched, Y added" is shown and the statement is compared again. (5.3)
- [ ] With the network switched off in DevTools right after tapping "Save changes", nothing is added twice after reconnecting. (5.3)
- [ ] With everything resolved the card shows "€0.00 ✓" in green. (5.4)
- [ ] My own real Revolut PDF gives the same number of transactions and the same total as the statement itself. The file stays out of the repository. (5.1)

**Settings** (step 14)

- [ ] A category can be added, renamed, moved with ↑ ↓ and deleted; the new order appears in the category pickers and in the Overview; a category without an emoji has the icon 🏷️. (3.1)
- [ ] Rules can be searched by merchant and by category, added and deleted. (3.4)
- [ ] The account owner name stays after a reload. (5.6)
- [ ] The backup downloads; restoring asks for confirmation and then shows "Data restored". (6.1, 6.2)
- [ ] "Log out" shows the login screen, also after opening `#overview` directly. (1.3)

**Phone and server** (step 15)

- [ ] The app installs on the home screen as "Spendly" with an icon and opens without the browser bar. (7.1)
- [ ] Light and dark mode follow the phone. (7.1)
- [ ] An offline reload opens the app and shows that it can't reach the server; Cache Storage contains no `/api/*`. (7.2)
- [ ] After an update on the server, the new version appears at the latest on the second opening. (7.2)
- [ ] `http://` redirects to `https://` with a valid certificate. (7.3)
- [ ] After `docker compose up -d --build` the data and the login remain. (7.3)

## 13. Step plan

Each step is **one run** of `/implement DESIGN.md <step>`. A run does only its own step, treats earlier steps as done, and all tests must stay green. After each run I read the report, go through the manual checklist of the step, if it has one, and commit. The next run needs a clean repository, because the verifier compares the changes with the last commit.

| Step | What gets built | Done when |
|---|---|---|
| 1. Skeleton | `package.json` (scripts from 12.2), `server.js`, `src/app.js`, `src/db/` (schema, `tx`), `src/lib/`, `errorHandler`, `scripts/check.js`, `.gitignore` | unit tests for `lib/` pass (M1–M3, X1–X3) |
| 2. Login | `middleware/auth.js`, `authController`, `routes.js` with `requireAuth`, `test/helpers.js` | tests 1.1–1.4 pass |
| 3. Categories and rules | models and controllers for categories, rules and settings, `services/categorize.js`, `db/seed.js` | tests 3.1, 3.2, 3.4 and the `deriveFromHistory` part of 3.3 pass; the tests put payments directly into the database |
| 4. Payments and income | models and controllers, merchants, suggestion and learning (P1–P6, R2) | tests 2.1–2.5 and the rest of 3.3 pass, except the checks that read the overview |
| 5. Overview | `services/overview.js` and endpoint | tests 2.6, 4.1–4.4, 9.1 and the overview checks of 2.2 and 2.5 pass |
| 6. Statement: CSV and comparing | `services/statement.js` with CSV only (V1, V3, V6; any other file → `UNKNOWN_STATEMENT`), `services/matching.js` (C1–C9), `POST /api/statement/upload` | tests 5.1 (CSV), 5.2 and 5.4 (A, without the check after confirming) pass |
| 7. Statement: confirming | `POST /api/statement/confirm` (C10–C13) | tests 5.3, 5.5 and 5.4 (A, after confirming) pass |
| 8. Statement: PDF | `pdf.js`, `pdfToText`, `parseRevolut` (V2, V4–V7) | tests 5.1 (PDF) and 5.6 pass |
| 9. Backup and demo | `services/backup.js` and controller, `scripts/gen-demo.js`, `seed/demo.json`, `SEED_DEMO` | tests 6.1 and 6.2 pass, `npm run dev` starts with demo data |
| 10. Frontend base and login | `index.html`, `style.css`, `main.js`, `api.js`, `state.js`, `format.js` (+ tests), `dom.js`, `views/login.js`, empty screens for the tabs | `format.js` tests pass, checklist 12.4 "Login" |
| 11. Payments UI | `views/payments.js`, all `components/` | checklist 12.4 "Payments" |
| 12. Overview UI | `views/overview.js` | checklist 12.4 "Overview" |
| 13. Statement check UI | `views/statement.js` | checklist 12.4 "Statement check" |
| 14. Settings UI | `views/settings.js` | checklist 12.4 "Settings" |
| 15. Phone and server | manifest, icons, `sw.js`, `Dockerfile`, `docker-compose.yml`, `deploy/Caddyfile`, `.env.example`, `.dockerignore`, README additions (running, deployment) | tests 7.2 and 7.3 (A) pass, checklist 12.4 "Phone and server" |

## 14. Risks

| # | Risk | What to do about it |
|---|---|---|
| RK1 | The built-in SQLite module of Node is relatively new. | At least Node 22.13, where it works without a flag (`pdf.js` needs it too); the Node version is pinned in the Dockerfile. |
| RK2 | The bank changes its PDF format and the parser reads it wrongly. | The balance check (V4) refuses it with a clear error; until the parser is fixed, Revolut payments can be added by hand; the parser is isolated in `statement.js`. |
| RK3 | There are no real PDF statements in the repository (personal data). | The layout in V4 was taken from a real statement; tests run on a made-up one with the same layout (V5), and I check a real one by hand (12.4). |
| RK4 | Another proxy may already run on ports 80/443 on the server. | Compose doesn't publish 80/443, the app listens only on `127.0.0.1:3000`, so a reverse proxy can be placed in front of it. |
| RK5 | The login attempt limit is in memory and a restart resets it. | Good enough for a single user. |
| RK6 | Matching may pair wrongly (same amount, different merchant). | A different merchant is matched automatically only with a date at most 1 day apart, any pair can be cancelled with "Not this one", and nothing is saved without "Save changes". |
| RK7 | One pipeline run over the whole document would be unreadable. | One run = one step (13). |
| RK8 | The Revolut layout was checked on one statement with one account. | Each table is checked separately (V4); a statement that does not add up is refused, never read wrongly. |

There are no open technical questions at the moment. Also outside this version: database migrations (the schema is stable), TypeScript and automated browser tests.
