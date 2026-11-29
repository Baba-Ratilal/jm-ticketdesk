-- JM To-Do Manager: department on every task (the list is the Departments master). Safe to run more than once.
IF COL_LENGTH('dbo.tasks','department') IS NULL
  ALTER TABLE dbo.tasks ADD department NVARCHAR(100) NULL;
GO
-- existing tasks get the department of the person they were given to
UPDATE t SET department = u.department FROM dbo.tasks t JOIN dbo.users u ON u.id = t.assigned_to WHERE t.department IS NULL AND u.department IS NOT NULL;
GO
SELECT 'OK' AS result, (SELECT COUNT(*) FROM dbo.tasks WHERE department IS NOT NULL) AS tasks_with_department;
