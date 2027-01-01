-- v0.6: PAN, bank account numbers and the mail password are stored encrypted (lib/vault.ts). The key is a file on this PC, outside
-- the database. Here is a copy of it that only opens with the administrator's login password, so that a backup can be used on
-- another PC. The values themselves are encrypted when the software starts, because a database update can't reach the key.
ALTER TABLE users ADD COLUMN data_key_wrap TEXT;
