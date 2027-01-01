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
| Attendance | Only absences and leave, on a month's sheet | A daily register with everyone present in one press, weekly offs, holidays, an Excel register, and a page where staff mark themselves with a PIN |
| Payroll | Bonus typed for each person | Bonus for everyone at once, leave balances, emailed payslips open with the date of birth |
| Signature | Signed by hand | Printed on PDFs, stored encrypted, with a check code |
| Backups | Could be read by anyone who had the file | Locked with a password; put back from the screen |
| PAN, account numbers, mail password | Readable by anyone who had the data files | Stored encrypted |
| Newer version | Had to be looked for | An alert on the main page when a newer release is published |
| Who changed what | Only for a bill and for payroll | One log of every change |
| Functions on the server | 115 | 190 |
| Automated tests | 212 | 268 |

## What is stored, and how

| What | How |
|---|---|
| Login passwords | Only a hash (bcrypt). They can't be read back, not even by the software. This was so in 0.5.0 too |
| Backup password | Not stored. The software keeps a public key made from it, which can lock a backup but not open one |
| Attendance PINs | Only a hash, like the login password |
| Signature | Encrypted. The key is on the PC, outside the database, so a backup does not contain it |
| Aadhaar and PAN copies | Not stored. Only the tick that they were received |
| Password of a DSC token | Never asked for |
| PAN, bank account numbers and the Gmail app password | Encrypted (AES-256). They have to be printed or used, so they can't be hashed. The key is a file on the PC, outside the database. Values from 0.5.0 are encrypted when 0.6.0 starts for the first time |
| The key itself, for moving to another PC | A copy goes along in each backup, closed with your login password and, if you set one, the backup password |
| PAN in the client folders | Only its last four characters, as XXXXXX234F |

What the encryption does not cover:

- Someone who can log in to Windows on this PC as an administrator can reach both the data and the key. Against theft of the whole PC, switch on
  BitLocker in Windows.
- A client's GSTIN contains the PAN and is stored as it is, because it is public.
- Your firm's own account number stays readable on the bill copies in the client folders, because it is printed on every bill.
- Backups made by 0.5.0, and the copy made just before the update, still hold readable values. Setting a backup password locks them too.
- PDFs, Excel files and Tally files you download show the full PAN where it belongs.

## Not tried yet

These need a real computer or account: installing on Windows, putting a backup back on Windows, sending from a real mailbox, importing
into TallyPrime, a statement from your own bank, and paying with the UPI code from a phone.

The software looks once a day at the project's public page on GitHub for a newer release, and says so on the main page. It sends nothing about
the firm and installs nothing by itself. It works only while the project is public.
