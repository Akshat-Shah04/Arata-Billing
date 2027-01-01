import type { Db } from "../db/index.js";
import { fillKinds } from "./clientImport.js";

/** What an update can't do in SQL because the values are stored encrypted. Runs at every start and does nothing the second time. */
export async function finishUpdate(db: Db): Promise<void> {
  const kinds = await fillKinds(db);
  // Payslips made before version 1.1.1 read the account number from the employee. From now on they keep its last four digits.
  const lines = (await db.query<{ id: number; bank: string | null }>("SELECT l.id, e.bank_account_number AS bank FROM payroll_lines l JOIN employees e ON e.id = l.employee_id WHERE NOT l.kept")).rows;
  for (const l of lines) await db.query("UPDATE payroll_lines SET bank_last4 = $2, kept = TRUE WHERE id = $1", [l.id, l.bank?.slice(-4) ?? null]);
  if (kinds || lines.length) console.log(`update finished: ${kinds} kinds of clients, ${lines.length} payslips`);
}
