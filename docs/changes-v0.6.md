# What changed: version 0.5.0 to 0.6.0

Version 0.6.0 is a separate version. An installed 0.5.0 stays as it is until the 0.6.0 setup file is run on it; bills, clients and payroll
are kept, and a copy of the data is made first.

## Side by side

| Part | Version 0.5.0 | Version 0.6.0 |
|---|---|---|
| Clients | Typed one by one | Also imported from an Excel sheet, with what each still owes |
| Opening balances | None | A due of its own number series (OB), reminded and paid like a bill, never counted as fees |
| Repeat fees | A new bill typed each time | Repeat bills: monthly, quarterly, half-yearly or yearly, by themselves or after approval, marked in purple in every list |
| Money before a bill | Not possible | Advances with their own number, used on a bill later |
| TDS kept back by clients | The bill stayed part paid | Entered with the payment; listed for matching with Form 26AS; own voucher in Tally |
| Paying | Bank details | Also a UPI code for the exact balance, on the bill and with the reminder email |
| Work | None | Work tracker with documents to collect, and finished work not yet billed |
| DSC tokens | None | Register: whose, until when, who has it; warning 30 days before expiry |
| Bank statement | None | Loaded from Excel or CSV, and each line matched with a bill or an expense |
| Expenses and profit | None | Simple list of expenses; profit month by month |
| Dues | List of dues | Also by age: 30, 60, 90 days and older |
| Payroll | Bonus typed for each person | Bonus for everyone at once, leave balances, emailed payslips open with the date of birth |
| Signature | Signed by hand | Printed on PDFs, stored encrypted, with a check code |
| Backups | Could be read by anyone who had the file | Locked with a password; put back from the screen |
| Who changed what | Only for a bill and for payroll | One log of every change |
| Functions on the server | 115 | 178 |
| Automated tests | 212 | 250 |

## What is stored, and how

| What | How |
|---|---|
| Login passwords | Only a hash (bcrypt). They can't be read back, not even by the software. This was so in 0.5.0 too |
| Backup password | Not stored. The software keeps a public key made from it, which can lock a backup but not open one |
| Signature | Encrypted. The key is on the PC, outside the database, so a backup does not contain it |
| Aadhaar and PAN copies | Not stored. Only the tick that they were received |
| Password of a DSC token | Never asked for |
| PAN, bank account numbers and the Gmail app password | As they are, in the database on the PC. They have to be printed or used, so they can't be hashed |

## Not tried yet

These need a real computer or account: installing on Windows, putting a backup back on Windows, sending from a real mailbox, importing
into TallyPrime, a statement from your own bank, and paying with the UPI code from a phone.

The alert for a newer version is built but not switched on: it needs the address of a small public file with the newest version's number.
