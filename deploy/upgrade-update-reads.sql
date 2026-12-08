-- Tracks, per user, when they last looked at the "Updates" pad on the Overview page, so new task
-- activity (on tasks they gave or tasks given to them) can be shown as unread until they say they've
-- seen it. Run once on the server (same way as the other deploy\upgrade-*.sql scripts).
IF OBJECT_ID('dbo.update_reads') IS NULL
BEGIN
  CREATE TABLE dbo.update_reads (
    user_id      UNIQUEIDENTIFIER NOT NULL CONSTRAINT PK_update_reads PRIMARY KEY CONSTRAINT FK_update_reads_user REFERENCES dbo.users(id),
    last_seen_at DATETIME2        NOT NULL CONSTRAINT DF_update_reads_seen DEFAULT SYSUTCDATETIME()
  );
END
GO
SELECT 'OK' AS result, OBJECT_ID('dbo.update_reads') AS update_reads_table;
