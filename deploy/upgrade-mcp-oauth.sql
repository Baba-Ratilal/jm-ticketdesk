-- Lets Claude (or any other MCP client) connect to To Do Desk as a specific signed-in person,
-- using standard OAuth 2.1 + PKCE: a one-time "Allow" on /oauth/authorize, then a short-lived
-- access token the client refreshes on its own. No passwords are ever shared with the client.
-- Run once in SSMS before deploying the build that adds the connector.

IF OBJECT_ID('dbo.oauth_clients') IS NULL
BEGIN
  CREATE TABLE dbo.oauth_clients (
    client_id     VARCHAR(64)   NOT NULL CONSTRAINT PK_oauth_clients PRIMARY KEY,
    name          NVARCHAR(200) NULL,
    redirect_uris NVARCHAR(2000) NOT NULL,
    created_at    DATETIME2     NOT NULL CONSTRAINT DF_oauth_clients_created DEFAULT SYSUTCDATETIME()
  );
END
GO

IF OBJECT_ID('dbo.oauth_codes') IS NULL
BEGIN
  CREATE TABLE dbo.oauth_codes (
    id                  BIGINT IDENTITY(1,1) NOT NULL CONSTRAINT PK_oauth_codes PRIMARY KEY,
    code_hash           CHAR(64)       NOT NULL,
    client_id           VARCHAR(64)    NOT NULL,
    user_id             UNIQUEIDENTIFIER NOT NULL CONSTRAINT FK_oauth_codes_user REFERENCES dbo.users(id) ON DELETE CASCADE,
    redirect_uri        NVARCHAR(1000) NOT NULL,
    scope               NVARCHAR(500)  NULL,
    code_challenge      VARCHAR(128)   NOT NULL,
    used                BIT            NOT NULL CONSTRAINT DF_oauth_codes_used DEFAULT 0,
    expires_at          DATETIME2      NOT NULL,
    created_at          DATETIME2      NOT NULL CONSTRAINT DF_oauth_codes_created DEFAULT SYSUTCDATETIME()
  );
  CREATE UNIQUE INDEX IX_oauth_codes_hash ON dbo.oauth_codes(code_hash);
END
GO

IF OBJECT_ID('dbo.oauth_tokens') IS NULL
BEGIN
  CREATE TABLE dbo.oauth_tokens (
    id                  BIGINT IDENTITY(1,1) NOT NULL CONSTRAINT PK_oauth_tokens PRIMARY KEY,
    access_hash         CHAR(64)      NOT NULL,
    refresh_hash        CHAR(64)      NULL,
    client_id           VARCHAR(64)   NOT NULL,
    user_id             UNIQUEIDENTIFIER NOT NULL CONSTRAINT FK_oauth_tokens_user REFERENCES dbo.users(id) ON DELETE CASCADE,
    scope               NVARCHAR(500) NULL,
    access_expires_at   DATETIME2     NOT NULL,
    refresh_expires_at  DATETIME2     NULL,
    revoked             BIT           NOT NULL CONSTRAINT DF_oauth_tokens_revoked DEFAULT 0,
    created_at          DATETIME2     NOT NULL CONSTRAINT DF_oauth_tokens_created DEFAULT SYSUTCDATETIME(),
    last_used_at        DATETIME2     NULL
  );
  CREATE UNIQUE INDEX IX_oauth_tokens_access ON dbo.oauth_tokens(access_hash);
  CREATE UNIQUE INDEX IX_oauth_tokens_refresh ON dbo.oauth_tokens(refresh_hash) WHERE refresh_hash IS NOT NULL;
  CREATE INDEX IX_oauth_tokens_user ON dbo.oauth_tokens(user_id);
END
GO

-- housekeeping: drop anything long expired so these tables don't grow forever
DELETE FROM dbo.oauth_codes WHERE expires_at < DATEADD(day, -1, SYSUTCDATETIME());
DELETE FROM dbo.oauth_tokens WHERE revoked = 1 AND created_at < DATEADD(day, -30, SYSUTCDATETIME());
GO
