# Process flows

How each part of the software works, step by step. Charts 3 to 18, and the setup check of chart 1, are walked by automated tests
([`flows.test.ts`](../server/test/flows.test.ts), [`setup.test.ts`](../server/test/setup.test.ts) and the five `v06` files beside them): each function in each
state, including the ones that must be refused. After each round the tests add up what is owed in seven places (the bills, the totals on
the main page, the fees report, the reminders, the statements, the CSV file and the Tally files) and all must agree. The installer
itself and a real Gmail login can only be tried on a real computer.

## 1. Installing and setting up

The setup file:

```mermaid
flowchart LR
  A[Run the setup file] --> B[Client folders: press Next] --> C[Your name and username] --> D[Password] --> E[Install; a free port is chosen by itself] --> H[Browser opens: log in]
```

The Setup page, which opens after the first login:

```mermaid
flowchart TD
  I[Setup page] --> J[1. Firm details: you type address, phones, email and who signs] --> K[2. Where clients pay] --> L[3. Your own email] --> M[4. Sending emails] --> N[5. Second backup copy]
  N --> O{Check everything}
  O -- something is empty --> P[Alert on every page, naming it] --> I
  O -- email or backup fails --> Q[Red alert with the reason] --> I
  O -- all in place --> R[Ready to bill]
```

## 2. Email with Gmail

```mermaid
flowchart TD
  A[Type the email address] --> B{Who runs the mailbox?}
  B -- Google --> C[Turn on 2-Step Verification] --> D[Make an app password] --> E[Paste the 16 letters]
  B -- Zoho --> F[Make a Zoho app password] --> G[Paste it]
  B -- Microsoft 365 --> H[Administrator must allow Authenticated SMTP] --> G2[Type the password]
  B -- Outlook.com or Hotmail --> X[Not possible: use another address] --> A
  B -- someone else --> I[Ask for server name and port] --> G2
  E --> T[Save and send a test]
  G --> T
  G2 --> T
  T -- arrives --> U[Email is on]
  T -- refused --> V[The reason in plain words] --> D
  U -- stops working later --> W[Red alert on every page] --> D
```

## 3. A bill

```mermaid
stateDiagram-v2
  [*] --> Unpaid: new bill
  Unpaid --> Unpaid: edit, part credit note, part discount
  Unpaid --> PartPaid: part payment
  PartPaid --> Paid: rest paid or settled
  Unpaid --> Paid: full payment
  Unpaid --> Credited: full credit note
  Unpaid --> WrittenOff: full discount
  Unpaid --> Cancelled: cancel (nothing recorded on it)
  Paid --> PartPaid: a payment is voided
  Paid --> Unpaid: every payment is voided
  WrittenOff --> Unpaid: discount voided
  Cancelled --> [*]
```

| State | Change items | Change notes | Payment | More than due | Credit note | Discount | Settle | Cancel | Remind | PDF |
|---|---|---|---|---|---|---|---|---|---|---|
| Unpaid | yes | yes | yes | refused | yes | yes | yes | yes | yes | yes |
| Part paid | refused | yes | yes | refused | yes | yes | yes | refused | yes | yes |
| Paid | refused | yes | refused | refused | refused | refused | refused | refused | refused | yes |
| Credited | refused | yes | refused | refused | refused | refused | refused | refused | refused | yes |
| Written off | refused | yes | refused | refused | refused | refused | refused | refused | refused | yes |
| Cancelled | refused | refused | refused | refused | refused | refused | refused | refused | refused | yes |
| Client deleted | yes | yes | yes | refused | yes | yes | yes | yes | refused | yes |

## 4. Pending dues

```mermaid
flowchart LR
  A[Bill due 29 Dec] --> B{Paid by then?}
  B -- yes --> Z[No alert]
  B -- no --> C[30 Dec: alert on the main page, marked New] --> D[Remind: WhatsApp or email]
  D --> E{Paid?}
  E -- no --> F[Stays, with the days counted] --> D
  E -- yes --> Z
```

## 5. A month of payroll

