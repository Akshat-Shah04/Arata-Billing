import readline from "node:readline/promises";
import { config } from "../config.js";
import { connect, migrate } from "../db/index.js";
import { prepareVault } from "../lib/vault.js";
import { administrators, recoverAdmin } from "../lib/recoverAdmin.js";

// Sets a new administrator password, asking for it in this window. Run by tools\reset-password.cmd, which stops the
// service first (the embedded database can be open in one program at a time) and starts it again afterwards.
// The embedded database must never be opened by two programs at once: wait until the software has really closed.
const running = () => fetch(`http://127.0.0.1:${config.port}/api/health`, { signal: AbortSignal.timeout(1500) }).then((r) => r.ok, () => false);
for (let tries = 0; await running(); tries++) {
  if (tries === 20) {
    console.error("\nThe software is still running, so nothing was changed. Restart the computer and try again.");
    process.exit(1);
  }
  await new Promise((r) => setTimeout(r, 1000));
}

const db = await connect(config.databaseUrl);
const ask = readline.createInterface({ input: process.stdin, output: process.stdout });
let failed = true;
try {
  await migrate(db);
  await prepareVault(db);
  const all = await administrators(db);
  const admins = config.app.singleAdmin ? all.slice(0, 1) : all;
  if (!admins.length) throw new Error("There is no administrator account in this database.");
  let who = admins[0];
  if (admins.length > 1) {
    console.log("\nAdministrators:");
    admins.forEach((a, i) => console.log(`  ${i + 1}. ${a.full_name} (${a.username})`));
    const n = Number(await ask.question("\nType the number of the one whose password was lost: "));
    if (!admins[n - 1]) throw new Error("That is not one of the numbers above.");
    who = admins[n - 1];
  }
  console.log(`\nNew password for ${who.full_name}. Your username is: ${who.username}`);
  for (;;) {
    const first = (await ask.question("\nType a new password (at least 8 characters) and press Enter: ")).trim();
    if (first.length < 8) { console.log("That is too short. Please try again."); continue; }
    if (first !== (await ask.question("Type it once more and press Enter: ")).trim()) { console.log("The two are not the same. Please try again."); continue; }
    await recoverAdmin(db, who.id, first);
    break;
  }
  console.log(`\nDone. Log in as "${who.username}" with the new password. Write it down and keep it safe.`);
  failed = false;
} catch (e) {
  console.error(`\nThe password was NOT changed: ${(e as Error).message}`);
} finally {
  ask.close();
  await db.close();
}
process.exit(failed ? 1 : 0);
