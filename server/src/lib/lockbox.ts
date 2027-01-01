import crypto from "node:crypto";
import { promisify } from "node:util";
import { HttpError } from "./errors.js";

/**
 * Backups locked with a password.
 *
 * The password itself is never stored. From it a key pair is worked out: the software keeps only the public half (with the
 * random salt), which can lock a backup but not open one. Opening needs the password again. So the daily backup can run
 * by itself, and neither this PC's settings nor a backup file gives the password away.
 *
 * A locked file: the word ARATABK1, the salt (16), a one-time public key (32), the nonce (12), the tag (16), the contents.
 */
const scrypt = promisify(crypto.scrypt) as (p: string, salt: Buffer, len: number, o: crypto.ScryptOptions) => Promise<Buffer>;
const MAGIC = Buffer.from("ARATABK1");
const PRIVATE_HEAD = Buffer.from("302e020100300506032b656e04220420", "hex");
const PUBLIC_HEAD = Buffer.from("302a300506032b656e032100", "hex");
const START = MAGIC.length + 16 + 32 + 12 + 16;

export interface LockKey { salt: string; pub: string }

async function privateKey(password: string, salt: Buffer): Promise<crypto.KeyObject> {
  const seed = await scrypt(password.normalize("NFKC"), salt, 32, { N: 2 ** 16, r: 8, p: 1, maxmem: 128 * 1024 * 1024 });
  return crypto.createPrivateKey({ key: Buffer.concat([PRIVATE_HEAD, seed]), format: "der", type: "pkcs8" });
}
const rawPublic = (k: crypto.KeyObject) => crypto.createPublicKey(k).export({ format: "der", type: "spki" }).subarray(PUBLIC_HEAD.length);
const publicFrom = (raw: Buffer) => crypto.createPublicKey({ key: Buffer.concat([PUBLIC_HEAD, raw]), format: "der", type: "spki" });
const contentKey = (shared: Buffer, once: Buffer, pub: Buffer) => Buffer.from(crypto.hkdfSync("sha256", shared, Buffer.concat([once, pub]), "arata-backup-v1", 32));

export async function makeLock(password: string): Promise<LockKey> {
  const salt = crypto.randomBytes(16);
  return { salt: salt.toString("base64"), pub: rawPublic(await privateKey(password, salt)).toString("base64") };
}
/** Whether this is the password the lock was made with. */
export async function opensLock(password: string, lock: LockKey): Promise<boolean> {
  return crypto.timingSafeEqual(rawPublic(await privateKey(password, Buffer.from(lock.salt, "base64"))), Buffer.from(lock.pub, "base64"));
}

export function lockFile(data: Buffer, lock: LockKey): Buffer {
  const [salt, pub] = [Buffer.from(lock.salt, "base64"), Buffer.from(lock.pub, "base64")];
  const once = crypto.generateKeyPairSync("x25519").privateKey;
  const oncePub = rawPublic(once);
  const key = contentKey(crypto.diffieHellman({ privateKey: once, publicKey: publicFrom(pub) }), oncePub, pub);
  const nonce = crypto.randomBytes(12);
  const c = crypto.createCipheriv("aes-256-gcm", key, nonce);
  c.setAAD(Buffer.concat([MAGIC, salt, oncePub]));
  const body = Buffer.concat([c.update(data), c.final()]);
  return Buffer.concat([MAGIC, salt, oncePub, nonce, c.getAuthTag(), body]);
}

export const isLocked = (b: Buffer) => b.length > START && b.subarray(0, MAGIC.length).equals(MAGIC);

export async function openLocked(b: Buffer, password: string): Promise<Buffer> {
  let at = MAGIC.length;
  const take = (n: number) => b.subarray(at, (at += n));
  const [salt, oncePub, nonce, tag] = [take(16), take(32), take(12), take(16)];
  const own = await privateKey(password, salt);
  const key = contentKey(crypto.diffieHellman({ privateKey: own, publicKey: publicFrom(oncePub) }), oncePub, rawPublic(own));
  const d = crypto.createDecipheriv("aes-256-gcm", key, nonce);
  d.setAAD(Buffer.concat([MAGIC, salt, oncePub]));
  d.setAuthTag(tag);
  try {
    return Buffer.concat([d.update(b.subarray(at)), d.final()]);
  } catch {
    throw new HttpError(400, "That password does not open this backup. A backup opens with the password that was set when it was made.");
  }
}
