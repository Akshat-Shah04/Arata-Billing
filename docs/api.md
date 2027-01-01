# API reference

The server exposes a JSON API under `/api`. The React app is its only intended client, but it is plain HTTP and can be
used from scripts.

## Conventions

- **Base URL:** `http://localhost:4000/api` in development.
- **Authentication:** every route except `GET /api/health` and `POST /api/auth/login` needs
  `Authorization: Bearer <token>`. Tokens come from login and last 8 hours.
  The user is looked up on every request, so a deactivated user is locked out at once.
- **Computer:** in an edition with one administrator, every route except `/api/app`, `/api/health`, `/api/computers/ask`, `/api/desk` and `/api/attend` answers
  `403` with `"computer": true` unless the request comes from the main computer, or carries in `X-Device` the key of a computer allowed for billing. The login is included.
- **Roles:** `admin` and `staff`. Routes marked *admin* return `403` to staff.
- **Money** is always **integer paise** (1 rupee = 100 paise), in fields ending `_paise`.
  Example: ₹2,500.50 is `250050`.
- **Dates** are `YYYY-MM-DD`. Timestamps are ISO 8601.
- **Lists** are paged: `?page=1&limit=20` (limit 1 to 100, default 20) and return
  `{ "items": [...], "total": 57, "page": 1, "limit": 20 }`.
- **Errors** are `{ "error": "A sentence a person can act on" }`. Status codes:

| Status | Meaning |
|---|---|
| 400 | Validation failed (the message names the field and the rule) |
| 401 | Not logged in, token expired, or account deactivated |
| 403 | Admin access required |
| 404 | Not found |
| 409 | A unique value already exists (for example a username), or the work was changed by someone else since it was read |
| 413 | Upload too large (logo over 1 MB) |
| 415 | Wrong file type for an upload |
| 429 | Too many failed logins (10 per username and address per 15 minutes) |
| 500 | Unexpected server error (details are in the server log, never in the response) |

## Health

| Method and path | Description |
|---|---|
| `GET /api/health` | `{ "ok": true }`. No login needed. |

## Authentication

| Method and path | Body | Result |
|---|---|---|
| `POST /api/auth/login` | `{ "username", "password" }` | `{ "token", "user": { id, username, full_name, role } }` |
| `GET /api/auth/me` | | `{ "user": { ... } }` |

## Users (admin)

| Method and path | Body | Notes |
|---|---|---|
| `GET /api/users` | | `{ "items": [users] }` |
| `POST /api/users` | `username`, `password`, `full_name`, `role` (default `staff`) | 201. Username: 3-30 chars of `a-z 0-9 . _ -` (lower-cased). Password 8-100 chars. |
| `PATCH /api/users/:id` | any of `full_name`, `role`, `is_active`, `password` | You cannot deactivate or demote yourself. |

## Clients

| Method and path | Description |
|---|---|
| `GET /api/clients?q=&include_deleted=&page=&limit=` | Search name, phone and referred-by. Deleted clients are hidden unless `include_deleted=true`. |
| `GET /api/clients/:id` | One client. |
| `POST /api/clients` | Create (201). |
| `PUT /api/clients/:id` | Replace the editable fields. |
| `DELETE /api/clients/:id` | **Soft** delete (204). Bills are kept. |
| `POST /api/clients/:id/restore` | Undo a delete. |
| `PUT /api/clients/titles` | `{ items: [{ id, title, kind }] }`: Mr., Mrs., Ms., Dr. and the kind of firm for many clients at once. |
| `GET /api/clients/export.xlsx` | All clients in Excel (admin), with the headings the import reads. |

