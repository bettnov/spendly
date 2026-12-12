# Spendly – Specification

What the app must do. Background and user stories are in [project.md](project.md), the technical design in [DESIGN.md](DESIGN.md).

## Problem

My spending is spread across my bank account, Revolut and cash, so at the end of the month I don't know how much I spent and on what, and copying everything into a spreadsheet by hand is slow and full of mistakes.

## Users and roles

### User

- She is the only user of the app and the owner of all data. There is no registration and no other accounts.
- She logs in with a single password set in the server configuration.
- She adds, edits and deletes payments and income.
- She manages categories and the rules the app uses to suggest a category.
- She sees a monthly overview of spending, income and balance.
- She uploads bank statements, checks them against the payments in the app and confirms changes.
- She downloads a backup and restores data from a backup.

### Logged-out visitor

- Sees only the login screen.
- Gets no data, not even by calling the API directly or opening a direct link.

## Features

Texts in quotes are exact texts that must appear in the app.

### User

**1. Login**

- **1.1 The user can log in with a password.**
  - **Acceptance criteria:**
    - The correct password logs her in and shows the Payments screen.
    - A wrong password keeps her logged out and shows "Wrong password."
    - Without logging in, the app returns no data, not even through a direct API call; the only exception is checking whether she is logged in.
    - The login is remembered in a cookie that the page's JavaScript cannot read.

- **1.2 The user stays logged in for 90 days.**
  - **Acceptance criteria:**
    - After closing and reopening the app she is still logged in.
    - After a server restart or update she is still logged in.
    - 90 days after logging in she has to enter the password again.
    - After the password is changed in the server configuration, every device has to log in again.

- **1.3 The user can log out.**
  - **Acceptance criteria:**
    - The "Log out" button in Settings logs her out and shows the login screen.
    - After logging out the app returns no data until she logs in again, not even when a direct link is opened.

- **1.4 The password cannot be guessed endlessly.**
  - **Acceptance criteria:**
    - After 5 wrong attempts from one device within a minute, the next attempt shows "Too many attempts, try again in a minute.", even if the password is correct.
    - A minute after the fifth wrong attempt she can log in again. Attempts made during that minute do not make it longer.

**2. Payments and income**

- **2.1 The user can add a payment.**
  - **Acceptance criteria:**
    - The "+" button on the Payments screen opens the "New payment" form with the fields Amount (€), Category, Merchant / payee, Note, Date, Paid with (💳 Card / account, Revolut, 💵 Cash) and the switch "Own transfer" (2.6).
    - The cursor is in the Amount field right away and the phone shows a numeric keyboard.
    - The amount can be entered with a dot or a comma ("12.5", "12,50"). A negative amount is saved as positive.
    - An amount that is 0, empty, not a number or has more than 2 decimal places is not saved and "Amount must be a positive number." is shown. An amount over €10,000,000 is not saved and "Amount is too high (max €10,000,000)." is shown.
    - The default date is today, but it can be changed to any other day, also in the past (e.g. a payment from yesterday or last week). An invalid date (e.g. 30 February) is not saved and "Invalid date." is shown.
    - The Merchant field offers merchants already in the app, most frequent first.
    - The default source is Card / account.
    - If the note contains "own account" (ignoring case), the "Own transfer" switch turns on by itself; the user can turn it off.
    - After saving, "Payment added" is shown and the list switches to the month of the saved payment.
    - **Metric:** logging a payment on the phone, from tapping "+" to saving, takes less than 15 seconds.

- **2.2 The user can edit and delete a payment.**
  - **Acceptance criteria:**
    - Tapping a payment opens the "Edit payment" form with its data; after saving, "Saved" is shown.
    - The date can also be changed when editing. If it belongs to another month, the payment moves to that month, including in the totals.
    - The same amount and date rules apply when editing as when adding.
    - "Delete" asks for confirmation "Delete this payment?". After confirming, the payment disappears from the list and from all totals.

