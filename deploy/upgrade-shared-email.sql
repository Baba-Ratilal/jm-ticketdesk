-- JM To-Do Manager: allow the same email address on two or three people (shared mailbox). Safe to run more than once.
-- Sign-in is by user ID, and every sign-in code mail names the user ID it belongs to.
IF EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'UX_users_email' AND object_id = OBJECT_ID('dbo.users'))
  DROP INDEX UX_users_email ON dbo.users;
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_users_email' AND object_id = OBJECT_ID('dbo.users'))
  CREATE INDEX IX_users_email ON dbo.users(email) WHERE email IS NOT NULL;
GO
SELECT 'OK' AS result, (SELECT COUNT(*) FROM sys.indexes WHERE name = 'UX_users_email' AND object_id = OBJECT_ID('dbo.users')) AS unique_index_left;
