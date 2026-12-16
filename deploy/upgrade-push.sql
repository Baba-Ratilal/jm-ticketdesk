-- Real push notifications (an alert on the phone even with the app closed) for the Android app,
-- via Firebase Cloud Messaging. Run once in SSMS before deploying the build that adds this.

IF OBJECT_ID('dbo.push_tokens') IS NULL
BEGIN
  CREATE TABLE dbo.push_tokens (
    id         BIGINT IDENTITY(1,1) NOT NULL CONSTRAINT PK_push_tokens PRIMARY KEY,
    user_id    UNIQUEIDENTIFIER NOT NULL CONSTRAINT FK_push_tokens_user REFERENCES dbo.users(id) ON DELETE CASCADE,
    token      NVARCHAR(400)    NOT NULL,
    platform   NVARCHAR(20)     NOT NULL CONSTRAINT DF_push_tokens_platform DEFAULT 'android',
    created_at DATETIME2        NOT NULL CONSTRAINT DF_push_tokens_created DEFAULT SYSUTCDATETIME(),
    updated_at DATETIME2        NOT NULL CONSTRAINT DF_push_tokens_updated DEFAULT SYSUTCDATETIME()
  );
  CREATE UNIQUE INDEX IX_push_tokens_token ON dbo.push_tokens(token);
  CREATE INDEX IX_push_tokens_user ON dbo.push_tokens(user_id);
END
GO
