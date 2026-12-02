-- "Forgot password" reset codes. Run once on the server (same way as the other deploy\upgrade-*.sql scripts):
--   sqlcmd -S <server> -d <database> -E -i deploy\upgrade-password-reset.sql
IF OBJECT_ID('dbo.password_resets') IS NULL
BEGIN
  CREATE TABLE dbo.password_resets (
    id         UNIQUEIDENTIFIER NOT NULL CONSTRAINT DF_pwreset_id DEFAULT NEWID() CONSTRAINT PK_password_resets PRIMARY KEY,
    user_id    UNIQUEIDENTIFIER NOT NULL CONSTRAINT FK_pwreset_user REFERENCES dbo.users(id) ON DELETE CASCADE,
    code_hash  CHAR(64)         NOT NULL,      -- only a keyed hash of the code is kept
    expires_at DATETIME2        NOT NULL,
    attempts   INT              NOT NULL CONSTRAINT DF_pwreset_attempts DEFAULT 0,
    used       BIT              NOT NULL CONSTRAINT DF_pwreset_used DEFAULT 0,
    created_at DATETIME2        NOT NULL CONSTRAINT DF_pwreset_created DEFAULT SYSUTCDATETIME()
  );
  CREATE INDEX IX_password_resets_user ON dbo.password_resets(user_id, created_at DESC);
END
GO
-- old codes are useless after a day
DELETE FROM dbo.password_resets WHERE created_at < DATEADD(day, -1, SYSUTCDATETIME());
GO
SELECT 'OK' AS result, OBJECT_ID('dbo.password_resets') AS reset_table;
