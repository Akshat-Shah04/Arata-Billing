# What changed: version 1.1.0 to 1.1.1

Run the 1.1.1 setup file on the computer that has 1.1.0. Clients, bills, work, payroll, settings and the password are kept, and a copy of the data is saved first. An older
program can't open the data after that.

## Side by side

| Part | Version 1.1.0 | Version 1.1.1 |
|---|---|---|
| Look | White and blue, one plain style | Dark (black with blue light) and light (pearl and navy), with a switch at the top. The firm's logo stands in the menu |
| Long lists | All in one page, or 20 | 10, 25 or 50 lines, as you choose. The list keeps its place when you go back |
| Back button | Did not always go anywhere | Goes to the page before, names it, and brings back the search and the place on the page |
| Names | The name only | Mr., Mrs., Ms., Dr. for people and M/s. for firms, on screens, bills and messages |
| Firms | One mobile | Owners and people to speak to, with one main person for messages |
| PAN and GSTIN | Partly checked | Checked everywhere while typing, for clients, employees, partners and the firm |
| Client list from Excel | Only a sheet with fixed headings | Any file with any headings. Aadhaar, passwords and bank details are never read |
| A client comes without an appointment | Nothing | **Someone came in**: done now, or kept for fixed hours, with a message to the client |
| Dates coming near | In Office only | **Check** on Status names the clients |
| Papers for a work | Chosen each time | Set once for a service; more can be added to one work or to all of its kind |
| Work with the department | *Waiting for department* | *Waiting for tax department* |
| Services | No button to change the form, and two could have one name | Add and change, one name each, and earlier fees with their dates |
| Fee changed | Repeat bills went on with the old fee without a word | They say so and wait for you |
| Old bills | Printed the client's details of today | Keep the details they were made with |
| Old payslips | Some lines came from the employee's details of today | Keep everything they were made with |
| Attendance | A table of letters | One calendar for everyone, leave by first and last day, and a weekly off for each person |
| Reminders | Gave the bill's number | Amount, date of the bill, due date and how to pay. Choose whom to send to. **Copy the words** copies |
| Reports | Tables | Graphs above the tables, also under Accounts, Dues and TDS |
| Settings | One long page | Three groups, each line with what is ready and what is still missing |
| Bills with GST | One line of GST | Headed *Tax Invoice*, with service code, place of supply, and CGST and SGST or IGST. GST can be switched on only with the firm's GSTIN |
| Payslip | Earnings and deductions | Also the full month's rate, date of issue, a parent's or spouse's name and the UAN, as the wage slip form asks for |
| Terms | None | Terms of use in setup, and under Settings with a page on clients' data and the licences of open-source parts |
| Setup window | Small | Larger window and type, with the steps at the side |

## After updating

1. Setup asks you to accept the terms once. Later updates ask only when they change.
2. Under **Clients**, press **Add Mr., Mrs. or Ms.** to do many clients at once. Firms were recognised by their PAN.
3. Under **Settings → People who come in**, set your hours. They are 4 to 6 pm until you do.
4. Under **Payroll → Employees**, add each person's weekly off if it is not the office's, and the parent's or spouse's name.
5. If you changed the wording of reminders yourself, it stays as you wrote it.

## Good to know

- **Bills made before this version** take the client's details as they were on the day of the update. What was printed before that was not kept anywhere.
- **GST for a client in another state without a GSTIN** is worked out as for your own state. E-invoices with an IRN are not made.
- **Laws were looked up on 1 January 2027.** The software does not learn of changes by itself.
- **The staff desk and the page for attendance** work as before.

## Corrected

- A search in several thousand bills took more than a second. The database now counts its rows by itself, and the same search takes a few hundredths.
- A page that fails shows a message and the way back, and the menu stays.