- **2.3 The user sees the payments of the selected month.**
  - **Acceptance criteria:**
    - At the top is the month name in words ("November 2026") and arrows ‹ › to the previous and next month.
    - When the app opens, the current month is selected. If it has no data but the app has older data, the last month with data is selected.
    - Below the month are three numbers: Spending, Income and Balance; in a month without data they are €0.00. A balance ≥ 0 is green with "+", a negative one is red.
    - Payments are sorted newest first; with the same date, the most recently added first.
    - Each row shows the category icon, the merchant (or "No merchant"), a "Revolut" or "cash" label, ✓ for a reconciled payment, the date ("3 Nov"), the note, the amount and a category picker.
    - If the month has no payments, "No payments this month yet. Add one with the + button." is shown.

- **2.4 The user can show only uncategorised payments.**
  - **Acceptance criteria:**
    - The "Uncategorised only" toggle shows the number of uncategorised payments in brackets; own transfers are not counted.
    - If all payments are categorised, "Everything is categorised 🎉" is shown.

- **2.5 The user can add, edit and delete income.**
  - **Acceptance criteria:**
    - Below the payments is a collapsible section "Income this month (N)" with a "+ income" button.
    - The income form has the fields Amount (€), From, Note, Date, Received to (💳 Card / account, Revolut, 💵 Cash) and the switch "Own transfer"; the same rules as for payments apply.
    - The account in "Received to" decides which statement the income is compared with (5.2).
    - Deleting asks for confirmation "Delete this income?".

- **2.6 The user can mark a transfer to her own account.**
  - **Acceptance criteria:**
    - The payment form and the income form have the switch "Own transfer", both when adding and when editing. It is off by default.
    - Turning the switch on always clears the category, so the entry stops counting as spending right away. The user can then pick a category again if it should count (rule 8.1).
    - An own-transfer income is greyed out in the income list, with a ↔️ icon and the text "not counted as income".
    - An own transfer without a category is greyed out in the list, with a ↔️ icon and the text "not counted as spending".
    - How own transfers are counted follows rule 8.1.

**3. Categories**

- **3.1 The user can manage categories.**
  - **Acceptance criteria:**
    - Settings contain a list of categories with the buttons ↑, ↓, "Rename" and "Delete" and a field to add a new category.
    - An empty name is not saved and "Name is empty." is shown. A name that already exists is not saved and "You already have this category." is shown. A name longer than 60 characters is not saved and "Name is too long (max 60 characters)." is shown.
    - After renaming, all payments and rules of the category show the new name.
    - A category with payments cannot be deleted; "This category has N payments. Move them to another category first." is shown (with one payment "This category has 1 payment. Move it to another category first.").
    - The category order applies to every category picker and to the Overview.
    - A new installation has 12 default categories.
    - A category whose name does not start with an emoji is shown with the icon 🏷️.

- **3.2 The app suggests a category based on the merchant.**
  - **Acceptance criteria:**
    - The merchant is compared ignoring diacritics and case. For example, the rule `billa → 🛒 Groceries` suggests "🛒 Groceries" for "BILLA s.r.o. 123".
    - If more rules match, the longest one is used.
    - In the form the category is filled in shortly after the merchant is typed, but only if the user hasn't picked one by hand. When editing a payment that already has a category, changing the merchant does not change the category.
    - A payment added with a merchant and without a category is saved with the suggested category, unless the user picked "Uncategorised" by hand. An own transfer never gets a category by itself, only when the user picks one; otherwise it would count as spending (rule 8.1).
    - If no rule matches, the category stays empty.

- **3.3 The app learns from category corrections.**
  - **Acceptance criteria:**
    - Picking a category for a payment that has a merchant creates or overwrites the rule for that merchant. This applies when adding a payment, when changing its category and when adding a missing payment from a statement.
    - If the app already suggests the picked category for that merchant, no new rule is created. Own transfers create no rules.
    - The next payment with the same merchant gets the new category.

- **3.4 The user can manage "merchant → category" rules.**
  - **Acceptance criteria:**
    - Settings contain the section "Merchant → category rules" with the list of rules, a "Search rules…" field (searches both merchant and category), adding a rule and an ✕ button to delete.
    - Adding a rule for a merchant that already has one overwrites its category.
    - An empty merchant is not saved and "Fill in both the merchant and the category." is shown.