```mermaid
stateDiagram-v2
  [*] --> Draft
  Draft --> Draft: attendance, bonus, cut, advance, new salary
  Draft --> Finalised: finalise (months in order)
  Finalised --> Draft: reopen (nothing paid, no later month finalised)
  Finalised --> SalaryPaid: mark as paid
  SalaryPaid --> Finalised: undo payment
```

## 6. Export to Tally

```mermaid
flowchart LR
  A[Choose the dates] --> B[Look at the counts and warnings] --> C[1. Masters file] --> D[Tally: Alt+O, Masters, Ignore Duplicates]
  D --> E[2. Vouchers file] --> F[Tally: Alt+O, Transactions] --> G[Compare counts and totals]
```

| In this software | Voucher in Tally | Debit | Credit |
|---|---|---|---|
| Bill | Sales | Client | Professional fees, GST, paid on clients' behalf |
| Payment | Receipt | Cash or bank | Client |
| Credit note | Credit Note | Professional fees, GST | Client |
| Discount | Journal | Discount | Client |
| TDS kept back by a client | Journal | TDS receivable | Client |
| Advance from a client | Receipt | Cash or bank | Client |
| Advance used on a bill | Journal | Client (advance) | Client (bill) |
| Finalised month | Journal | Salary | Salary payable, profession tax, TDS, advance recovered |
| Salary paid | Payment | Salary payable | Cash or bank |
| Advance | Payment | Salary advance | Cash or bank |
| Partner's remuneration or interest | Journal | Remuneration or interest | TDS, partner's current account |

## 7. Remind all

```mermaid
flowchart TD
  A[Remind all] --> B[Overdue clients are ticked; those without an email, reminded today or switched off are not]
  B --> C[Send] --> D[One email to each client, about their own bills]
  D -- one address is refused --> E[Marked Failed with the reason; the rest go on]
  D -- three failures in a row --> F[Stops by itself]
  D -- Stop is pressed --> G[Finishes the one in hand, then stops]
  D --> H[Each one is kept in Sent so far]
```

## 8. Lost administrator password

```mermaid
flowchart TD
  A[Forgot password on the login page] --> B{Email set up, and your own email saved?}
  B -- yes --> C[Link by email: works once, for 30 minutes] --> D[New password]
  B -- no, or the mailbox is lost --> E[On the computer itself: Start menu, Reset administrator password]
  E --> F[Windows asks for administrator permission] --> G[The software closes for a moment] --> D
  D --> H[Every other login ends. Clients and bills are not touched]
```

## 9. Versions

```mermaid
flowchart TD
  A[Change the version in server and client package.json] --> B{Tests: same number in both, their lock files and the readme?}
  B -- no --> A
  B -- yes --> C[Tag the release] --> D{Tag matches package.json?}
  D -- no --> A
  D -- yes --> E[Installer: asks nothing on an update] --> L{Copy of the database saved?}
  L -- no --> M[Nothing is changed; the log says why]
  L -- yes --> F[Database brought up to date, step by step]
  F --> G{Page left open from the older version?}
  G -- yes --> H[Asks to reload]
  G -- no --> I[Version shown under the menu]
  J[Older program on a newer database] --> K[Refuses to start]
```

## 10. A repeat bill

```mermaid
flowchart TD
  A[Its date comes] --> B{Set to ask first?}
  B -- yes --> C[Alert on the main page] --> D{Approve?}
  D -- make the bill --> E[Bill dated that day, marked Repeat]
  D -- leave out --> F[Next date]
  B -- no --> E
  E --> F
  B -- it can't be made --> G[Waits, and says why; the others go on]
  F -- last date passed --> H[Stops]
```

## 11. Work and documents

```mermaid
flowchart TD
  A[Add work, tick the documents] --> B{A document comes}
  B -- PAN, Aadhaar: of the client --> C[Ticked on all of that client's work, also later work]
  B -- bank statement: of this work --> D[Ticked here only; a star on other work]
  C --> E{All in?}
  D --> E
  E -- no --> F[Ask the client: email or WhatsApp] --> B
  E -- yes --> G[Done] --> H{Billed?}
  H -- no --> I[Listed as not billed] --> J[Make the bill]
  J -- the bill is cancelled --> I
```

## 12. A bank statement

