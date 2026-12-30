# What changed: version 0.4.1 to 0.5.0

Version 0.5.0 turns the billing software into two products from one code: the existing **Billing Software**, and a separate
**Arata Billing** for Arata Associates LLP, with one administrator, payroll, reminders and export to Tally. The comparison is with 0.4.1
of 08/11/2026, the last version before this work.

## Side by side

| Part | Version 0.4.1 | Version 0.5.0 |
|---|---|---|
| Copies | One, called Billing Software | Two from the same code, each with its own data; both can be on one computer |
| Accounts | Administrator and staff | Arata copy: one administrator, no staff accounts |
| Look of bills | Black on white | Three styles, including the Arata letterhead |
| Firm name and logo | Typed and uploaded | Built into the Arata copy; phones, address and people's names are typed by the administrator; the logo is made of shapes, so it is sharp at any size |
| Phones, address and email | Email not printed | Typed once in Setup; printed on bills, credit notes, receipts, statements, payslips and the payroll register |
| Payment reminders | None | WhatsApp, one email, all clients at once, or automatic every day |
| Overdue bills | An Overdue total | Alert on the main page from the day after the due date, with a count in the menu |
| Payroll | None | Employees, attendance, salaries, advances, payslips, partners' remuneration and TDS |
| Tally | None | Ledgers and vouchers as XML files for TallyPrime |
| Financial year | Picked for fees only | Typed or picked on every line, including amounts paid on a client's behalf and credit notes |
| First setup | Settings page, filled in on your own | Setup page with steps, a Gmail guide, and an alert until everything needed is filled in |
| Updating | The wizard asked its questions again | The Arata wizard asks nothing; the database is copied before an update changes it |
| Lost password | Emailed link only | Emailed link, or a reset tool on the computer itself |
| Version number | Not shown | Under the menu, and compared in every part by a test |
| Functions on the server | 62 | 115 |
| Automated tests | 135 | 212 |

## Faults found and corrected

| Fault | Where it was | Now |
|---|---|---|
| A mistyped web address gave a server error | 0.4.1 | A clear message; nothing is changed |
| An older program could open data already changed by a newer one | 0.4.1 | It refuses to start and says why |
| An update changed the database before any copy of it was made | 0.4.1 | A copy is made first; if that fails, nothing is changed |
| A page left open during an update kept running the old screens | 0.4.1 | It asks to be reloaded |
| A second copy started by mistake kept running unseen, and could send emails twice | 0.4.1 | It stops at once |
| The email help suggested Outlook with a password, which Microsoft is switching off | 0.4.1 | It says so and suggests Gmail |
| No way in if the password and the mailbox are both lost | 0.4.1 | A reset tool on the computer itself |

## Payroll rules to know

- Absence does not cut salary unless a cut is typed in. An automatic cut can be switched on.
- Partners' remuneration and interest carry 10% TDS, and the year's total is compared with the section 35(e) limit.
- PF and ESI are not worked out. TDS under the old regime, and where surcharge applies, is typed in.

## Not tried yet

These need a real computer or account: installing on Windows, sending from a real mailbox, importing into TallyPrime, and the Start menu's
**Reset administrator password**.

See also: [process flows](flows.md), [installation guide](installation-guide.md), [user guide](user-guide.md).
