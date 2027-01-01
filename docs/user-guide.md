# User guide

How to use Billing Software day to day. Anything marked **(admin)** is only available to administrators.

## Contents

1. [Logging in](#1-logging-in)
2. [Clients](#2-clients)
3. [Services](#3-services)
4. [Creating a bill](#4-creating-a-bill)
5. [Finding, viewing, editing and printing bills](#5-finding-viewing-editing-and-printing-bills)
6. [Staff accounts (admin)](#6-staff-accounts-admin)
7. [Organisation settings (admin)](#7-organisation-settings-admin)
8. [Client folders on the PC](#8-client-folders-on-the-pc)
9. [Backups and restoring](#9-backups-and-restoring)
10. [Light and dark theme](#10-light-and-dark-theme)
11. [Troubleshooting](#11-troubleshooting)
12. [Reminders](#12-reminders)
13. [Payroll and partners (admin)](#13-payroll-and-partners-admin)
14. [Setting up, and the setup alert (admin)](#14-setting-up-and-the-setup-alert-admin)
15. [Overdue bills](#15-overdue-bills)
16. [Export to Tally (admin)](#16-export-to-tally-admin)
17. [Financial year on a bill](#17-financial-year-on-a-bill)
18. [Updating to a newer version](#18-updating-to-a-newer-version)
19. [Importing clients from Excel](#19-importing-clients-from-excel)
20. [Repeat bills](#20-repeat-bills)
21. [Advances](#21-advances)
22. [TDS deducted by clients](#22-tds-deducted-by-clients)
23. [Paying by UPI code](#23-paying-by-upi-code)
24. [Work and documents](#24-work-and-documents)
25. [DSC register](#25-dsc-register)
26. [Accounts: bank statement, expenses, profit (admin)](#26-accounts-bank-statement-expenses-profit-admin)
27. [Dues by age (admin)](#27-dues-by-age-admin)
28. [Signature on documents (admin)](#28-signature-on-documents-admin)
29. [Activity log (admin)](#29-activity-log-admin)
30. [Attendance (admin)](#30-attendance-admin)
31. [Status: when a client calls](#31-status-when-a-client-calls)
32. [A client's page](#32-a-clients-page)
33. [Office](#33-office)
34. [Staff desk](#34-staff-desk)
35. [Several computers](#35-several-computers)
36. [People who come without an appointment](#36-people-who-come-without-an-appointment)
37. [Terms, and your clients' data (admin)](#37-terms-and-your-clients-data-admin)

## 1. Logging in

Open the address your administrator gave you, for example `http://OFFICE-PC:4000`, and log in with your username and
password. There is no sign-up: an administrator creates every account (see [Staff accounts](#6-staff-accounts-admin)).

- After 10 wrong attempts for the same username from the same computer you are asked to wait about 15 minutes.
- A deactivated account stops working immediately, even if the person is still logged in.
- **Log out** is at the top right.

## 2. Clients

**Clients** in the menu. Press a client to open their page; press **Edit** there to change anything.

- **Add a client:** only the name is needed. Say whether it is a person or a firm. A person gets Mr., Mrs., Ms. or Dr.; a firm gets M/s. by itself.
- **Owners and people to speak to:** for a firm, write down the proprietor or partners and anyone else who may call. Messages go to the one marked as the main person.
- **PAN and GSTIN are checked while you type.** The fourth letter of a PAN says what its holder is (P a person, F a firm or LLP, C a company, H an HUF), the last character of a GSTIN is
  worked out from the others, and the PAN inside the GSTIN has to be the client's.
- **Address** is a box of three lines. It prints on the bill line by line, as you type it.
- **Something missing** lists clients without a mobile, PAN or title. **Add Mr., Mrs. or Ms.** does many at once.
- **Remove this client** hides the client and keeps their bills. **Removed clients** brings one back.
- **All clients in Excel** saves the whole list, with the headings the import reads.

A bill keeps the client's details of the day it was made. When an address or GSTIN changes later, old bills stay as they were. If a bill itself was wrong, its page offers
**Put the present details on it**, and the change is written in its history.

## 3. Services

**Services** in the menu: what you bill for, the usual fee, and the papers each one needs.

- **Add a service:** name and usual fee, such as `2500`. Two services can't have the same name.
- Choose the **papers it needs**. They are then on every new piece of work of that kind.
- The description is copied on to each bill line, in smaller text under the name.
- **Changing a fee** counts from now on. Bills already made keep their fee, and the earlier fee stays on the list with the day it ended. A repeat bill that still has the old fee says so, and
  waits for you to press **Use the new fee**.
- Switch a service off to stop offering it. Nothing already made changes.

## 4. Creating a bill

**Bills > Create bill**.

1. **Client:** type a name or phone number and pick the client from the list.
2. **Bill date:** defaults to today. The **financial year** (April to March, for example 2026-27) is shown beside the label.
3. **Items:** for each item either choose a **Service** (the item name, description and price are filled in for you) or leave
   it as *Custom item* and type them yourself.
   - **Item name** is the bold title printed on the bill.
   - **Description** is the smaller text printed under it. It is filled in from the service and you can change it for this
     bill only.
   - **Qty** is a whole number. **Price** is in rupees.
   - **+ Add item** adds another line; **Remove** deletes one.
4. The **totals** update as you type. If GST is switched on in settings, the GST line appears automatically.
5. **Notes** are optional and print at the bottom of the bill.
6. Press **Create bill**.

Each bill gets the next bill number (`INV-000001`, `INV-000002`, ...).

**GST is fixed when the bill is created.** If an administrator later changes the GST setting, old bills do not change.

Limits: a bill can have up to 100 items, and the items may add up to at most ₹100 crore. Fields stop you typing past
their limits.

## 5. Finding, viewing, editing and printing bills

**Bills** in the menu starts with **Who owes what**. Every long list in the software shows 10, 25 or 50 lines at a time, as you choose under it, and keeps your place when you come back.

- **Search** by client name or bill number (for example `INV-000012`).
- **Financial year** dropdown: choose *FY 2025-26* to see only bills dated 1 April 2025 to 31 March 2026, or *All financial
  years*. A bill dated 31 March 2026 belongs to FY 2025-26; one dated 1 April 2026 belongs to FY 2026-27.
- Click a row to open the bill. On a phone each bill is shown as a card.

On a bill:

- **Print** prints the bill without the browser's own date, title and address lines. It always prints on white, even in dark
  mode. If your browser still adds a header or footer, untick **Headers and footers** in its print window once.
- **Record payment** saves money received, in full or in part, with the date it was received. A **receipt** is made at once
  (numbered like `RCT/2026-27/0001`) and opens so you can send it to the client: **Send email** attaches the receipt as a PDF
  (the client's saved email is filled in; you can type another), **Open WhatsApp** opens the chat with a message ready (download
  the PDF and attach it). The receipt shows whether it was a *full* or *part* payment and how much is still due. Reopen any
  receipt from **Receipt…** under the payment in the Payments list. Email needs the mail server set up under Settings → Email.
- **Edit bill** lets you change the client, date, items and notes. The GST rate stays the one the bill was created with.
  The bill records who created it and who last edited it, and when.

## 6. Staff accounts (admin)

**Staff** in the top menu.

- **Create account:** full name, username (3 to 30 characters: lowercase letters, numbers, dot, dash or underscore),
  a password of at least 8 characters, and a role.
  - **Staff** can use clients, services and bills.
  - **Admin** can also manage staff and settings.
- **Reset password** sets a new password for someone. Share it with them privately.
- **Deactivate** stops an account from working (it is not deleted, so their old bills still show who made them).
  **Reactivate** turns it back on.
- You cannot deactivate or demote your own account, so you can never lock everyone out by accident.

## 7. Organisation settings (admin)

**Settings** has three groups. Each line says how it stands, or what is *still missing*. Press a line to open it.

- **Firm:** name, address, mobiles, email, GSTIN, who signs, and the **logo** (PNG, JPEG or WebP, up to 1 MB). The logo stands in the menu and on every bill.
- **Billing:** how many days a client has to pay, the look of bills, and GST. **Charge GST** can be switched on only when the firm's GSTIN is entered, because only a registered firm may
  charge it. Bills with GST are headed *Tax Invoice* and show the service code, the place of supply, and CGST and SGST, or IGST when the client's GSTIN is of another state. It counts
  for bills made afterwards.
- **Payment details:** bank account and UPI ID, printed on bills and written in reminders. When they change, unpaid bills show the new ones.
- **Signature, Email, Backups, Client folders, Your login** and **Computers** have their own sections in this guide.
- **People who come in:** the hours kept every day for longer visits, and how many days ahead *Check* on Status looks.

## 8. Client folders on the PC

For every client the software keeps an ordinary Windows folder named after them, as a second readable copy of their records:

```
Client Files/
  Rajesh Patel/
    client-details.txt        their details and a list of their bills
    client-data.json          the same information in full, for other programs
    bills/INV-000007_2026-11-05.html     each bill, openable and printable in any browser
```

- Updated automatically whenever a client or bill is saved, and checked again every time the software starts.
- Two clients with the same name get `Rajesh Patel` and `Rajesh Patel (2)`. Renaming a client renames their folder.
- Deleting a client keeps their folder; the details file then says DELETED. The software never deletes these folders.
- Do not edit the files: they are rewritten whenever something changes.
- If it ever shows an error in Settings, check that the folder exists, the disk is not full, and then press
  **Rebuild all client folders now** (admin).

The location was chosen when the software was installed. When you set it up from the source code, it is set in
`CLIENT_FILES_DIR` (see the [architecture notes](architecture.md#configuration)).

## 9. Backups and restoring

The database is backed up automatically when the software starts and then every 24 hours, keeping the 14 most recent in
`C:\ProgramData\BillingSoftware\backups` (installed version).

**Settings → Backups** also copies each backup to a second place you choose: a USB drive, another computer, or a OneDrive or Google Drive
folder. Do set this up: a backup on the same disk does not help when that disk fails.

**Password on backups (admin).** Press **Set a password**. Every backup file is then locked, including those already made. The password is not
stored anywhere, so **a lost password can't be found again**: write it on paper and keep it outside the office. While it is on, the client folders
are not copied to the second place, because their PDFs could be read by anyone.

**Putting a backup back (admin).** Press **Put a backup back**, choose the day, type the backup password if it is locked, and press **Look
inside**: it shows how many clients and bills it holds and the last bill. Then type your login password and press **Replace the present data**. The
present data is saved first as *Before a restore*, so you can return to it. Afterwards log in with the password that was in use when the backup was
made. To move to a new computer, install the software there and use **Use a file from another PC or USB drive**; upload the signature again.

**PAN, bank account numbers and the mail password** are stored encrypted, with a key kept on this PC in
`C:\ProgramData\BillingSoftware\keys`. You notice nothing of it. On a new PC the key comes out of the backup when you log in with the password
that was in use when the backup was made, or at once when you type the backup password. Until then these values show empty, a red alert says so,
and they can't be saved, so nothing is overwritten. If both passwords and the old PC are lost, **Setup → Reading PAN and account numbers** empties
them so that you can type them again; clients, bills and payroll stay. After updating from 0.5.0, set a backup password: older backups were made
before the encryption, and the password locks them as well.

If the software does not start at all, open Command Prompt **as administrator** and run this, with the backup password at the end if it is locked:

```
"C:\Program Files\Billing Software\tools\restore.cmd" "C:\ProgramData\BillingSoftware\backups\billing-YYYYMMDD-HHMMSS.tar.gz"
```

If you use a full PostgreSQL server instead of the built-in database, back it up with `pg_dump`.

## 10. Light and dark theme

The sun or moon at the top changes between light (pearl and navy) and dark (black with blue light). **Settings → How it looks** has the same, *As this computer*, and two more switches:
the small light that goes with the mouse, and the moving lines behind the pages. Switch the lines off on an old computer. Each computer keeps its own choice. Bills are white paper in both.

## 11. Troubleshooting

| Problem | What to try |
|---|---|
| Another computer cannot open the address, or says the main computer is not answering | Check both are on the same network; the host PC is on and not asleep; try its IP address (`ipconfig` on the host) instead of its name; set the host's network to **Private** in Windows settings. |
| "Too many failed attempts" | Wait about 15 minutes, or ask an administrator to reset your password. |
| "Phone is too long (at most 20 characters)" or similar | The message names the field and its limit; shorten it. |
| "The bill total is too large" | Check the quantities and prices; a bill's items may add up to at most ₹100 crore. |
| A client folder is missing or out of date | Admin: **Settings > Rebuild all client folders now**. |
| Settings shows a client folder error | Check the folder exists, is writable and the disk is not full, then rebuild. |
| Bill numbers skip (for example 8, 9, then 34) | Numbers are taken before a save finishes and are not given back if it fails. This is a known limit. |
| The software will not start (installed version) | Look in `C:\ProgramData\BillingSoftware\logs`, or start "Billing Software" in Windows **Services**. |

## 12. Reminders

**Reminders** lists every client with an unpaid bill, the most overdue first.

- The message gives the amount, the date of the bill, the due date and how to pay. It does not give the bill's number. It greets a person as Mr. or Mrs., and a firm through its main person.
- For a firm with several people, choose **whom to send it to**.
- **Copy the words** puts the message on the clipboard, to paste anywhere.
- **WhatsApp**: choose the bills, change the message if you like, then **Open WhatsApp** and press send there. The list says
  *Opened*, because WhatsApp does not tell the software whether you sent it.
- **Email**: the same, sent through the mail server in Settings, with up to five bills attached.
- **Remind all by email**: one press sends a separate email to every ticked client. Overdue clients are ticked to begin with; anyone without
  an email address, already reminded today, or switched off is not. You see each one marked Sent or Failed, and can stop. WhatsApp can't
  be sent to many people at once: use the button beside each client.
- **Automatic emails** (admin): once a day from the hour you choose, while the PC is on. One email before the due date, then one every
  few days once overdue, up to your limit for each bill. A client who had a WhatsApp reminder waits the same number of days.
- **Switch off** leaves a client out of automatic emails.
- **Sent so far** shows every reminder, and why an email failed.

## 13. Payroll and partners (admin)

Shown only in copies where payroll is switched on.

1. **Employees**: add each person with a full month's salary, their own weekly off if it is not the office's, and a parent's or spouse's name for the wage slip. Use *Change salary* for a raise; earlier months and their
   payslips keep the old salary.
   *Give advance* records an advance and how much to take back each month.
2. **Attendance**: mark each person present, absent, half day or on paid leave, on one calendar for everyone. More in
   [section 30](#30-attendance-admin). Attendance is only recorded: it does not reduce pay unless *Cut the salary automatically* is switched
   on under Employees.
3. **Salaries**: check the month, use *Edit* for a bonus, a **salary cut**, other deductions or your own TDS figure, then **Finalise**. After that make
   payslips, email them, and mark salaries as paid. *Reopen* works until something is marked as paid.
4. **Partners**: credit remuneration, bonus, commission or interest. TDS is 10% of the year's whole total once it crosses ₹20,000, or from
   the first entry when you expect it to. Share of profit and drawings do not go here.
5. **Bonus** (in Salaries) gives the same bonus to the people you tick: an amount, a percentage of a month's salary, or of a year's basic
   salary. It replaces a bonus already typed for that month.
6. **Leave**: set how many days of paid leave each person gets in a year and how many go forward. Days marked L in Attendance are taken off.
7. An **emailed payslip** opens with the employee's date of birth as DDMMYYYY (5 August 1990 is 05081990). Save the date of birth under Employees
   first; without it the payslip is not sent.
8. **Register** (top right) is the year's Excel file: salary register, partners, month by month and checks.

Profession tax can be changed under Employees. PF and ESI are not worked out. TDS under the old regime, and where surcharge applies, is typed in.

## 14. Setting up, and the setup alert (admin)

On a new installation the **Setup** page opens after you log in. In a copy made for one firm its name and logo are
there already; the administrator types the address, phone numbers, email and who signs.
What is typed here prints on every bill, credit note, receipt, statement and payslip, and on the payroll register; a change shows on the next
print. The page shows the steps as a chart: firm details, where clients pay you,
your own email, sending emails, and a second backup copy. Press a step, fill it in, and go to the next. Everything is saved as you go.

Until the needed steps are done, a message at the top of every page names what is missing. **I don't need this** switches a step off.
**Check everything** logs in to your mail server and makes a backup to prove that both work. If email or backups stop working later,
the message comes back in red with the reason. Open the page again from **Settings → Setup check**.

### Sending emails with Gmail

1. Type the address that should send your emails. The software finds out who runs it.
2. Turn on **2-Step Verification** in your Google account, if it is not on already.
3. Open **App passwords**, type a name such as *Arata Billing*, and press **Create**. Google shows 16 letters, once.
4. Paste them in the software. This is not your normal Gmail password.
5. Press **Save and send a test**, and look for the email in that mailbox (also in Spam).

Changing your Google password later cancels the app password. The software then shows an alert: make a new one and paste it in.

### If the administrator's password is lost

1. Press **Forgot password** on the login page. A link comes to the administrator's own email. It works once, for 30 minutes. It needs email
   to be set up, and your address saved under **Your account**. If the software's address was saved as `localhost`, open the link on the
   computer the software is installed on.
2. No email? On the computer the software is installed on, open the **Start menu**, the software's folder, then **Reset administrator
   password**. Windows asks for permission; then type a new password twice.

## 15. Overdue bills

The day after its due date a bill counts as overdue. The number beside **Reminders** in the menu counts those clients, and **Bills → Who owes what** puts them first, with a **Remind** button
on each line. A client leaves the list when the bill is paid.

## 16. Export to Tally (admin)

**Reports → Export to Tally**.

1. Press **Ledger names** once, and type the names exactly as they are in your Tally company.
2. Choose the dates. The table shows how many vouchers there are and their total, with anything to look at first.
3. Download **1. Masters** and **2. Vouchers**.
4. In TallyPrime take a backup, then press **Alt+O** (Import): first *Masters* with *Ignore Duplicates*, then *Transactions*.
5. Compare the number of vouchers and the totals.

Try it in a test company first. Cancelled bills and voided receipts are not exported; the page lists them, in case Tally already has them.

## 17. Financial year on a bill

Every line has its own financial year. Type it (2025-26, 25-26 or 2025) or pick it from the list. On an amount paid on the client's
behalf, and on a credit note, it can be left blank; then nothing is printed.

## 18. Updating to a newer version

The Arata copy looks once a day for a newer release and tells the administrator on the main page. Nothing is installed by itself.

1. Download the newer setup file from the project's **Releases** page on GitHub.
2. Ask everyone to save their work. The software is off for about two minutes.
3. Run the setup file on the computer the software is installed on. Do not uninstall the old version first. The Arata copy asks
   nothing: press **Install**, then **Finish**.
4. Log in as before and look at the version number under the menu.

Clients, bills, settings, passwords and the email set-up are kept. Before an update changes the database, a copy goes into the backups
folder as `before-update-<date>.tar.gz` (the last three are kept). If the copy can't be made, nothing is changed and the software
does not start; its log says why. The other computers need nothing: a page left open asks to be reloaded.

To go back to the older version: install the older setup file, then bring back that copy with `tools\restore.cmd`
(see [Backups and restoring](#9-backups-and-restoring)).

## 19. Importing clients from Excel

**Clients → Upload a client file**. Any list will do: your own Excel or CSV file, whatever its name and headings.

1. Choose the file, or drop it on the page. The software finds the sheet and the columns by their headings, and by what is in them.
2. **Which column is what** shows what it found. Correct one by choosing another from the list.
3. Every row is listed with what will happen: a new client, something added to a client already here, no change, or a mistake. Doubtful rows are left out until you tick them.
4. **Save** adds them together.

**Never read:** Aadhaar numbers, passwords and bank details, even when the file has them.

*Opening balance* is what the client still owes you from before; *As on date* blank means the 31st of March just gone. It appears in Bills as `OB/2025-26/0001`. It is reminded and paid like a
bill, but it is not counted as fees billed and it is not sent to Tally as a sale. To change one, cancel it and import the right amount.

*No list yet?* gives an empty sheet with the headings, for whoever wants to start from one.

## 20. Repeat bills

**Bills → Repeat bills**, or **Repeat this bill** on any bill.

Choose monthly, quarterly, half-yearly or yearly, the next date, and whether the software asks you first or makes the bill by itself.
Write `{month}`, `{last month}`, `{fy}` or `{last fy}` in an item and each bill puts in its own. A bill waiting for approval shows on the main
page. **Leave out** skips one; **Stop** ends it.

When the usual fee of a service was changed, its repeat bills say so and keep the old fee until you press **Use the new fee**.

Bills made this way carry a **Repeat** mark in Bills, Reminders, statements on the screen, and reports.
If the computer was off, the missed bills are made when it is next on, each with its own date.

## 21. Advances

**Bills → Advances**. Record money that comes before there is a bill. It gets its own number (`ADV/2026-27/0001`) and counts as money
received on that day, but not as fees. When the client's bill is made, its page offers **Use … on this bill**. A client with an unused
advance is not sent automatic reminders.

## 22. TDS deducted by clients

In **Record payment**, type the TDS the client kept back, or press **10% of fees**. The bill then counts as paid in full.

**Reports → TDS by clients** (admin) lists a year's TDS with each client's PAN. Tick an entry when you find it in Form 26AS; the ones left
are those to ask Form 16A for. From FY 2026-27 these are called Form 168 and Form 131. **Excel** gives the list with quarters and a total.

## 23. Paying by UPI code

When a UPI ID is saved in Settings, unpaid bills carry a code that opens the client's payment app with your UPI ID and the exact balance.
It goes with reminder emails too. The bank does not tell the software that money has come: record the payment yourself, or load the bank
statement ([section 26](#26-accounts-bank-statement-expenses-profit-admin)).

## 24. Work and documents

**Work** in the menu. **Days** shows the same work along the calendar.

1. **Add work**: choose one client or several, the work, the year and the due date. The papers of that service are filled in.
2. Press a piece of work to open it. Where it stands is a line of steps: press the step it has reached. *Waiting for tax department* is for work that is with the department, such as an appeal or a refund.
3. Press a paper when it comes. A paper of the client, such as the PAN card, is then ticked on **all** of that client's work. One such as a bank statement is ticked only here.
4. **Add a paper** for this work only, or for every work of this kind. The small cross takes one off.
5. **Ask for the papers** writes the message with only those still to come. **Copy the words**, WhatsApp or email.
6. When it is done, write the acknowledgement number. Done but not billed is listed until **Make the bill**, or until it is marked *No separate bill*.

**List of papers** sets which papers are of the client and which belong to one piece of work. The software stores only that a paper came, never the paper or its number.

## 25. DSC register

**Work → DSC register** lists each digital signature token: the holder, the expiry date, and who has it. Press **Given out** and **Came back**
to keep track. The main page warns 30 days before one expires. Don't write a token's password in the notes.

## 26. Accounts: bank statement, expenses, profit (admin)

**Bank statement.** Download the statement from your bank as Excel (.xlsx) or CSV, not PDF, and press **Load a statement**. Compare the totals
shown, then load it. A line loaded before is never loaded twice. For each receipt the software suggests the bill it fits: the exact balance,
the balance less 10% TDS, all of a client's bills together, or a matching name. **Record** saves the payment and its receipt; nothing is
recorded by itself. **Choose bills** lets you share the money yourself, and keeps what is over as an advance. **Same one** ties the line to a
payment you had already entered. Money paid out can be entered as an expense, and a transfer of your own can be set aside.

**Expenses** is a simple list for the profit summary. It is not sent to Tally. Salaries come from Payroll, so leave them out.

**Profit summary** shows fees less salaries and expenses for each month, then what goes to the partners. Fees are counted when billed. It is a
working figure, not the final accounts.

## 27. Dues by age (admin)

**Reports → Dues by age** puts every due under *Not due yet*, *1 to 30*, *31 to 60*, *61 to 90* or *Over 90* days past its due date, client by
client, with an Excel file.

## 28. Signature on documents (admin)

**Settings → Signature**. Upload a photo or scan of your signature, with your login password. Tick the documents it goes on. It is drawn only
into PDFs, which are closed to editing, and never on a cancelled bill or a voided receipt. The copies in the client folders stay unsigned.

Each signed bill, credit note and receipt has a **check code**. If someone shows you a paper you doubt, type its number and code under *Is this
document really ours?*. This is a picture of a signature, not a digital signature certificate.

## 29. Activity log (admin)

**Settings → Activity log** shows every change: when, by whom, and which bill or client, also wrong passwords at login. Search it, choose dates,
or save it for Excel. It can't be edited in the software.

## 30. Attendance (admin)

**Payroll → Attendance**.

- One **calendar for everyone**. A day names only who was absent, on leave or off, so a normal day is empty. Press a day and mark it at the side.
- **Everyone is present** marks all at once. If someone is away, mark them first and press **The rest are present**. Pressing a mark again removes it.
- Choose a name at the top to see only that person's month.
- **Mark several days** takes the first and the last day, for a leave. Weekly offs and holidays in between are left alone.
- **Weekly off:** the office's is under *Holidays and the office's weekly off*. Each person can have their own under **Employees**, such as every Saturday, from the day you choose. Days before keep what they had.
- **Register in Excel** has the totals counted by formula.

A day without a mark is never taken as an absence. Finalising a month's salaries locks its attendance.

**Staff marking themselves.** This is off at first. Under **Office → Computers**, tick *Attendance*, give each person a PIN of 4 to 6 digits, and connect
the computer they use ([35](#35-several-computers)). There they press **Mark attendance**, press their name, type their PIN and press
**I am present**. They have no login and see nothing else. Only today can be marked, and a mark you made yourself can't be changed by them. After five
wrong PINs that name is closed for 15 minutes. A forgotten PIN can't be looked up; set a new one.

No in or out time is asked for or shown. The activity log does note when each mark was made on the staff page, as it does for every change.

## 31. Status: when a client calls

**Status** is first in the menu. On a phone, open the software on the office Wi-Fi and add this page to the home screen.

**Check**, under the search, lists clients whose dates are coming near, with a button to ask for what is missing.

1. Type the name, the family's name, or the last 4 digits of the number that is calling.
2. Read out the line under each piece of work. It says where it stands, what is still to come, what happens next and when.
3. If the number belongs to someone else, such as the client's accountant, the page says who it is and whether they may be told.
4. If the client tells you something, press **Note to staff** and say it, using the microphone key of the phone's keyboard. Everyone in the office sees it, and whoever takes it up marks it done.
5. **Tell the client** opens WhatsApp with a message about their work. Fees are never in it. Read it before you send it.

## 32. A client's page

Press a client's name anywhere. **Services and contacts → Edit** sets what the client comes for, and who else may call. Tick *May be
told* only when the client has agreed.

If a new client has a PAN, GSTIN, or name and mobile that another client already has, the software asks first. Tick *I have looked* when it is
right, as for a proprietor and the firm.

## 33. Office

- **Order for today** puts first whoever is waiting in the office, then what is late or due today, then what was promised for today.
- All open work is below. The list beside it picks out what is late, waiting for the client or the
  tax department, or not touched for a week. **Print the list** prints what is shown, with room for remarks.
- **Dates of law** shows the legal due dates of GST, income tax, TDS, PF and ESI, and LLPs, and how many clients are still open on each.
  - **Add clients** beside a date, and their work is added for every period from then on, with the right date.
  - **Move the date** when an extension is notified. All open work for that date moves with it, and the notification number is kept.
  - **Edit the dates** switches off what the office does not need, corrects a date after a change of law, and adds one of your own.
  - **For the phone's calendar** gives a file with the next 12 months. Open it on the phone, or import it in Google Calendar. It works outside the office too.
- **To put right** lists the same client entered twice, a PAN and GSTIN that don't agree, and work that has gone quiet. *This is
  right* takes a finding off the list.
- **Regular work** is work that comes back, such as a monthly return. Choose the clients, the first month and the day it is due. It is added when
  each period has ended, also for months missed while the computer was off, and never twice.

## 34. Staff desk

For staff, without a login. Connect the computer they use ([35](#35-several-computers)).

Staff press their name and start. They see all open work, can update it, tick documents, add work and write notes, all under their own name.
They see no fees, bills, PAN, GSTIN or salaries. The desk stays open until they press **Change person** or close the browser. Whoever wants a PIN
can be given one under **Office → Computers**, and is then asked for it. Marking attendance always needs a PIN.

## 35. Several computers

The software runs on one **main computer**, and the others open it in their browser over the office network. Nothing is installed on them. Everyone
works on the same data, and what one person changes shows on the other screens within 20 seconds.

| Computer | What opens |
|---|---|
| The main computer | Everything, after you log in |
| A staff computer | The staff desk and attendance. Billing never opens, even with your password |
| Your own second computer, allowed for *billing too* | Everything, after you log in |
| Any other | Nothing. It can only ask to be connected |

**To connect a computer**

1. On that computer, open the browser and type the address shown under **Office → Computers**, such as `http://OFFICE-PC:4000`. Save it as a bookmark.
2. Type a name for it and press **Ask to connect**. It shows a code of four digits.
3. On your computer a line at the top says who is asking. Check that the code is the same and press **Staff desk only**.

It opens by itself from then on. **Billing too** is only for a computer that staff do not use. **Remove** closes a computer at once. Each browser counts
as a computer of its own: if the staff change from Chrome to Edge, or clear the browser's data, it has to be connected again.

If two people have the same work open, the one who saves second is told that it was changed. Nothing is overwritten; close it and open it again.

**Keep in mind**

- Log out, or lock Windows, when you leave the main computer. Whoever sits there while you are logged in sees everything.
- The client folders on the main computer hold copies of the bills. Do not share them on the network.
- The main computer must be on and not asleep. In Windows, set *Sleep* to *Never* while it is plugged in.

## 36. People who come without an appointment

Nobody is sent away, and the day's work still goes on.

1. Press **Someone came in** on Status or Office, and find the client.
2. Press what they want: to give papers, to ask, to pay, to sign, to talk, or something new.
3. Short things are done **now**. Longer ones are kept for the **hours you set** (4 to 6 pm at first), today. Write down any papers they leave.
4. The message is ready to send or copy: when to come, or what was left here.
5. They stand under **Came in today** until you press **Done**.

The hours are under **Settings → People who come in**.

## 37. Terms, and your clients' data (admin)

**Settings → Licence and terms** has the terms of use, a page on what is kept about clients and staff and how it is protected, and the licences of the open-source parts. It also has a
**notice for clients** to copy. India's data protection law, the Digital Personal Data Protection Act, 2023, puts its main duties on offices from May 2027, so have that notice looked at by a lawyer before then.
