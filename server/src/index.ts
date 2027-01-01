import { keepFast } from "./lib/keepFast.js";
import { finishUpdate } from "./lib/finishUpdate.js";
import { config } from "./config.js"; // first: it loads .env before anything reads NODE_ENV
import { createApp } from "./app.js";
import { backupBeforeUpdate, createBackups } from "./lib/backups.js";
import { createClientFiles } from "./lib/clientFiles.js";
import { applyFirmDetails } from "./lib/firmDetails.js";
import { createSmtpMailer } from "./lib/mailer.js";
import { startRepeatSchedule } from "./lib/repeats.js";
import { startRegularWork } from "./lib/regularWork.js";
import { startReminderSchedule } from "./lib/reminders.js";
import { prepareVault, wipeOldCopies } from "./lib/vault.js";
import { startUpdateSchedule } from "./lib/updates.js";
import { connect, migrate } from "./db/index.js";

const db = await connect(config.databaseUrl);
await migrate(db, async () => {
  const file = await backupBeforeUpdate(db, config.backupDir);
  if (file) console.log(`updating the database; a copy from before is in ${file}`);
});
const sealed = await prepareVault(db);
if (sealed) {
  console.log(`PAN, account numbers and mail password encrypted: ${sealed} values`);
  await wipeOldCopies(db);
}
await finishUpdate(db);
const filled = await applyFirmDetails(db, config.brandDir);
if (filled.length) console.log(`firm details filled in: ${filled.join(", ")}`);

const files = createClientFiles(db, config.clientFilesDir);
const backups = createBackups(db, { dir: config.backupDir, clientFilesDir: config.clientFilesDir, protectedDirs: [config.dataDir] });

const mailer = createSmtpMailer(db);
const server = createApp(db, files, backups, mailer).listen(config.port, (err?: Error) => {
  // Express hands a failed start (such as the port already being in use) to this callback. Stop, so that a second copy
  // never carries on unseen in the background, sending the same reminder emails or writing to the same database.
  if (err) {
    console.error(`Could not start on port ${config.port}: ${err.message}`);
    process.exit(1);
  }
  console.log(`Billing API running on http://localhost:${config.port}`);
  if (config.clientFilesDir) console.log(`Client folders: ${config.clientFilesDir}`);

  // Bring every client's folder up to date at startup (creates folders for existing clients,
  // and repairs anything that was deleted or never written). Runs in the background.
  void files.syncAll().then((n) => config.clientFilesDir && console.log(`client folders checked: ${n}`));

  // Back up now if the last backup is about a day old, then every 24 hours.
  backups.startSchedule();

  keepFast(db);

  // Repeat bills that have fallen due.
  startRepeatSchedule(db, files);

  // Regular work, such as a monthly return, whose period has ended.
  startRegularWork(db);

  // Payment reminder emails, once a day, when switched on under Reminders.
  startReminderSchedule(db, mailer);

  // Looks once a day whether a newer version is out, when an address for that is set.
  startUpdateSchedule(db, config.updateUrl);
});

async function shutdown() {
  server.close();
  await db.close();
  process.exit(0);
}
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
process.on("SIGBREAK", shutdown); // Windows: sent when the service is stopped
