# Spendly

## What problem am I solving

My spending is spread across my bank account, Revolut and cash, so at the end of the month I don't know how much I spent and on what, and copying everything into a spreadsheet by hand is slow and full of mistakes.

## Who are my users

- **Me** – I want to log payments on my phone right at the checkout and once a month check them against my bank statement, also on a computer.

## How I want to solve it (MVP)

A mobile web app (PWA) where I log payments as they happen. The app sorts them into categories by itself and at the end of the month compares them with the bank statement.

```
Log a payment → app suggests a category → monthly overview → at the end of the month upload the statement → app matches the payments → add what's missing → difference €0.00
```

MVP features:

1. **Login** – a single password, my data is not public.
2. **Payments** – amount, date, merchant, note, category and source (card, Revolut, cash). Add, edit, delete.
3. **Income** – so I can see the balance of the month.
4. **Categories with emoji** – my own categories that I can add, rename, reorder and delete.
5. **Category suggestion** – the app suggests a category based on the merchant and learns from my corrections.
6. **Own transfers** – topping up Revolut from my own account doesn't count as spending.
7. **Monthly overview** – spending, income, balance, totals per category and a category × month table.
8. **Statement check** – I upload a statement (PDF from Revolut, or a simple CSV), the app matches it with my entries even when the date is a few days off, shows what's missing, and changes nothing until I confirm.
9. **Backup** – download all data to a file and restore from a backup.
10. **App on the phone** – can be added to the home screen; the interface is in English and amounts are in euros.

Detailed rules are in SPEC.md.

## What won't be in the MVP (non-goals) and why

| Not in the MVP | Why |
| --- | --- |
| **Multiple users and registration** | Only I use the app; one password is enough. |
| **Charts** | The monthly overview with a table answers the main question without them; they come after the first version. |
| **Direct connection to the bank** | Requires agreements with the bank; uploading a statement solves the same thing. |
| **Statements from banks other than Revolut** | Every bank has a different format, so this version reads only Revolut. Payments from another bank can be prepared by hand as a simple CSV. |
| **Multiple currencies** | All my accounts are in euros. |
| **Budgets and alerts** | First I need reliable data. |
| **Offline logging and a native app** | A PWA covers phone and computer with one codebase; syncing would be complicated. |
| **Excel export and notifications** | Not needed to solve the problem. |

## What device features does the app need

| Feature | What for |
| --- | --- |
| **Web browser** | The app runs as a web page on the phone and on a computer. |
| **Add to home screen (PWA)** | Opening the app from the phone's home screen like a regular app. |
| **File picker** | Uploading a bank statement and restoring a backup. |
| **Internet connection** | Data lives on the server, so I can see it from the phone and the computer. |

Not needed: GPS, camera, notifications, contacts.

## What technologies do I need

- **Node.js + Express** – server and API in an MVC architecture.
- **SQLite** – a database in a single file, no database server needed.
- **Plain HTML, CSS and JavaScript** – the app is small, no framework needed.
- **PWA (manifest and service worker)** – adding the app to the phone's home screen.
- **pdf.js** – reading PDF bank statements.
- **Docker + HTTPS** – deployment on a server with my own domain.
- **Development:** AI coding agents (Claude Code), Git and GitHub.

## Initiative, epics and user stories

### Initiative

**Keep track of my spending without copying it into a spreadsheet.** Make the monthly processing of my expenses take minutes instead of hours in a spreadsheet, and end each statement check knowing that the app matches my bank statement.

### Epic 1: Login

**User story 1.1:** As a user, I want to log in with a password, so that no one else can see my spending.

Tasks:
- Login on the server and a signed cookie
- Protect every API from logged-out requests
- Login screen

**User story 1.2:** As a user, I want to stay logged in for 90 days, so that I don't have to type the password for every payment.

Tasks:
- Cookie valid for 90 days
- Secret key stored in the database, so the login survives a server restart

**User story 1.3:** As a user, I want to log out, so that I can also use the app on someone else's computer.

Tasks:
- Log out button in Settings that clears the cookie

**User story 1.4:** As a user, I want the password not to be guessable forever, so that my data stays safe.

Tasks:
- Limit of 5 attempts per minute per IP address

### Epic 2: Payments and income

**User story 2.1:** As a user, I want to add a payment quickly, so that I don't forget to log it.

Tasks:
- Payments table and API to add a payment
- Payment form with a numeric keyboard and today's date, which can be changed
- Store the amount in cents

**User story 2.2:** As a user, I want to edit or delete a payment, so that I can fix a mistake.

