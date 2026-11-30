-- JM To-Do Manager: a person can have more than one manager. Safe to run more than once.
-- Run in SSMS against the ticketdesk database BEFORE updating the app.
IF OBJECT_ID('dbo.user_managers') IS NULL
BEGIN
  CREATE TABLE dbo.user_managers (
    user_id    UNIQUEIDENTIFIER NOT NULL CONSTRAINT FK_um_user    REFERENCES dbo.users(id) ON DELETE CASCADE,
    manager_id UNIQUEIDENTIFIER NOT NULL CONSTRAINT FK_um_manager REFERENCES dbo.users(id),
    created_at DATETIME2        NOT NULL CONSTRAINT DF_um_created DEFAULT SYSUTCDATETIME(),
    CONSTRAINT PK_user_managers PRIMARY KEY (user_id, manager_id),
    CONSTRAINT CK_um_self CHECK (user_id <> manager_id)
  );
  CREATE INDEX IX_um_manager ON dbo.user_managers(manager_id);
END
GO
-- carry over the single manager every person already had
IF COL_LENGTH('dbo.users','manager_id') IS NOT NULL
  EXEC('INSERT INTO dbo.user_managers (user_id, manager_id)
        SELECT u.id, u.manager_id FROM dbo.users u
         WHERE u.manager_id IS NOT NULL AND u.manager_id <> u.id
           AND NOT EXISTS (SELECT 1 FROM dbo.user_managers x WHERE x.user_id = u.id AND x.manager_id = u.manager_id)');
GO
SELECT 'OK' AS result, (SELECT COUNT(*) FROM dbo.user_managers) AS manager_links;