- **3.5 The user can change the category directly in the payment list.**
  - **Acceptance criteria:**
    - Picking a category in a payment row saves the change immediately; 3.3 applies as well.
    - The month summary and the number of uncategorised payments are recalculated without reloading the page.

**4. Monthly overview**

- **4.1 The user sees the month summary.**
  - **Acceptance criteria:**
    - The Overview screen has the same month picker and summary as the Payments screen and the numbers are the same on both.

- **4.2 The user sees spending by category.**
  - **Acceptance criteria:**
    - Categories with a non-zero amount are sorted from the largest. Each shows its icon, name, share of the month's spending to one decimal place ("23.4%"), the amount and a bar proportional to the largest category.
    - Uncategorised payments are in the last row "Uncategorised".
    - If the month has no spending, "No spending this month." is shown.
    - If there were own transfers in the month, below the list is "Own transfers (e.g. to Revolut) this month: €X. They are not counted as spending."

- **4.3 The user sees the payments of one category.**
  - **Acceptance criteria:**
    - Tapping a category expands its payments in the month (date, merchant, amount); another tap collapses them.
    - The sum of the expanded payments equals the category amount.

- **4.4 The user sees a table by month.**
  - **Acceptance criteria:**
    - The rows are: each category, "Uncategorised", "Total spending", "Income" and "Balance". The columns are: each month with data (short name with the year, e.g. "Nov 26") and "Total".
    - A cell with a zero amount shows "–".
    - In every column: sum of categories + "Uncategorised" = "Total spending".
    - On the phone the table scrolls sideways.

**5. Statement check**

- **5.1 The user can upload a bank statement.**
  - **Acceptance criteria:**
    - The only bank statement supported in this version is the PDF from Revolut (in Slovak). Statements from other banks are not supported.
    - Payments can also be uploaded as a CSV in the app's own format, with the columns `date;amount;description` (separator `;` or tab, date `YYYY-MM-DD` or `D.M.YYYY`, negative amount = spending). Invalid CSV rows are skipped.
    - Slovak letters in a CSV are read correctly in both usual encodings (UTF-8 and Windows-1250).
    - A PDF whose balances or total do not add up is refused with the same message as an unknown one; wrong numbers are never shown.
    - Any other PDF shows "I don't recognise this statement. Supported are Revolut (PDF), or CSV with the columns date;amount;description."
    - A statement without payments shows "No payments found in the statement."
    - A file larger than 20 MB is not uploaded and "The file is too large (max 20 MB)." is shown.
    - Uploading a statement changes nothing until the user presses "Save changes".

- **5.2 The app matches the statement with the payments in the app.**
  - **Acceptance criteria:**
    - The groups are tried in this order: already reconciled, matched automatically, to confirm, missing.
    - **Already reconciled:** rows that were reconciled before (the same source, amount and date). They are looked up first, so a new payment with the same amount never takes their place.
    - **Matched automatically:** an unreconciled entry in the app with the same source, the same amount and a date at most 4 days from the statement row. If the merchants are different, the date may differ by at most 1 day. With several options, similar merchants are paired first, then the closest dates; the order of rows in the statement does not matter. The button "Not this one" cancels a pair.
    - **Is it this payment?** (the user confirms Yes or No): either the amount is the same and the date differs by 2 to 4 days, but the merchants are different; or the amount differs by at most €2 or 30 % of the statement amount (whichever is more), the date by at most 3 days, and the merchant is similar (at least half of the words of the shorter name match; the start of a word counts too, e.g. "Decath" and "Decathlon") or missing in the app.
    - After "No" or "Not this one" the statement row moves to "Missing in the app" and the payment to "In the app, not in the statement". A question without an answer is not saved.
    - **Missing in the app:** a statement row without a matching entry. Spending has the suggested category pre-filled and can be ticked; "Select all" and "Clear selection" buttons are available. Each row has the switch "Own transfer", already on if the app recognised the transfer (5.6).
    - **In the app, not in the statement:** all entries from the statement period that were not matched, also those reconciled earlier, with the explanation "It is in the app but not in the statement. Maybe it hasn't been booked yet, or the amount was entered differently."
    - The statement period is the one printed on the Revolut statement; for a CSV it is from the earliest to the latest date in it.
    - So the date in the app does not have to match the statement exactly (the bank often books a payment a day or two later); the app still matches it.
    - One entry in the app is matched with at most one statement row.

