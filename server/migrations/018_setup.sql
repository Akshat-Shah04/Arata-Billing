-- v0.5: the setup check. A firm that already sends email is not asked to test it again; if it has in fact stopped working,
-- the next email that fails says so.
INSERT INTO settings (key, value)
SELECT 'mail_ok_at', now()::text
WHERE EXISTS (SELECT 1 FROM settings WHERE key = 'smtp_host' AND value <> '') AND EXISTS (SELECT 1 FROM settings WHERE key = 'smtp_from' AND value <> '')
ON CONFLICT (key) DO NOTHING;
