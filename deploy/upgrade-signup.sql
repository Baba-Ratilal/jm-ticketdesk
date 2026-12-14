-- Self sign-up: a person enters their own details, confirms their work email with a mailed code,
-- and an account is created for them with an auto-generated User ID (initials + number, e.g. RM001).
-- Run once in SSMS before deploying the build that adds the /signup page. Safe to run again.

IF OBJECT_ID('dbo.signups') IS NULL
BEGIN
  CREATE TABLE dbo.signups (
    id            UNIQUEIDENTIFIER NOT NULL CONSTRAINT DF_signups_id DEFAULT NEWID() CONSTRAINT PK_signups PRIMARY KEY,
    email         NVARCHAR(256)    NOT NULL,
    full_name     NVARCHAR(200)    NOT NULL,
    phone         NVARCHAR(30)     NULL,
    unit          NVARCHAR(100)    NULL,
    department    NVARCHAR(100)    NULL,
    designation   NVARCHAR(100)    NULL,
    password_hash NVARCHAR(200)    NOT NULL,
    code_hash     CHAR(64)         NOT NULL,
    attempts      INT              NOT NULL CONSTRAINT DF_signups_attempts DEFAULT 0,
    expires_at    DATETIME2        NOT NULL,
    created_at    DATETIME2        NOT NULL CONSTRAINT DF_signups_created DEFAULT SYSUTCDATETIME()
  );
  CREATE INDEX IX_signups_email ON dbo.signups(email);
END
GO

-- housekeeping: a pending sign-up nobody ever confirmed doesn't need to stick around
DELETE FROM dbo.signups WHERE created_at < DATEADD(day, -1, SYSUTCDATETIME());
GO