- **5.3 The user can save the result of the check.**
  - **Acceptance criteria:**
    - After pressing "Save changes", matched and confirmed entries take the amount, date and merchant from the statement (a different previous merchant is moved to the note) and get ✓.
    - Ticked missing rows are added with the chosen category, the own transfer mark and ✓.
    - Then "Done: X matched, Y added" is shown and the statement is compared again.
    - If saving fails, nothing changes, not even partly.
    - Saving twice adds nothing twice: the button is disabled while saving, and if the connection drops before the answer arrives, the app compares the statement again instead of sending the changes again.

- **5.4 The user sees the difference between the statement and the app.**
  - **Acceptance criteria:**
    - The card shows "Spending in the statement", "Payments in the app" and "Difference". With zero difference it shows "€0.00 ✓" in green.
    - "Payments in the app" counts the payments from the same source that are paired with a statement row, even if their date is a few days outside the statement period, and the unpaired ones dated in the statement period. Income is not part of any of the three numbers.
    - Below it are the counts: matched, to confirm, missing in the app, already reconciled.
    - **Metric:** the statement check for one month (upload, confirm, save) takes less than 15 minutes and ends with a difference of €0.00.

- **5.5 Reconciled payments are not matched again in the next check.**
  - **Acceptance criteria:**
    - When the same statement is uploaded again after saving, all added and confirmed rows are in "Already reconciled" and none of them is in "Missing in the app".
    - This also holds when a new payment with the same amount and a close date was added in the meantime; the new payment does not change.
    - Changing the amount, the date or the account of a reconciled entry removes its ✓, so it is compared again in the next check.

- **5.6 The app recognises transfers between own accounts.**
  - **Acceptance criteria:**
    - Settings have the field "Account owner name".
    - In a CSV from the bank, a transfer whose description contains "Revolut" and this name, and in Revolut a top-up ("Dobitie…") or a transfer from or to this name ("Platba od <name>", "Prevod od príjemcu <name>", "Prevod príjemcovi <name>"), are marked as own transfers. A Revolut own transfer that is not in the app is not offered as missing, because it is already logged on the side of the bank; one that is in the app is matched like any other entry.
    - A transfer the app does not recognise (e.g. a card top-up without the name) can be marked with the "Own transfer" switch.
    - If the statement shows that a logged payment is an own transfer, the payment is marked and loses its category, so it stops counting as spending.
    - The name is not hard-coded in the app.

**6. Backup**

- **6.1 The user can download a backup.**
  - **Acceptance criteria:**
    - "Download backup" in Settings downloads the file `spendly-backup-YYYY-MM-DD.json` with categories, payments, income, rules and the account owner name.
    - The backup contains neither the password nor the login secret key.

- **6.2 The user can restore data from a backup.**
  - **Acceptance criteria:**
    - Before restoring, the app shows the warning "Restoring will replace all current data in the app. Continue?".
    - After restoring, all totals in the Overview are the same as at the time of the backup and "Data restored" is shown.
    - Any other file shows "This is not a backup from this app." and the data does not change.
    - An error in the middle of restoring changes nothing.
    - After restoring, the user stays logged in.

**7. App on the phone and on the server**

- **7.1 The user can add the app to the phone's home screen.**
  - **Acceptance criteria:**
    - The app can be added to the home screen with the name "Spendly" and an icon; it opens without the browser bar.
    - At a width of 360 px everything is usable: the bottom bar Payments · Overview · Statement, ⚙️ Settings top right and "+" on the Payments screen.
    - The app adapts to the phone's light and dark mode.

- **7.2 The app opens quickly even with a weak signal.**
  - **Acceptance criteria:**
    - After the first visit, the app's files (HTML, CSS, JS, icons) load from the device's storage.
    - After the app is updated on the server, the new version is used at the latest the second time the app is opened.
    - Data is always loaded from the server, never stale from the device's storage.