```mermaid
flowchart TD
  A[Load the file] --> B[Compare the totals] --> C[New lines only are kept]
  C --> D{Money in or out?}
  D -- in --> E[Likely bills are suggested] --> F{You confirm}
  F -- Record --> G[Payment and receipt; TDS if kept back; the rest as an advance]
  F -- already entered --> H[Tied to that entry, not recorded twice]
  D -- out --> I[Expense, or tied to a salary already paid]
  D -- own transfer --> J[Set aside]
  G -- that payment is voided later --> E
```

## 13. A backup, locked and put back

```mermaid
flowchart TD
  A[Every day] --> B{Password set?}
  B -- yes --> C[Locked file: this PC and the second place]
  B -- no --> D[Open file, and an advice to set one]
  C --> E[Put a backup back: password, look inside]
  D --> E
  E --> F{Right day?}
  F -- no --> E
  F -- yes, login password --> G[Present data saved first] --> H[Backup in place, brought up to date] --> I[Log in again]
  I --> K{Backup from another PC?}
  K -- yes --> L[Login or backup password brings the key: PAN and account numbers can be read]
  K -- no --> M[Ready]
  L --> M
  H -- anything fails --> J[Everything as it was before]
```

## 14. A signed document

```mermaid
flowchart TD
  A[Bill, credit note or receipt PDF] --> B[Signature and check code drawn in] --> C[Sent to the client]
  C --> D[Someone shows a doubtful paper] --> E[Type its number and code] --> F{Same?}
  F -- yes --> G[Genuine: name, date and amount to compare]
  F -- no --> H[Altered, typed wrongly, or the bill changed since]
```

## 15. Attendance

```mermaid
flowchart TD
  A[A working day] --> B{Who marks it?}
  B -- administrator --> C[Present, absent, half day or paid leave]
  B -- staff, if switched on --> D{Connected computer and right PIN?}
  D -- yes --> E[Present today]
  D -- no --> F[Refused; five wrong PINs close the name for 15 minutes]
  C --> G[Month's sheet and Excel register]
  E --> G
  E -- the administrator corrects it --> C
  A -- nobody marks it --> H[Shown as not marked, never as absent]
  G --> I[Month finalised: attendance locked]
```

## 16. A client calls

```mermaid
flowchart TD
  A[Type the name or last 4 digits] --> B{Whose number?}
  B -- the client's --> C[Read the line out]
  B -- a contact who may be told --> C
  B -- a contact who may not --> D[Don't tell tax or fee details]
  C --> E{Something new?}
  E -- yes --> F[Note to staff] --> G[Someone in the office takes it up] --> H[Work updated]
  E -- no --> I[Finished]
  H --> A
```

## 17. A legal due date

```mermaid
flowchart TD
  A[Office, Deadlines] --> B[Add clients to a date] --> C[The period ends] --> D[Work is added for each client, with the date]
  E[An extension is notified] --> F[Move the date] --> G[All open work for that period moves too]
  F --> H[Load the calendar file on the phone again]
  D --> G
```

## 18. A piece of work

```mermaid
flowchart TD
  A[Added by hand, or by itself as regular work] --> B[Not started]
  B --> C[Waiting for client] -- last document comes --> D[In progress]
  B --> D
  D -- documents asked for --> C
  D --> E[Waiting for tax department] --> F[Done, with acknowledgement number]
  D --> F
  C & D & E -- 7 days untouched --> G[Red, and under Checks] --> D
```

## 19. A computer on the office network

```mermaid
flowchart TD
  A[A browser opens the address] --> B{Which computer?}
  B -- the main one --> C[Login page, then everything]
  B -- allowed for billing --> C
  B -- allowed for the staff desk --> D[Staff desk. Billing is refused by the server]
  B -- not known --> E[Type a name and ask] --> F[Code on both screens]
  F --> G{The administrator}
  G -- staff desk only --> D
  G -- billing too --> C
  G -- refuse --> E
```

## 20. Someone comes without an appointment

```mermaid
flowchart TD
  A[Someone came in] --> B[Find the client, press what they want]
  B --> C{How long will it take?}
  C -- short: papers, payment, signature --> D[Now: first in Order for today]
  C -- long: to talk, something new --> E[Kept for the hours set every day, with a message to the client]
  D --> F[Done]
  E --> F
```