Client fields and limits: `name` (required, 150), `title` (`Mr.`, `Mrs.`, `Ms.` or `Dr.`, for a person), `kind` (`person`, `proprietorship`, `partnership`, `llp`, `company`, `huf`, `trust` or `firm`), `contacts` (owners and people to speak to: `{ name, title, relation, phone, may_be_told, is_main }`), `phone` (20), `email` (150, must look like an address), `address` (300),
`city` (100), `pan` (10, upper-cased), `gstin` (15, upper-cased), `referred_by` (150). Empty text is stored as `null`.
Responses also include `folder_name` (see [client folders](architecture.md#client-folders)), `is_deleted`, `created_at`, `updated_at`.

## Services

| Method and path | Description |
|---|---|
| `GET /api/services?include_inactive=` | Active services unless `include_inactive=true`. |
| `POST /api/services` | Create (201). |
| `PUT /api/services/:id` | Replace. Existing bills are not changed. `change_repeats: true` also gives repeat bills the new fee. |

Two services can't have the same name (`409`). Each answer has `was` (earlier fees with the day they ended), `docs` (the papers the work needs) and `repeats_other_fee` (repeat bills that still have another fee).

Fields: `name` (required, 150), `description` (500), `price_paise` (integer, 0 to 100,000,000,000), `is_active` (default `true`), `docs` (ids from `GET /api/doc-types`).

## Bills

| Method and path | Description |
|---|---|
| `GET /api/bills/financial-years` | `{ "items": [{ "fy_start": 2026, "label": "2026-27" }] }`: the years that have bills (newest first), always including the current one. |
| `GET /api/bills?q=&client_id=&fy=&page=&limit=` | Newest first. `q` matches the client name or bill number. `fy` is the **start year** of an Indian financial year (April to March): `fy=2025` means 1 Apr 2025 to 31 Mar 2026. |
| `GET /api/bills/:id` | The bill with `items`, client details, `fy_start`, and who created and last edited it. |
| `POST /api/bills` | Create (201). |
| `PUT /api/bills/:id` | Replace the client, date, notes and items. |

Body for create and replace:

```json
{
  "client_id": 12,
  "bill_date": "2026-11-05",
  "notes": "Optional, up to 1000 characters",
  "items": [
    {
      "service_id": 3,
      "description": "Statutory Audit",
      "details": "Optional text printed under the title, up to 500 characters",
      "quantity": 1,
      "unit_price_paise": 2500000
    }
  ]
}
```

- `bill_date` is optional (today when omitted). `service_id` and `details` are optional. `description` is 1 to 300
  characters; `quantity` is a whole number 1 to 100,000; `unit_price_paise` is 0 to 100,000,000,000.
- 1 to 100 items. The items may add up to at most 1,000,000,000,000 paise (₹100 crore), otherwise `400`.
- The client must exist and not be deleted (an existing bill may keep a client deleted since, but cannot be moved to one).
- **GST is a snapshot.** On create the current setting is read once and stored as `gst_rate_percent` and `gst_paise` on the bill.
  On replace the bill's own stored rate is used, never the current setting.
- `bill_no` is assigned on create (`INV-000001`, ...) and never changes.
- Totals are returned as `subtotal_paise`, `gst_paise`, `total_paise`, and each line has `line_total_paise`.

## Payments and receipts

| Method | Path | Notes |
| --- | --- | --- |
| POST | `/api/bills/:id/payments` | `{ amount_paise, tds_paise?, paid_on?, method, reference?, notes?, settle_rest?, settle_as?, discount_reason? }`. Returns the bill; the new payment carries its `receipt_no` |
| POST | `/api/payments/:id/void` | Admin. `{ reason }`. The payment and its receipt number are kept |
| GET | `/api/payments/:id/receipt` | The receipt: `receipt_no`, `paid_on`, `amount_paise`, `method`, `reference`, bill and client details, `reduced_paise` (credit notes and discounts up to the payment date), `received_before_paise`, `balance_after_paise`, `kind` (`full` or `part`), `voided_at` |
| GET | `/api/payments/:id/receipt.pdf` | The receipt as a PDF (`?inline=1` to view in the browser) |
| POST | `/api/payments/:id/receipt/email` | `{ to? }` (default: the client's email). Emails the PDF through the mail server in Settings. `400` when there is no address, `409` for a voided payment or when email is not set up |

- Receipt numbers run per financial year of `paid_on`, with no gaps: `RCT/2026-27/0001`, `RCT/2026-27/0002`, ...
- `GET /api/reports/fees` also returns `receipts` (every payment dated in the range, oldest first), `summary.collected_paise`
  and `summary.receipts`, `collected_paise` per month, and `last_paid_on` on each bill row. Bill lists return `last_paid_on`.

## Settings

| Method and path | Who | Description |
|---|---|---|
| `GET /api/settings` | any user | Firm, payment and GST settings, plus `has_logo` and `logo_version`. |
| `PUT /api/settings` | admin | Replaces **all** of the fields below (send the whole form). |
| `GET /api/settings/logo` | any user | The logo image. `404` if none. Needs the token, so fetch it with the header rather than an `<img src>`. |
| `PUT /api/settings/logo` | admin | The image as the **raw request body** with `Content-Type: image/png`, `image/jpeg` or `image/webp`. Up to 1 MB. |
| `DELETE /api/settings/logo` | admin | Removes the logo. |

Settings fields and limits: `org_name` (150), `org_address` (300), `org_gstin` (15, upper-cased), `bank_account_holder` (150),
`bank_name` (150), `bank_account_number` (30), `bank_ifsc` (15, upper-cased), `bank_branch` (150), `upi_id` (100),
`payment_instructions` (500), `sac_code` (4, 6 or 8 digits), `gst_enabled` (boolean, required; refused without `org_gstin`), `gst_rate_percent` (0 to 100, required).

The logo's real type is read from the file's first bytes, not the `Content-Type` header. SVG is refused because it can contain scripts.

## Client folders (admin)

| Method and path | Description |
|---|---|
| `GET /api/client-files/status` | `{ enabled, dir, lastError, lastSync }` |
| `POST /api/client-files/rebuild` | Rewrites every client's folder from the database. Returns the count and the status. |

## Example

```bash
# log in
TOKEN=$(curl -s -X POST http://localhost:4000/api/auth/login \
  -H 'Content-Type: application/json' \
  -d '{"username":"admin","password":"YOUR-PASSWORD"}' | node -pe 'JSON.parse(require("fs").readFileSync(0)).token')

# bills for financial year 2025-26 matching "patel"
curl -s "http://localhost:4000/api/bills?q=patel&fy=2025" -H "Authorization: Bearer $TOKEN"
```

The tables below complete the list. A test (`flows.test.ts`) fails when a function is added to the code but not here.

## This copy of the software

| Method and path | Description |
|---|---|
| `GET /api/app` | No login needed. Version, name and which parts this copy has. |
| `GET /api/app/mark` | No login needed. The firm's small mark. |

## Setup check (admin)

| Method and path | Description |
|---|---|
| `GET /api/setup` | Everything the software needs, with its state: done, missing, problem or skipped. |
| `POST /api/setup/check` | The same, after logging in to the mail server and making a backup. |
| `PUT /api/setup/skip` | `{ key, skipped }`: a step this firm does not need. |
| `GET /api/setup/places` | Drives and cloud folders that would do for the second backup copy. |

## Password and own account

| Method and path | Description |
|---|---|
| `POST /api/auth/forgot` | No login needed. Emails a reset link to an administrator; always answers the same. |
| `POST /api/auth/reset` | No login needed. Sets a new password with the link's token. |
| `GET /api/auth/account` | Your own name, email and username. |
| `PUT /api/auth/account` | Change them, or the password. Needs `current_password`. |

## Client groups

| Method and path | Description |
|---|---|
| `GET /api/client-groups` | All groups. |
| `GET /api/client-groups/:id` | One group with its clients. |
| `POST /api/client-groups` | Create (201). |
| `PUT /api/client-groups/:id` | Rename. |
| `DELETE /api/client-groups/:id` | Delete the group; its clients stay. |

## Bills: totals, history, cancelling, PDF

| Method and path | Description |
|---|---|
| `GET /api/bills/summary` | Billed, received, to collect and overdue. `?fy=&group_id=` |
| `GET /api/bills/:id/history` | Every change to the bill. |
| `POST /api/bills/:id/client-details` | Puts the client's present name, address, PAN and GSTIN on the bill. Until then a bill keeps those it was made with (`client_changed` says when they differ). |
| `POST /api/bills/:id/cancel` | *Admin.* `{ reason }`. Only a bill with nothing recorded against it. |
| `GET /api/bills/:id/pdf` | The bill as a PDF. |

## Payments, discounts, receipts

| Method and path | Description |
|---|---|
| `POST /api/bills/:id/payments` | Record a payment (201). `settle_rest` settles what is left. |
| `POST /api/bills/:id/discounts` | Give a discount (201). |
| `POST /api/bills/:id/settle` | Settle the rest by credit note or discount. |
| `POST /api/payments/:id/void` | *Admin.* `{ reason }`. The amount is due again. |
| `POST /api/discounts/:id/void` | *Admin.* `{ reason }`. |
| `GET /api/payments/:id/receipt` | The receipt's details. |
| `GET /api/payments/:id/receipt.pdf` | The receipt as a PDF. |
| `POST /api/payments/:id/receipt/email` | Email it to the client, or to `{ to }`. |

## Credit notes

| Method and path | Description |
|---|---|
| `POST /api/bills/:id/credit-notes` | *Admin.* Issue one (201). Lines may carry `fy_start`. |
| `GET /api/credit-notes/:id` | One credit note. |
| `GET /api/credit-notes/:id/pdf` | As a PDF. |

## Reminders

| Method and path | Description |
|---|---|
| `GET /api/reminders` | Who owes money, and how many days overdue. Also feeds the count in the menu. |
| `POST /api/reminders/draft` | The message for some of a client's bills. |
| `POST /api/reminders/email` | Send it by email. |
| `POST /api/reminders/whatsapp` | Note that it was opened in WhatsApp. |
| `GET /api/reminders/log` | Every reminder so far. |
| `PUT /api/reminders/clients/:id` | `{ off }`: leave a client out. |
| `PUT /api/reminders/bills/:id` | `{ off }`: leave a bill out. |
| `GET /api/reminders/settings` | Automatic emails and wording. |
| `PUT /api/reminders/settings` | *Admin.* Change them. |

## Reports and exports

| Method and path | Description |
|---|---|
| `GET /api/reports/ledger` | Statement of account of a client or group. |
| `GET /api/reports/ledger.pdf` | As a PDF. |
| `GET /api/reports/fees.xlsx` | *Admin.* Fees report in Excel. |
| `GET /api/reports/fees.pdf` | *Admin.* Fees report as a PDF. |
| `GET /api/exports/bills.csv` | The bills list as CSV. |
| `GET /api/exports/statement.csv` | A client's statement as CSV. |

## Export to Tally (admin)

| Method and path | Description |
|---|---|
| `GET /api/tally/preview` | What would be exported from `?from=&to=`, and what to look at first. |
| `GET /api/tally/masters.xml` | Ledgers, for Tally's Import > Masters. |
| `GET /api/tally/vouchers.xml` | Vouchers, for Tally's Import > Transactions. |
| `GET /api/tally/ledgers` | The ledger names used in Tally. |
| `PUT /api/tally/ledgers` | Change them. |

## Settings: mark, email, backups (admin)

| Method and path | Description |
|---|---|
| `PUT /api/settings/mark` | Upload the small mark. |
| `DELETE /api/settings/mark` | Remove it. |
| `GET /api/settings/mail` | Mail server settings, without the password. |
| `PUT /api/settings/mail` | Change them. A password left out is kept. |
| `POST /api/settings/mail/detect` | `{ email }`: who runs the mailbox, and its settings. |
| `POST /api/settings/mail/test` | Send a test email to yourself, or to `{ to }`. |
| `GET /api/backup/status` | Last backup, second location, last error. |
| `PUT /api/backup/location` | `{ copy_dir }`: the second backup location. |
| `POST /api/backup/run` | Back up now. |
| `PUT /api/backup/password` | `{ new_password, password }`: lock backups. `password` is the login password. |
| `POST /api/backup/password/off` | `{ password }`: stop locking new backups. |
| `GET /api/backup/files` | Backups in both places. |
| `PUT /api/backup/upload` | A backup file from elsewhere, as the request body. |
| `POST /api/backup/check` | `{ place, name, backup_password? }`: what it holds. |
| `POST /api/backup/restore` | `{ place, name, backup_password?, password }`: put it in place of the present data, which is saved first. |

## Signature, activity log, new version (admin)

| Method and path | Description |
|---|---|
| `GET /api/signature` | Whether one is saved, and where it prints. Never the picture. |
| `PUT /api/signature` | `{ image: base64 of a PNG or JPEG, password }` |
| `POST /api/signature/view` | `{ password }`: the picture, to look at. |
| `POST /api/signature/remove` | `{ password }` |
| `PUT /api/signature/where` | `{ where: ["bill", "credit_note", "receipt", "statement", "payslip"] }` |
| `GET /api/signature/check` | `?no=&code=`: is this bill, credit note or receipt genuine? |
| `POST /api/data-key/new` | `{ password, confirm: "EMPTY" }`: only when the key for PAN and account numbers is lost for good. |
| `GET /api/activity` | Who did what, newest first. `?q=&from=&to=&page=` |
| `GET /api/activity.csv` | The same for Excel. |
| `GET /api/update` | Is a newer version out? `?now=1` looks again. |

## Advances, repeat bills, TDS, dues by age

| Method and path | Description |
|---|---|
| `GET /api/advances` | Money received before a bill. `?client_id=` |
| `POST /api/advances` | `{ client_id, amount_paise, received_on?, method, reference?, notes? }` (201). Numbered `ADV/2026-27/0001`. |
| `POST /api/advances/use` | `{ bill_id, amount_paise, on? }`: set off against a bill of the same client, oldest advance first. |
| `POST /api/advances/:id/void` | Remove one that is not used (admin). |
| `GET /api/repeat-bills` | All repeat bills, and how many wait for approval. |
| `POST /api/repeat-bills` | `{ client_id, items, every_months: 1, 3, 6 or 12, next_on, ends_on?, automatic }` (201). |
| `PUT /api/repeat-bills/:id` | Change, stop (`active: false`) or start it again. |
| `POST /api/repeat-bills/:id/make` | Approve the bill that is due (201). It is dated the day it fell due. |
| `POST /api/repeat-bills/:id/skip` | Leave this one out. |
| `GET /api/tds` | TDS deducted by clients (admin). `?fy=` |
| `GET /api/tds.xlsx` | The same in Excel, for matching with Form 26AS. |
| `PUT /api/tds/:id/seen` | `{ seen }`: found in 26AS, or not. |
| `GET /api/ages` | Dues by days past the due date (admin). |
| `GET /api/ages.xlsx` | The same in Excel. |

## Clients from Excel, work, documents, DSC

| Method and path | Description |
|---|---|
| `GET /api/clients/import/sheet.xlsx` | The empty Excel sheet to fill. |
| `PUT /api/clients/import` | Any client list as `.xlsx` or `.csv`, as the request body. It finds the columns by their headings and by what is in them, and answers what each row will do. `?map=` corrects the columns, `?yes=` lists the doubtful rows that are right, `?save=true` saves. Aadhaar, passwords and bank details are never read. |
| `GET /api/work` | Work in hand. `?show=open`, `to_bill`, `done` or `all`, `&client_id=`, `&q=`, `&status=` |
| `GET /api/work/alerts` | Late, due within 7 days, done but not billed, DSCs expiring within 30 days. |
| `GET /api/work/kinds` | Kinds of work used before, with the documents each needed. |
| `POST /api/work` | `{ client_ids, title, fy_start?, due_on?, notes?, no_bill?, docs }` (201): one for each client. |
| `PUT /api/work/:id` | Change it. |
| `PUT /api/work/:id/status` | `{ status }`: `todo`, `client` (waiting for client), `doing`, `dept` (waiting for tax department) or `done` |
| `PUT /api/work/:id/progress` | Any of `{ status, next_step, next_on, ack_no, note }`. What is left out stays as it is. |
| `GET /api/work/:id` | One piece of work with its service, papers and every step. |
| `GET /api/work/:id/log` | Every step on this work: when, who, what. |
| `PUT /api/work/:id/docs/:doc` | `{ received }`. A shared document is ticked for the client, so on all their work. |
| `POST /api/work/:id/docs` | `{ name, always? }`: one more paper for this work; `always` also adds it to the service. |
| `DELETE /api/work/:id/docs/:doc` | Take a paper off this work. |
| `DELETE /api/work/:id` | Remove it (204). |
| `GET /api/work/:id/ask` | The message asking for the documents still to come. |
| `POST /api/work/:id/ask` | `{ channel: "email" or "whatsapp", message, to? }` |
| `GET /api/doc-types` | The list of documents. |
| `POST /api/doc-types` | `{ name, shared }` (201) |
| `PUT /api/doc-types/:id` | `{ name, shared, is_active }` |
| `GET /api/dsc` | Digital signature tokens, with who has each. |
| `POST /api/dsc` | `{ client_id, holder, expires_on, label?, kept_at?, held_by?, notes? }` (201) |
| `PUT /api/dsc/:id` | Change it, or mark it as not in use. |
| `POST /api/dsc/:id/move` | `{ held_by, on?, note? }`: given to someone; empty `held_by`: back in the office. |

## Expenses, bank statement, profit (admin)

| Method and path | Description |
|---|---|
| `GET /api/expenses` | Office expenses of a year. `?fy=` |
| `POST /api/expenses` | `{ spent_on, category, paid_to?, amount_paise, method, reference?, notes? }` (201) |
| `POST /api/expenses/:id/void` | Cross out a wrong one, with a reason. |
| `PUT /api/bank/import` | The statement (CSV or `.xlsx`) as the request body. Answers what is new; `?save=true` keeps it. |
| `GET /api/bank/lines` | `?show=open`, `done` or `ignored`. Open lines come with likely bills. |
| `POST /api/bank/lines/:id/settle` | `{ bills: [{ bill_id, amount_paise, tds_paise? }], advance_client_id? }`: record the money received. |
| `POST /api/bank/lines/:id/link` | `{ kind, id }`: the same as an entry already made by hand. |
| `POST /api/bank/lines/:id/expense` | `{ category, paid_to?, notes? }`: record money paid out. |
| `POST /api/bank/lines/:id/ignore` | `{ reason }`: nothing to do with bills or expenses. |
| `POST /api/bank/lines/:id/reopen` | Open the line again. |
| `GET /api/profit` | Income, costs and profit, month by month. `?fy=` |
| `GET /api/profit.xlsx` | The same in Excel, with formulas. |

## Payroll (admin, when this copy has payroll)

| Method and path | Description |
|---|---|
| `GET /api/payroll/employees` | Employees with salaries and advances. |
| `POST /api/payroll/employees` | Add one (201). |
| `PUT /api/payroll/employees/:id` | Change details. `week_off` is their own weekly off (`null`: the office's) from `week_off_from`; earlier days keep theirs. `parent_name` and `uan` are for the wage slip. |
| `POST /api/payroll/employees/:id/salary` | A new salary from a month. |
| `POST /api/payroll/advances` | Give an advance (201). |
| `POST /api/payroll/advances/:id/void` | Remove one not yet recovered. |
| `GET /api/payroll/attendance` | `?month=2026-06` |
| `GET /api/payroll/attendance.xlsx` | The month's register in Excel. `?month=` |
| `PUT /api/payroll/attendance` | `{ employee_id, day, status }`: `"P"` present, `"A"` absent, `"H"` half day, `"L"` paid leave, `null` no mark. |
| `PUT /api/payroll/attendance/range` | `{ employee_ids, from, to, status }`: several days at once. Weekly offs and holidays in between are left alone. |
| `POST /api/payroll/attendance/fill` | `{ from, to }`: everyone without a mark is present on the working days. |
| `GET /api/payroll/attendance/rules` | Weekly offs, holidays, connected computers, who has a PIN. |
| `PUT /api/payroll/attendance/rules` | `{ week_off: [0], self_on }` (0 is Sunday) |
| `PUT /api/payroll/attendance/pin/:employeeId` | `{ pin }`: 4 to 6 digits, or `null` |
| `POST /api/payroll/attendance/devices` | `{ name }` (201): the staff desk on the computer the administrator is sitting at. The key is given once. |
| `DELETE /api/payroll/attendance/devices/:id` | Take the approval back. |
| `POST /api/payroll/holidays` | `{ day, name }` (201) |
| `DELETE /api/payroll/holidays/:day` | Remove a holiday. |
| `GET /api/attend` | Staff page: names, and who is done today. Needs the `X-Device` key of a connected computer, no login. |
| `POST /api/attend` | `{ employee_id, pin }`: present today. Same key. |
| `GET /api/payroll/leave` | Paid leave allowed, used and left. `?fy=` |
| `PUT /api/payroll/leave/:employeeId` | `{ fy, quota_days, carry_days, brought_days }` |
| `GET /api/payroll/months/:month` | A month's payroll. |
| `POST /api/payroll/months/:month/bonus` | `{ employee_ids, how: "fixed", "month" or "year_basic", amount_paise?, percent?, note? }` |
| `PUT /api/payroll/months/:month/lines/:employeeId` | Bonus, salary cut, deductions, TDS, recovery. |
| `POST /api/payroll/months/:month/finalise` | Fix the month. |
| `POST /api/payroll/months/:month/reopen` | Undo that, if nothing is paid and no later month is finalised. |
| `POST /api/payroll/lines/:id/pay` | Mark a salary as paid. |
| `POST /api/payroll/lines/:id/unpay` | Undo that. |
| `GET /api/payroll/lines/:id/payslip.pdf` | The payslip. |
| `POST /api/payroll/lines/:id/email` | Email the payslip. It opens with the date of birth, DDMMYYYY. |
| `GET /api/payroll/settings` | Profession tax, and whether absence cuts salary. |
| `PUT /api/payroll/settings` | Change them. |
| `GET /api/payroll/events` | Who changed what. |
| `GET /api/payroll/partners` | Partners and their entries. `?fy=` |
| `POST /api/payroll/partners` | Add one (201). |
| `PUT /api/payroll/partners/:id` | Change details. |
| `POST /api/payroll/partner-entries/preview` | The TDS an entry would carry. |
| `POST /api/payroll/partner-entries` | Credit remuneration or interest (201). |
| `POST /api/payroll/partner-entries/:id/pay` | Mark as paid. |
| `POST /api/payroll/partner-entries/:id/void` | Remove the last entry. |
| `GET /api/payroll/partner-limit` | Limit on remuneration for a book profit. |
| `GET /api/payroll/register.xlsx` | The year's register in Excel. |

## Status check and client page (v1.1)

| Method and path | Description |
|---|---|
| `GET /api/status?q=` | Up to 10 clients by name, family, file number, or three or more digits of a mobile (the client's or a contact's; then `caller` says whose). Each with `work` in hand (`line` can be read out), `done` in the last 120 days, `fees`, `notes` and `contacts`. |
| `GET /api/status/:id` | One client in full: also `services`, `family`, `docs`, `dsc` and the `log` of the last 60 steps. |
| `GET /api/status/:id/message` | The message telling the client how their work stands. No fees. `409` when there is nothing to tell. |
| `PUT /api/status/:id/client` | `{ service_ids, contacts: [{ name, relation, phone, may_be_told }] }`. Replaces both. |

Adding or changing a client answers `409` when another client has the same PAN or GSTIN, or the same name and mobile, or when the PAN inside the
GSTIN differs from the PAN. Send `same_ok: true` when that was looked at and is right.

## People who come in (v1.1.1)

| Method and path | Description |
|---|---|
| `GET /api/visits` | Who came today: waiting, kept for later and done, with the hours. |
| `POST /api/visits` | `{ client_id, want: "give", "ask", "pay", "sign", "talk" or "new", plan: "now" or "later", task_id?, kept?, note? }` (201) |
| `GET /api/visits/hours` | The hours kept every day for longer work, and how many days ahead Check looks. |
| `PUT /api/visits/hours` | `{ from, till, check_days }` (admin) |
| `PUT /api/visits/:id` | Change it. |
| `POST /api/visits/:id/done` | The client has gone. |
| `POST /api/visits/:id/reopen` | Undo that. |
| `GET /api/visits/:id/message` | The words that tell the client when to come or what was left here. |

## Office (v1.1)

| Method and path | Description |
|---|---|
| `GET /api/office/today` | All open work and open notes, and how much has not been touched for a week. |
| `GET /api/office/check` | Clients whose dates are coming near, for Check on Status. |
| `GET /api/office/clients` | Every client by name, for choosing several at once. |
| `GET /api/office/notes` | Notes to staff. `?show=done` for finished ones. |
| `POST /api/office/notes` | `{ text, client_id?, due_on? }`. For the whole office. |
| `PUT /api/office/notes/:id` | Change an open note. |
| `POST /api/office/notes/:id/done` | `{ answer? }` |
| `GET /api/office/checks` | Double, wrong and missing data. Changes nothing. |
| `POST /api/office/checks/ok` | `{ key }`: looked at and right, don't show it again. |
| `GET /api/office/regular` | Work that comes back by itself. |
| `POST /api/office/regular` | `{ title, every_months: 1, 3, 6 or 12, next_period, due_day, due_after, docs, no_bill, is_active, client_ids }`. Work is made when a period has ended. |
| `PUT /api/office/regular/:id` | Change it. |
| `GET /api/office/deadlines` | Legal due dates of the last 7 and the next `?days=` (60) days, with whose work is open; and the `deadlines` themselves. |
| `POST /api/office/deadlines` | `{ area, name, who, every_months, start_month, due_day, due_after, is_active }`: one of your own. |
| `PUT /api/office/deadlines/:id` | Change it, or switch it off. |
| `PUT /api/office/deadlines/:id/date` | `{ period, due_on, note }`: an extension. Moves the date of all open work for that period. `due_on: null` gives the usual date again. |
| `POST /api/office/deadlines/checked` | The dates were compared with the portals today. |
| `GET /api/office/deadlines.ics` | The next 12 months as a calendar file. |

## Computers (v1.1)

The main computer is recognised by the connection itself: both ends are the same address. Don't put a proxy on that computer in front of the software,
or everyone would seem to sit there; one that sends `X-Forwarded-For` is taken as another computer.

| Method and path | Description |
|---|---|
| `GET /api/app` | Also `place`: `main`, `billing`, `staff` or `new`, and `asked` while this computer waits. |
| `POST /api/computers/ask` | `{ name }` (201), no login: asks to be connected. Gives `{ key, code }`. The key opens nothing yet. At most 10 can wait, each for a day. |
| `GET /api/office/computers` | Addresses to type, computers waiting, and those connected. |
| `GET /api/office/computers/waiting` | Only those waiting. |
| `POST /api/office/computers/waiting/:id/allow` | `{ billing }`: `false` for the staff desk only, which also switches the desk on. |
| `DELETE /api/office/computers/waiting/:id` | Refuse it. |
| `PUT /api/office/computers/:id` | `{ name, billing }` |
| `DELETE /api/office/computers/:id` | It opens nothing from that moment. |

Each piece of work carries `rev`, which goes up with every change. Send it back with `progress` or the whole form; if someone else was quicker the answer is `409`.

## Staff desk (v1.1)

No login. Every request needs `X-Device`, the key of a connected computer, and the desk must be switched on under Office, Computers.
All but the first two also need `X-Desk`, the pass from `open`. It lasts the day and ends when the PIN changes or the person leaves.
Nothing here returns fees, bills, PAN, GSTIN or salaries.

| Method and path | Description |
|---|---|
| `GET /api/desk` | Names of the staff, and whether attendance can be marked too. |
| `POST /api/desk/open` | `{ employee_id, pin? }` gives `{ pass, name }`. The PIN is needed only from a person who has one. Five wrong PINs, counted together with the attendance page, stop it for 15 minutes. |
| `GET /api/desk/work` | Open work and notes. `?q=` |
| `GET /api/desk/lists` | Documents and clients' names, for the forms. |
| `POST /api/desk/work` | As `POST /api/work` |
| `PUT /api/desk/work/:id/progress` | As `PUT /api/work/:id/progress` |
| `PUT /api/desk/work/:id/docs/:doc` | `{ received }` |
| `POST /api/desk/notes` | As `POST /api/office/notes` |
| `POST /api/desk/notes/:id/done` | `{ answer? }` |
