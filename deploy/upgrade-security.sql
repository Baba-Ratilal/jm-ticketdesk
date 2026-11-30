-- JM To-Do Manager: sign-in codes (two-step sign-in by email). Safe to run more than once.
-- Run in SSMS against the ticketdesk database BEFORE updating the app.
IF OBJECT_ID('dbo.login_otps') IS NULL
BEGIN
  CREATE TABLE dbo.login_otps (
    id         UNIQUEIDENTIFIER NOT NULL CONSTRAINT DF_otp_id DEFAULT NEWID() CONSTRAINT PK_login_otps PRIMARY KEY,
    user_id    UNIQUEIDENTIFIER NOT NULL CONSTRAINT FK_otp_user REFERENCES dbo.users(id) ON DELETE CASCADE,
    code_hash  CHAR(64)         NOT NULL,      -- only a keyed hash of the code is kept
    expires_at DATETIME2        NOT NULL,
    attempts   INT              NOT NULL CONSTRAINT DF_otp_attempts DEFAULT 0,
    used       BIT              NOT NULL CONSTRAINT DF_otp_used DEFAULT 0,
    created_at DATETIME2        NOT NULL CONSTRAINT DF_otp_created DEFAULT SYSUTCDATETIME()
  );
  CREATE INDEX IX_login_otps_user ON dbo.login_otps(user_id, created_at DESC);
END
GO
-- old codes are useless after a day
DELETE FROM dbo.login_otps WHERE created_at < DATEADD(day, -1, SYSUTCDATETIME());
GO
SELECT 'OK' AS result, OBJECT_ID('dbo.login_otps') AS otp_table;
