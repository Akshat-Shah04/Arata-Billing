# What changed: version 0.6.0 to 1.1.0

Version 1.1.0 is a separate version. An installed 0.6.0 stays as it is until the 1.1.0 setup file is run on it. Then bills, clients, work and
payroll are kept, and a copy of the data is made first. An older program can't open the data after that.

It adds a **quick status check** for when a client calls, **client management** and **office management**, and it is used on several computers over the
office network, with **billing closed to the staff**.

## Side by side

| Part | Version 0.6.0 | Version 1.1.0 |
|---|---|---|
| A client calls | Look in Work, then in Bills, then in Reminders | **Status**: type a name, a family or the last digits of the mobile, and read the line out |
| Who is calling | Not known | A son's or an accountant's number is found too, with a warning if the client has not agreed that details are told |
| State of work | Not started, in progress, done | Also *waiting for client* and *waiting for department* |
| What happens next | Only in the notes | A next step and its day on each piece of work, and an acknowledgement number when it is done |
| History of work | Only in the activity log | On the work and on the client's page: every step, when and by whom |
| A client's page | None | Work, notes, fees, services, contacts, family, papers, DSC and history on one page |
| The same client twice | Not noticed | Asked about when saving (PAN, GSTIN, or name and mobile), and listed under **Office → Checks** |
| Monthly work | Added by hand each month | **Regular work** is added for all its clients when the period has ended |
| Legal due dates | Not known | **Office → Deadlines**: GST, income tax, TDS, PF and ESI, and LLP dates, with whose work is still open on each |
| An extension | Each client's date by hand | **Move the date** once; all open work for it moves too |
| Dates on the phone | None | A calendar file for the next 12 months, with a reminder two days before each |
| Telling staff | By word of mouth | **Note to staff**, from the status check or the client's page |
| Staff | Could mark attendance only | **Staff desk**: with their PIN they keep work up to date under their own name. They see no fees, bills, PAN or salaries |
| Other computers | Any computer on the network showed the login page | Nothing opens until you allow the computer under **Office → Computers** |
| Billing on a staff computer | Opened with the password | Never opens, even with the right password. Only the staff desk does |
| Connecting a staff computer | Log in there once as the administrator | It asks by itself and shows a code; you allow it from your own computer |
| Several people at work | Changes of others showed after reloading the page | They show by themselves within 20 seconds, and nobody can overwrite a change they have not seen |
| Morning list | None | **Office → Today → Print the list**, by client, with a column for remarks |
| The firm's letterhead | Header and footer lines stopped at the margins | Placed as on the printed letterhead: logo, contact details, lines across the sheet, mark and registration line |
| LLPIN and limited liability | Only in the *letterhead* style | In every style, as section 21 of the LLP Act, 2008 asks for on invoices |
| Old information | Not noticed | Work nobody has touched for 7 days turns red |
| Checking what staff mark as done | Not possible | Five finished pieces of work a week, picked by chance, to ask the proof for |
| Telling clients | Only asking for documents | **Tell the client** writes a WhatsApp message with the state of all their work, without fees |

## What moves by itself

- When the last document comes, *waiting for client* becomes *in progress*. When you ask a client for documents, the work becomes *waiting for client*.
- Nothing else is decided by the software. The checks only point things out, and messages to clients are sent by a person.

## Good to know

- **It works in the office only.** A phone opens it on the office Wi-Fi, not outside. For outside, take the printed list along, or save it as a PDF.
- **Legal due dates** were looked up on 31 December 2026. The software does not learn of extensions or changes in law by itself: move the date when one is notified. After 60 days it asks you to compare the dates with the portals again.
- **Not in the list:** the quarterly TCS statement (sources disagree on its date), professional tax, and company forms. Add those you need under *Edit the dates*. A date that falls on a Sunday is not shifted.
- **The calendar file** does not update itself. After an extension, load it again; it changes the same entries.
- **Two entries of one client are not joined** by the software. Decide which to keep, make its details complete, and delete the other. Its old bills stay.
- **Staff see every client's name, mobile number and work** on the staff desk, so that anyone can answer. Allowing the first staff computer switches the desk on.
- **If you now use the software on a second computer**, allow it once after the update: open the software there, ask to connect, and press *Billing too* on the main computer. Computers that were approved for attendance stay connected, for the staff pages only.
- **Client folders hold copies of the bills.** They are ordinary folders on the main computer, which the software cannot guard. Do not share them on the network, and do not let staff work on the main computer under your Windows login.
- **The main computer must stay on and awake.** When it is off or asleep, the other computers say that it is not answering, and carry on when it is back.

## Not tried yet

These need a real computer: installing 1.1.0 on Windows, updating an installed 0.6.0 there, printing on your own printer, and real computers on your office
network. Several computers were tried here as separate connections to one server. The update itself was tried
with sample data made in 0.6.0.