Tasks:
- API to edit and delete
- "Edit payment" form with a Delete button and confirmation

**User story 2.3:** As a user, I want to see the payments of a selected month, so that I know what I paid and when.

Tasks:
- List of the month's payments, newest first
- Month switching ‹ ›
- Month summary above the list

**User story 2.4:** As a user, I want to show only uncategorised payments, so that I can sort them quickly.

Tasks:
- "Uncategorised only" toggle with a count

**User story 2.5:** As a user, I want to log income, so that I can see the balance of the month.

Tasks:
- Income table and API
- Income section on the Payments screen and an income form

**User story 2.6:** As a user, I want a transfer to my own account not to count as spending, so that the totals are right.

Tasks:
- "Own transfer" switch in the payment and income form
- Leave own transfers out of the spending and income totals

### Epic 3: Categories

**User story 3.1:** As a user, I want to manage my own categories, so that they match what I really spend on.

Tasks:
- Categories table and 12 default categories with emoji
- Add, rename, reorder and delete in Settings

**User story 3.2:** As a user, I want the app to suggest a category based on the merchant, so that I don't have to pick it over and over.

Tasks:
- "Merchant → category" rules table
- Category suggestion while typing the merchant

**User story 3.3:** As a user, I want the app to learn from my corrections, so that the suggestion is right next time.

Tasks:
- Save a rule when I pick a category the app did not suggest
- Derive rules from existing payments

**User story 3.4:** As a user, I want to see and edit the rules, so that I can fix a wrong suggestion.

Tasks:
- Rules list with a filter, add and delete in Settings

**User story 3.5:** As a user, I want to change the category directly in the payment list, so that I don't have to open the form.

Tasks:
- Category picker in the payment row and recalculated summary

### Epic 4: Monthly overview

**User story 4.1:** As a user, I want to see the spending, income and balance of the month, so that I know where I stand.

Tasks:
- One overview calculation on the server for all screens
- Summary on the Overview screen

**User story 4.2:** As a user, I want to see how much I spent in each category, so that I see where my money goes.

Tasks:
- Categories with amount, percentage and bar

**User story 4.3:** As a user, I want to tap a category and see its payments, so that I know what the amount is made of.

Tasks:
- Expand a category into a list of payments

**User story 4.4:** As a user, I want a category × month table, so that I can compare months.

Tasks:
- "By month" table that scrolls sideways

### Epic 5: Statement check

**User story 5.1:** As a user, I want to upload a bank statement, so that the app finds payments I forgot to log.

Tasks:
- Read CSV statements and Revolut PDF statements
- Statement check screen with a file picker

**User story 5.2:** As a user, I want the app to match payments even when the date or amount is slightly different, so that I don't have to look for them by hand.

Tasks:
- Matching by amount, date and merchant
- Groups: matched, needs confirmation, missing, extra, already reconciled

**User story 5.3:** As a user, I want to add missing payments with one button, so that I don't have to retype them.

Tasks:
- Select rows and pick a category
- "Save changes" in a single transaction

**User story 5.4:** As a user, I want to see the difference between the statement and the app, so that I know when everything is in order.

Tasks:
- Difference card, "€0.00 ✓" when it matches

**User story 5.5:** As a user, I want reconciled payments not to be matched again in the next check, so that I can upload a statement more than once.

Tasks:
- ✓ mark on a reconciled payment
- "Already reconciled" group

**User story 5.6:** As a user, I want to set my name, so that the app recognises transfers between my own accounts.

Tasks:
- "Account owner name" field in Settings
- Recognise own transfers in the statement

### Epic 6: Backup

**User story 6.1:** As a user, I want to download a backup of all data, so that I don't lose it.

Tasks:
- Download the backup as a JSON file

**User story 6.2:** As a user, I want to restore data from a backup, so that I can bring it back or move it.

Tasks:
- Restore from a file with confirmation; on error nothing changes

### Epic 7: App on the phone and on the server

**User story 7.1:** As a user, I want to add the app to my phone's home screen, so that I open it like a regular app.

Tasks:
- Manifest and icons
- Layout for a 360 px wide screen, light and dark mode

**User story 7.2:** As a user, I want the app to open quickly even with a weak signal, so that I can log a payment right at the checkout.

Tasks:
- Service worker that stores the app's files, but never the data

**User story 7.3:** As a user, I want the app to run on the internet and keep my data through updates, so that I always have it at hand.

Tasks:
- Docker and docker-compose with data in a volume
- HTTPS through a reverse proxy