- **7.3 The app runs on the internet and data is not lost.**
  - **Acceptance criteria:**
    - The app is available on its own domain over `https://` with a valid certificate; `http://` redirects to `https://`.
    - After the app is updated on the server, all data and the login remain.
    - The server does not start without a password set.

### Shared rules

**8. Spending, income and own transfers**

- **8.1 The app calculates the spending, income and balance of a month in one way.**
  - **Acceptance criteria:**
    - The month's spending is the sum of payments dated in that month, except own transfers without a category.
    - An own transfer (moving money between own accounts, e.g. topping up Revolut) does not count as spending while it has no category. If the user gives it a category, it counts.
    - The month's income is the sum of income dated in that month, except own transfers.
    - Balance = income − spending.
    - Money returned by a merchant (a refund) is income of the month in which it came; it does not lower the spending of the category.
    - The Payments and Overview screens show the same numbers.

**9. Amounts and dates**

- **9.1 The app calculates amounts exactly.**
  - **Acceptance criteria:**
    - All totals are exact to the cent; a €0.01 difference from rounding never appears.
    - Amounts are shown as `€1,234.56`, dates as `3 Nov 2026` (in lists `3 Nov`) and months as `November 2026` (in the table by month `Nov 26`).

## Constraints

**1. Technologies**

- The app will be built with Node.js, Express and an SQLite database; the frontend will be plain HTML, CSS and JavaScript.

**2. Platform and PWA**

- The app will be available in a web browser (current Chrome, Safari on iOS, Firefox).
- On supported devices it can be added to the home screen and used as a PWA.

**3. Supported screens**

- The interface will be designed mainly for phones and touch (from 360 px wide).
- The app will also be usable on a computer.

**4. Internet connection**

- Logging in, adding and reading data will require an internet connection.
- Offline only the app itself opens; offline logging will not be supported.

**5. Interface language and currency**

- The whole interface, including error messages, will be in English.
- All amounts will be in euros.

**6. Deployment and privacy**

- The app will run on a server on its own domain over HTTPS.
- The password will be set in the server configuration.
- Real bank data will not be in the repository; development data will be made up.

## Out of scope

- **Charts:** The monthly overview with a table answers the main question without charts; charts are the next step after the first version.
- **Multiple users and registration:** The app is used by one person with one password.
- **Changing the password in the app:** The password is changed in the server configuration.
- **Direct connection to the bank:** Bank data gets into the app only by uploading a statement.
- **Statements from other banks:** This version reads only Revolut statements. Statements from other banks, including Slovenská sporiteľňa, are not supported, neither as PDF nor as the bank's own CSV export; their payments can only be prepared by hand in the app's CSV format (5.1).
- **Multiple currencies:** All amounts are in euros.
- **Other interface languages:** The first version is in English only.
- **Budgets and alerts:** The app will not track spending limits or send alerts.
- **Offline logging:** Adding and editing data without internet will not be supported.
- **Native iOS and Android apps:** The first version is a web app with PWA support.
- **Excel export and notifications:** Not part of the first version.

## Decided questions

| Question | Decision |
|---|---|
| What if the amount differs when matching? | It goes to "Is it this payment?" and must be confirmed. After confirming, the amount from the statement applies, because that is what the bank booked. |
| Can a category with payments be deleted? | No, the payments must first be moved to another category, so that no payment loses its category by mistake. |
| What happens to payments when a category is renamed? | They are renamed with it, and so are the rules. |
| Where does the first data come from? | A new installation has only the default categories. Real data gets into the app by logging it, by the statement check or by restoring a backup. |
| How is an own transfer recognised in a statement? | By the account owner name from Settings, not by a name written in the code. What the app does not recognise, the user marks with the "Own transfer" switch. |
| How is a refund counted? | As income. Lowering the spending of a category would need a link to the original payment, which is not part of the first version. |
| Is the number of payments or categories limited? | No. Only the size of the uploaded statement is limited (20 MB). |
| How long does the login last? | 90 days, then the password must be entered again. |
| The statements are in Slovak. Does the app understand them? | Yes. The app's interface is in English, but it reads the Slovak PDF statement from Revolut. |

## Open questions

None at the moment.
