-- JM To-Do Manager: more admin-managed lists -- ticket priorities, task statuses, mobile types, laptop / PC types.
-- Safe to run more than once. Run in SSMS against the ticketdesk database BEFORE updating the app.
SET NOCOUNT ON;
GO
-- 1. allow the new lists in the masters table
IF EXISTS (SELECT 1 FROM sys.check_constraints WHERE name='CK_masters_kind')
  ALTER TABLE dbo.masters DROP CONSTRAINT CK_masters_kind;
GO
ALTER TABLE dbo.masters ADD CONSTRAINT CK_masters_kind
  CHECK (kind IN ('unit','department','designation','it_category','erp_category','erp_module','task_source','task_status','priority','mobile_type','laptop_type'));
GO
-- 2. priorities and task statuses are no longer fixed in the database (the app checks them against the Masters lists)
IF EXISTS (SELECT 1 FROM sys.check_constraints WHERE name='CK_tickets_priority') ALTER TABLE dbo.tickets DROP CONSTRAINT CK_tickets_priority;
IF EXISTS (SELECT 1 FROM sys.check_constraints WHERE name='CK_issues_priority')  ALTER TABLE dbo.issues  DROP CONSTRAINT CK_issues_priority;
IF OBJECT_ID('dbo.tasks') IS NOT NULL AND EXISTS (SELECT 1 FROM sys.check_constraints WHERE name='CK_tasks_status') ALTER TABLE dbo.tasks DROP CONSTRAINT CK_tasks_status;
GO
-- 3. room for longer names
IF COL_LENGTH('dbo.tickets','priority') < 60 ALTER TABLE dbo.tickets ALTER COLUMN priority NVARCHAR(30) NOT NULL;
IF COL_LENGTH('dbo.issues','priority')  < 60 ALTER TABLE dbo.issues  ALTER COLUMN priority NVARCHAR(30) NOT NULL;
IF OBJECT_ID('dbo.tasks') IS NOT NULL AND COL_LENGTH('dbo.tasks','status') < 80
BEGIN
  DROP INDEX IX_tasks_to ON dbo.tasks;
  ALTER TABLE dbo.tasks ALTER COLUMN status NVARCHAR(40) NOT NULL;
  CREATE INDEX IX_tasks_to ON dbo.tasks(assigned_to, status);
END
GO
-- 4. starting values (only added when missing; your own edits are never overwritten)
DECLARE @seed TABLE (kind NVARCHAR(20), value NVARCHAR(100), sort_order INT);
INSERT INTO @seed VALUES
  (N'priority', N'Low', 10), (N'priority', N'Medium', 20), (N'priority', N'High', 30), (N'priority', N'Critical', 40),
  (N'task_status', N'Open', 10), (N'task_status', N'In Progress', 20), (N'task_status', N'Stuck - Need Help', 30),
  (N'task_status', N'Done', 40), (N'task_status', N'Not mine', 50),
  (N'mobile_type', N'Android', 10), (N'mobile_type', N'Non-Android', 20),
  (N'laptop_type', N'Laptop', 10), (N'laptop_type', N'Desktop PC', 20), (N'laptop_type', N'Workstation', 30);
INSERT INTO dbo.masters (kind, value, sort_order)
SELECT s.kind, s.value, s.sort_order FROM @seed s
 WHERE NOT EXISTS (SELECT 1 FROM dbo.masters m WHERE m.kind = s.kind AND m.value = s.value);
GO
SELECT 'OK' AS result,
       (SELECT COUNT(*) FROM dbo.masters WHERE kind='priority') AS priorities,
       (SELECT COUNT(*) FROM dbo.masters WHERE kind='task_status') AS task_statuses,
       (SELECT COUNT(*) FROM dbo.masters WHERE kind IN ('mobile_type','laptop_type')) AS device_types;
