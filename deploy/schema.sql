-- ============================================================
-- JM TicketDesk (office server) — tables
-- Run this in SSMS while connected to the TicketDesk database
-- (after running sql-setup.sql). Safe to run once on an empty database.
-- ============================================================

CREATE TABLE dbo.users (
  id          UNIQUEIDENTIFIER NOT NULL CONSTRAINT DF_users_id DEFAULT NEWID() CONSTRAINT PK_users PRIMARY KEY,
  login_id    NVARCHAR(100)    NULL,        -- the ERP user ID people sign in with; always lower case
  email       NVARCHAR(256)    NULL,        -- optional; only used for email alerts; always lower case
  full_name   NVARCHAR(200)    NULL,
  role        NVARCHAR(10)     NOT NULL CONSTRAINT DF_users_role DEFAULT 'user'
              CONSTRAINT CK_users_role CHECK (role IN ('user','agent','admin')),   -- agent = IT team member
  phone       NVARCHAR(20)     NULL,        -- shown to the requester when a ticket is assigned
  unit        NVARCHAR(100)    NULL,
  department  NVARCHAR(100)    NULL,
  active      BIT              NOT NULL CONSTRAINT DF_users_active DEFAULT 1,
  source      NVARCHAR(10)     NOT NULL CONSTRAINT DF_users_source DEFAULT 'local'
              CONSTRAINT CK_users_source CHECK (source IN ('local','erp')),        -- erp = kept in step by the nightly sync
  password_hash   NVARCHAR(300) NULL,       -- TicketDesk's own salted hash (never the password itself)
  erp_secret      NVARCHAR(500) NULL,       -- the ERP's own stored hash, when it only gives us a hash
  erp_synced_at   DATETIME2     NULL,
  must_change_password BIT      NOT NULL CONSTRAINT DF_users_mustchg DEFAULT 0,  -- set when an admin creates or resets the account
  failed_attempts INT           NOT NULL CONSTRAINT DF_users_failed DEFAULT 0,
  locked_until    DATETIME2     NULL,
  created_at  DATETIME2        NOT NULL CONSTRAINT DF_users_created DEFAULT SYSUTCDATETIME(),
  last_login  DATETIME2        NULL
);
CREATE UNIQUE INDEX UX_users_login_id ON dbo.users(login_id) WHERE login_id IS NOT NULL;
CREATE INDEX IX_users_email ON dbo.users(email) WHERE email IS NOT NULL;   -- not unique: a shared mailbox is allowed
GO

CREATE TABLE dbo.tickets (
  id           UNIQUEIDENTIFIER NOT NULL CONSTRAINT DF_tickets_id DEFAULT NEWID() CONSTRAINT PK_tickets PRIMARY KEY,
  ticket_no    BIGINT IDENTITY(1001,1) NOT NULL CONSTRAINT UQ_tickets_no UNIQUE,
  type         NVARCHAR(10)   NOT NULL CONSTRAINT CK_tickets_type CHECK (type IN ('IT','ERP')),
  category     NVARCHAR(100)  NOT NULL,
  priority     NVARCHAR(10)   NOT NULL CONSTRAINT DF_tickets_priority DEFAULT 'Medium'
               CONSTRAINT CK_tickets_priority CHECK (priority IN ('Low','Medium','High','Critical')),
  status       NVARCHAR(20)   NOT NULL CONSTRAINT DF_tickets_status DEFAULT 'Open'
               CONSTRAINT CK_tickets_status CHECK (status IN ('Open','In Progress','On Hold','Resolved','Closed')),
  title        NVARCHAR(150)  NOT NULL,
  description  NVARCHAR(MAX)  NOT NULL,
  unit         NVARCHAR(100)  NULL,
  department   NVARCHAR(100)  NULL,
  erp_module   NVARCHAR(100)  NULL,
  erp_screen   NVARCHAR(150)  NULL,
  created_by   UNIQUEIDENTIFIER NOT NULL CONSTRAINT FK_tickets_created_by REFERENCES dbo.users(id),
  assigned_to  UNIQUEIDENTIFIER NULL CONSTRAINT FK_tickets_assigned_to REFERENCES dbo.users(id),
  created_at   DATETIME2      NOT NULL CONSTRAINT DF_tickets_created DEFAULT SYSUTCDATETIME(),
  updated_at   DATETIME2      NOT NULL CONSTRAINT DF_tickets_updated DEFAULT SYSUTCDATETIME(),
  resolved_at  DATETIME2      NULL,
  target_date  DATE           NULL,     -- promised date, set by the IT team / admin; drives on-time delivery %
  target_time  TIME(0)        NULL      -- optional promised time on that date
);
CREATE INDEX IX_tickets_created_by  ON dbo.tickets(created_by);
CREATE INDEX IX_tickets_assigned_to ON dbo.tickets(assigned_to);
CREATE INDEX IX_tickets_status      ON dbo.tickets(status);
GO

CREATE TABLE dbo.ticket_comments (
  id         UNIQUEIDENTIFIER NOT NULL CONSTRAINT DF_comments_id DEFAULT NEWID() CONSTRAINT PK_comments PRIMARY KEY,
  ticket_id  UNIQUEIDENTIFIER NOT NULL CONSTRAINT FK_comments_ticket REFERENCES dbo.tickets(id),
  author_id  UNIQUEIDENTIFIER NOT NULL CONSTRAINT FK_comments_author REFERENCES dbo.users(id),
  body       NVARCHAR(MAX)    NOT NULL,
  internal   BIT              NOT NULL CONSTRAINT DF_comments_internal DEFAULT 0,  -- staff-only note (IT team + admins)
  created_at DATETIME2        NOT NULL CONSTRAINT DF_comments_created DEFAULT SYSUTCDATETIME()
);
CREATE INDEX IX_comments_ticket ON dbo.ticket_comments(ticket_id);
GO

CREATE TABLE dbo.ticket_attachments (
  id          UNIQUEIDENTIFIER NOT NULL CONSTRAINT DF_att_id DEFAULT NEWID() CONSTRAINT PK_att PRIMARY KEY,
  ticket_id   UNIQUEIDENTIFIER NOT NULL CONSTRAINT FK_att_ticket REFERENCES dbo.tickets(id),
  comment_id  UNIQUEIDENTIFIER NULL CONSTRAINT FK_att_comment REFERENCES dbo.ticket_comments(id),
  stored_name NVARCHAR(100)    NOT NULL,   -- file name on disk, inside UPLOAD_DIR\<ticket id>\
  file_name   NVARCHAR(200)    NOT NULL,   -- original name, for display only
  mime        NVARCHAR(50)     NOT NULL,
  size_bytes  INT              NOT NULL,
  uploaded_by UNIQUEIDENTIFIER NOT NULL CONSTRAINT FK_att_user REFERENCES dbo.users(id),
  created_at  DATETIME2        NOT NULL CONSTRAINT DF_att_created DEFAULT SYSUTCDATETIME()
);
CREATE INDEX IX_att_ticket ON dbo.ticket_attachments(ticket_id);
GO

CREATE TABLE dbo.ticket_events (
  id         UNIQUEIDENTIFIER NOT NULL CONSTRAINT DF_events_id DEFAULT NEWID() CONSTRAINT PK_events PRIMARY KEY,
  ticket_id  UNIQUEIDENTIFIER NOT NULL CONSTRAINT FK_events_ticket REFERENCES dbo.tickets(id),
  actor_id   UNIQUEIDENTIFIER NULL CONSTRAINT FK_events_actor REFERENCES dbo.users(id),
  action     NVARCHAR(30)     NOT NULL,   -- created / assigned / status / priority / comment
  detail     NVARCHAR(300)    NULL,
  created_at DATETIME2        NOT NULL CONSTRAINT DF_events_created DEFAULT SYSUTCDATETIME()
);
CREATE INDEX IX_events_ticket ON dbo.ticket_events(ticket_id);
GO

-- Issues: internal tracking items for the IT team and admins (an ERP bug, a server problem, a project).
-- One issue can be linked to several tickets. Regular users never see issues.
CREATE TABLE dbo.issues (
  id          UNIQUEIDENTIFIER NOT NULL CONSTRAINT DF_issues_id DEFAULT NEWID() CONSTRAINT PK_issues PRIMARY KEY,
  issue_no    BIGINT IDENTITY(1,1) NOT NULL CONSTRAINT UQ_issues_no UNIQUE,
  type        NVARCHAR(10)   NOT NULL CONSTRAINT CK_issues_type CHECK (type IN ('IT','ERP')),
  title       NVARCHAR(150)  NOT NULL,
  description NVARCHAR(MAX)  NOT NULL CONSTRAINT DF_issues_desc DEFAULT '',
  priority    NVARCHAR(10)   NOT NULL CONSTRAINT DF_issues_priority DEFAULT 'Medium'
              CONSTRAINT CK_issues_priority CHECK (priority IN ('Low','Medium','High','Critical')),
  status      NVARCHAR(20)   NOT NULL CONSTRAINT DF_issues_status DEFAULT 'Open'
              CONSTRAINT CK_issues_status CHECK (status IN ('Open','In Progress','On Hold','Resolved','Closed')),
  erp_module  NVARCHAR(100)  NULL,
  created_by  UNIQUEIDENTIFIER NOT NULL CONSTRAINT FK_issues_created_by REFERENCES dbo.users(id),
  assigned_to UNIQUEIDENTIFIER NULL CONSTRAINT FK_issues_assigned_to REFERENCES dbo.users(id),
  created_at  DATETIME2      NOT NULL CONSTRAINT DF_issues_created DEFAULT SYSUTCDATETIME(),
  updated_at  DATETIME2      NOT NULL CONSTRAINT DF_issues_updated DEFAULT SYSUTCDATETIME(),
  resolved_at DATETIME2      NULL
);
CREATE INDEX IX_issues_status      ON dbo.issues(status);
CREATE INDEX IX_issues_assigned_to ON dbo.issues(assigned_to);
GO

CREATE TABLE dbo.issue_comments (
  id         UNIQUEIDENTIFIER NOT NULL CONSTRAINT DF_icomments_id DEFAULT NEWID() CONSTRAINT PK_icomments PRIMARY KEY,
  issue_id   UNIQUEIDENTIFIER NOT NULL CONSTRAINT FK_icomments_issue REFERENCES dbo.issues(id),
  author_id  UNIQUEIDENTIFIER NOT NULL CONSTRAINT FK_icomments_author REFERENCES dbo.users(id),
  body       NVARCHAR(MAX)    NOT NULL,
  created_at DATETIME2        NOT NULL CONSTRAINT DF_icomments_created DEFAULT SYSUTCDATETIME()
);
CREATE INDEX IX_icomments_issue ON dbo.issue_comments(issue_id);
GO

CREATE TABLE dbo.issue_tickets (
  issue_id   UNIQUEIDENTIFIER NOT NULL CONSTRAINT FK_itickets_issue REFERENCES dbo.issues(id),
  ticket_id  UNIQUEIDENTIFIER NOT NULL CONSTRAINT FK_itickets_ticket REFERENCES dbo.tickets(id),
  linked_by  UNIQUEIDENTIFIER NULL CONSTRAINT FK_itickets_user REFERENCES dbo.users(id),
  created_at DATETIME2        NOT NULL CONSTRAINT DF_itickets_created DEFAULT SYSUTCDATETIME(),
  CONSTRAINT PK_issue_tickets PRIMARY KEY (issue_id, ticket_id)
);
CREATE INDEX IX_itickets_ticket ON dbo.issue_tickets(ticket_id);
GO

CREATE TABLE dbo.issue_events (
  id         UNIQUEIDENTIFIER NOT NULL CONSTRAINT DF_ievents_id DEFAULT NEWID() CONSTRAINT PK_ievents PRIMARY KEY,
  issue_id   UNIQUEIDENTIFIER NOT NULL CONSTRAINT FK_ievents_issue REFERENCES dbo.issues(id),
  actor_id   UNIQUEIDENTIFIER NULL CONSTRAINT FK_ievents_actor REFERENCES dbo.users(id),
  action     NVARCHAR(30)     NOT NULL,
  detail     NVARCHAR(300)    NULL,
  created_at DATETIME2        NOT NULL CONSTRAINT DF_ievents_created DEFAULT SYSUTCDATETIME()
);
CREATE INDEX IX_ievents_issue ON dbo.issue_events(issue_id);
GO

-- App settings (e.g. who new IT / ERP tickets are assigned to automatically)
CREATE TABLE dbo.settings (
  k          NVARCHAR(50)  NOT NULL CONSTRAINT PK_settings PRIMARY KEY,
  v          NVARCHAR(200) NULL,
  updated_at DATETIME2     NOT NULL CONSTRAINT DF_settings_updated DEFAULT SYSUTCDATETIME()
);
GO

-- Every confirmed target date / time; the current one has superseded_at NULL, earlier ones are shown struck through.
CREATE TABLE dbo.ticket_targets (
  id            UNIQUEIDENTIFIER NOT NULL CONSTRAINT DF_ttargets_id DEFAULT NEWID() CONSTRAINT PK_ttargets PRIMARY KEY,
  ticket_id     UNIQUEIDENTIFIER NOT NULL CONSTRAINT FK_ttargets_ticket REFERENCES dbo.tickets(id),
  target_date   DATE             NOT NULL,
  target_time   TIME(0)          NULL,
  set_by        UNIQUEIDENTIFIER NULL CONSTRAINT FK_ttargets_setby REFERENCES dbo.users(id),
  set_at        DATETIME2        NULL CONSTRAINT DF_ttargets_setat DEFAULT SYSUTCDATETIME(),
  superseded_at DATETIME2        NULL,
  superseded_by UNIQUEIDENTIFIER NULL CONSTRAINT FK_ttargets_supby REFERENCES dbo.users(id)
);
CREATE INDEX IX_ttargets_ticket ON dbo.ticket_targets(ticket_id);
GO

-- MOM action points (minutes of meeting)
CREATE TABLE dbo.mom_points (
  id          UNIQUEIDENTIFIER NOT NULL CONSTRAINT DF_mom_id DEFAULT NEWID() CONSTRAINT PK_mom PRIMARY KEY,
  sr_no       BIGINT IDENTITY(1,1) NOT NULL CONSTRAINT UQ_mom_sr UNIQUE,
  mom_date    DATE            NOT NULL,
  point       NVARCHAR(1000)  NOT NULL,
  target_date DATE            NULL,
  status      NVARCHAR(20)    NOT NULL CONSTRAINT DF_mom_status DEFAULT 'Open'
              CONSTRAINT CK_mom_status CHECK (status IN ('Open','In Progress','On Hold','Done')),
  assigned_to UNIQUEIDENTIFIER NULL CONSTRAINT FK_mom_assigned REFERENCES dbo.users(id),
  remark      NVARCHAR(1000)  NULL,
  created_by  UNIQUEIDENTIFIER NULL CONSTRAINT FK_mom_created REFERENCES dbo.users(id),
  created_at  DATETIME2       NOT NULL CONSTRAINT DF_mom_created DEFAULT SYSUTCDATETIME(),
  updated_at  DATETIME2       NOT NULL CONSTRAINT DF_mom_updated DEFAULT SYSUTCDATETIME()
);
CREATE INDEX IX_mom_status ON dbo.mom_points(status);
GO

-- Date picked when raising a ticket / issue
ALTER TABLE dbo.tickets ADD raised_date DATE NULL;
ALTER TABLE dbo.issues  ADD raised_date DATE NULL;
GO

-- Closing date (set when Resolved/Closed, editable by the IT team)
ALTER TABLE dbo.tickets ADD closed_date DATE NULL;
ALTER TABLE dbo.issues  ADD closed_date DATE NULL;
GO

-- Mobile & IT device requirement form (IT/MOB/01)

IF OBJECT_ID('dbo.device_requests') IS NULL
BEGIN
  CREATE TABLE dbo.device_requests (
    id             UNIQUEIDENTIFIER NOT NULL CONSTRAINT DF_dreq_id DEFAULT NEWID() CONSTRAINT PK_dreq PRIMARY KEY,
    req_no         BIGINT IDENTITY(1,1) NOT NULL CONSTRAINT UQ_dreq_no UNIQUE,
    requirement_date DATE           NOT NULL,
    requested_by   UNIQUEIDENTIFIER NOT NULL CONSTRAINT FK_dreq_user REFERENCES dbo.users(id),
    status         NVARCHAR(30)    NOT NULL CONSTRAINT DF_dreq_status DEFAULT 'Pending Dept Head'
                   CONSTRAINT CK_dreq_status CHECK (status IN ('Pending Dept Head','Pending HR','Pending Management','Approved','Issued','Rejected','Cancelled')),
    created_at     DATETIME2       NOT NULL CONSTRAINT DF_dreq_created DEFAULT SYSUTCDATETIME(),
    updated_at     DATETIME2       NOT NULL CONSTRAINT DF_dreq_updated DEFAULT SYSUTCDATETIME()
  );
  CREATE INDEX IX_dreq_status ON dbo.device_requests(status);
  CREATE INDEX IX_dreq_user   ON dbo.device_requests(requested_by);
END
GO

IF OBJECT_ID('dbo.device_request_items') IS NULL
BEGIN
  CREATE TABLE dbo.device_request_items (
    id            UNIQUEIDENTIFIER NOT NULL CONSTRAINT DF_dritem_id DEFAULT NEWID() CONSTRAINT PK_dritem PRIMARY KEY,
    request_id    UNIQUEIDENTIFIER NOT NULL CONSTRAINT FK_dritem_req REFERENCES dbo.device_requests(id),
    sr_no         INT             NOT NULL,
    employee_name NVARCHAR(150)   NOT NULL,
    unit          NVARCHAR(100)   NULL,
    department    NVARCHAR(100)   NULL,
    designation   NVARCHAR(100)   NULL,
    mobile_type   NVARCHAR(20)    NOT NULL CONSTRAINT DF_dritem_mob DEFAULT 'N/A' CONSTRAINT CK_dritem_mob CHECK (mobile_type IN ('Android','Non-Android','N/A')),
    sim_required  NVARCHAR(5)     NOT NULL CONSTRAINT DF_dritem_sim DEFAULT 'N/A' CONSTRAINT CK_dritem_sim CHECK (sim_required IN ('Yes','No','N/A')),
    laptop_pc     NVARCHAR(300)   NULL,
    accessories   NVARCHAR(300)   NULL,
    purpose       NVARCHAR(500)   NOT NULL,
    asset_tag     NVARCHAR(200)   NULL,          -- IT use only: Asset Tag / Serial No.
    issued_on     DATE            NULL,          -- IT use only
    issued_by     UNIQUEIDENTIFIER NULL CONSTRAINT FK_dritem_issuer REFERENCES dbo.users(id)  -- IT sign
  );
  CREATE INDEX IX_dritem_req ON dbo.device_request_items(request_id);
END
GO

IF OBJECT_ID('dbo.device_request_approvals') IS NULL
BEGIN
  CREATE TABLE dbo.device_request_approvals (
    request_id  UNIQUEIDENTIFIER NOT NULL CONSTRAINT FK_drapp_req REFERENCES dbo.device_requests(id),
    stage       TINYINT         NOT NULL CONSTRAINT CK_drapp_stage CHECK (stage IN (1,2,3)),  -- 1 Dept Head, 2 HR, 3 Management
    approver_id UNIQUEIDENTIFIER NOT NULL CONSTRAINT FK_drapp_approver REFERENCES dbo.users(id),
    decision    NVARCHAR(10)    NULL CONSTRAINT CK_drapp_dec CHECK (decision IN ('Approved','Rejected')),
    decided_by  UNIQUEIDENTIFIER NULL CONSTRAINT FK_drapp_decider REFERENCES dbo.users(id),
    decided_at  DATETIME2       NULL,
    remark      NVARCHAR(500)   NULL,
    CONSTRAINT PK_drapp PRIMARY KEY (request_id, stage)
  );
  CREATE INDEX IX_drapp_approver ON dbo.device_request_approvals(approver_id);
END
GO

IF OBJECT_ID('dbo.device_request_events') IS NULL
BEGIN
  CREATE TABLE dbo.device_request_events (
    id         UNIQUEIDENTIFIER NOT NULL CONSTRAINT DF_drev_id DEFAULT NEWID() CONSTRAINT PK_drev PRIMARY KEY,
    request_id UNIQUEIDENTIFIER NOT NULL CONSTRAINT FK_drev_req REFERENCES dbo.device_requests(id),
    actor_id   UNIQUEIDENTIFIER NULL CONSTRAINT FK_drev_actor REFERENCES dbo.users(id),
    action     NVARCHAR(30)    NOT NULL,
    detail     NVARCHAR(500)   NULL,
    created_at DATETIME2       NOT NULL CONSTRAINT DF_drev_created DEFAULT SYSUTCDATETIME()
  );
  CREATE INDEX IX_drev_req ON dbo.device_request_events(request_id);
END
GO

IF OBJECT_ID('dbo.device_request_files') IS NULL
BEGIN
  CREATE TABLE dbo.device_request_files (
    id          UNIQUEIDENTIFIER NOT NULL CONSTRAINT DF_drfile_id DEFAULT NEWID() CONSTRAINT PK_drfile PRIMARY KEY,
    request_id  UNIQUEIDENTIFIER NOT NULL CONSTRAINT FK_drfile_req REFERENCES dbo.device_requests(id),
    stage       TINYINT         NULL,            -- the approval stage this image is proof for
    stored_name NVARCHAR(100)   NOT NULL,
    file_name   NVARCHAR(200)   NOT NULL,
    mime        NVARCHAR(50)    NOT NULL,
    size_bytes  INT             NOT NULL,
    uploaded_by UNIQUEIDENTIFIER NOT NULL CONSTRAINT FK_drfile_user REFERENCES dbo.users(id),
    created_at  DATETIME2       NOT NULL CONSTRAINT DF_drfile_created DEFAULT SYSUTCDATETIME()
  );
  CREATE INDEX IX_drfile_req ON dbo.device_request_files(request_id);
END
GO

-- Masters: admin-managed dropdown lists (the app seeds them with the original values)
IF COL_LENGTH('dbo.users','designation') IS NULL
  ALTER TABLE dbo.users ADD designation NVARCHAR(100) NULL;
GO
IF OBJECT_ID('dbo.masters') IS NULL
BEGIN
  CREATE TABLE dbo.masters (
    id         UNIQUEIDENTIFIER NOT NULL CONSTRAINT DF_masters_id DEFAULT NEWID() CONSTRAINT PK_masters PRIMARY KEY,
    kind       NVARCHAR(20)  NOT NULL CONSTRAINT CK_masters_kind CHECK (kind IN ('unit','department','designation','it_category','erp_category','erp_module')),
    value      NVARCHAR(100) NOT NULL,
    sort_order INT           NOT NULL CONSTRAINT DF_masters_sort DEFAULT 0,
    active     BIT           NOT NULL CONSTRAINT DF_masters_active DEFAULT 1,
    created_at DATETIME2     NOT NULL CONSTRAINT DF_masters_created DEFAULT SYSUTCDATETIME(),
    CONSTRAINT UQ_masters UNIQUE (kind, value)
  );
END
GO
DECLARE @seed TABLE (kind NVARCHAR(20), value NVARCHAR(100), sort_order INT);
INSERT INTO @seed (kind, value, sort_order) VALUES
    (N'unit', N'Unit 1', 10),
    (N'unit', N'Unit 2', 20),
    (N'unit', N'Unit 3', 30),
    (N'unit', N'Unit 4', 40),
    (N'unit', N'Head Office', 50),
    (N'department', N'Foundry', 10),
    (N'department', N'PPC', 20),
    (N'department', N'Production', 30),
    (N'department', N'Packing – Dispatch', 40),
    (N'department', N'Accounts – Finance', 50),
    (N'department', N'HR – Admin', 60),
    (N'department', N'Quality', 70),
    (N'department', N'Stores', 80),
    (N'department', N'Maintenance', 90),
    (N'department', N'Sales', 100),
    (N'department', N'Purchase', 110),
    (N'department', N'Audit / MIS', 120),
    (N'department', N'Other', 130),
    (N'designation', N'Director', 10),
    (N'designation', N'General Manager', 20),
    (N'designation', N'Manager', 30),
    (N'designation', N'Dy. Manager', 40),
    (N'designation', N'Asst. Manager', 50),
    (N'designation', N'Executive', 60),
    (N'designation', N'Engineer', 70),
    (N'designation', N'Supervisor', 80),
    (N'designation', N'Operator', 90),
    (N'designation', N'Technician', 100),
    (N'designation', N'Helper', 110),
    (N'designation', N'Clerk', 120),
    (N'designation', N'Other', 130),
    (N'it_category', N'Hardware', 10),
    (N'it_category', N'Network / Internet', 20),
    (N'it_category', N'Software', 30),
    (N'it_category', N'Email / Outlook', 40),
    (N'it_category', N'Access / Password', 50),
    (N'it_category', N'Printer / Scanner', 60),
    (N'it_category', N'Other', 70),
    (N'erp_category', N'Bug / Error', 10),
    (N'erp_category', N'Report / MIS request', 20),
    (N'erp_category', N'Access request', 30),
    (N'erp_category', N'Data correction', 40),
    (N'erp_category', N'Training / How-to', 50),
    (N'erp_category', N'New requirement', 60),
    (N'erp_category', N'Other', 70),
    (N'erp_module', N'Sales', 10),
    (N'erp_module', N'Purchase', 20),
    (N'erp_module', N'Stores / Inventory', 30),
    (N'erp_module', N'PPC', 40),
    (N'erp_module', N'Production', 50),
    (N'erp_module', N'Foundry', 60),
    (N'erp_module', N'Packing – Dispatch', 70),
    (N'erp_module', N'Accounts – Finance', 80),
    (N'erp_module', N'HR / Payroll', 90),
    (N'erp_module', N'Reports / MIS', 100),
    (N'erp_module', N'Other', 110);
INSERT INTO dbo.masters (kind, value, sort_order)
SELECT s.kind, s.value, s.sort_order FROM @seed s
 WHERE NOT EXISTS (SELECT 1 FROM dbo.masters m WHERE m.kind = s.kind AND m.value = s.value);
GO

-- ===== Task Manager (same as deploy/upgrade-tasks.sql) =====
-- who each person reports to (a manager sees everything below them)
IF COL_LENGTH('dbo.users','manager_id') IS NULL
  ALTER TABLE dbo.users ADD manager_id UNIQUEIDENTIFIER NULL CONSTRAINT FK_users_manager REFERENCES dbo.users(id);
GO
-- allow the new "task_source" list in the masters table
IF EXISTS (SELECT 1 FROM sys.check_constraints WHERE name='CK_masters_kind')
  ALTER TABLE dbo.masters DROP CONSTRAINT CK_masters_kind;
GO
ALTER TABLE dbo.masters ADD CONSTRAINT CK_masters_kind
  CHECK (kind IN ('unit','department','designation','it_category','erp_category','erp_module','task_source','task_status','priority','mobile_type','laptop_type'));
GO
IF OBJECT_ID('dbo.tasks') IS NULL
BEGIN
  CREATE TABLE dbo.tasks (
    id          UNIQUEIDENTIFIER NOT NULL CONSTRAINT DF_tasks_id DEFAULT NEWID() CONSTRAINT PK_tasks PRIMARY KEY,
    task_no     BIGINT IDENTITY(1,1) NOT NULL CONSTRAINT UQ_tasks_no UNIQUE,
    task        NVARCHAR(1000) NOT NULL,
    given_date  DATE NOT NULL CONSTRAINT DF_tasks_given DEFAULT CAST(DATEADD(minute, 330, SYSUTCDATETIME()) AS date),
    assigned_to UNIQUEIDENTIFIER NOT NULL CONSTRAINT FK_tasks_to REFERENCES dbo.users(id),
    assigned_by UNIQUEIDENTIFIER NOT NULL CONSTRAINT FK_tasks_by REFERENCES dbo.users(id),
    source      NVARCHAR(100) NULL,
    target_date DATE NULL,
    status      NVARCHAR(20) NOT NULL CONSTRAINT DF_tasks_status DEFAULT 'Open',
    remark      NVARCHAR(1000) NULL,
    done_date   DATE NULL,
    created_at  DATETIME2 NOT NULL CONSTRAINT DF_tasks_created DEFAULT SYSUTCDATETIME(),
    updated_at  DATETIME2 NOT NULL CONSTRAINT DF_tasks_updated DEFAULT SYSUTCDATETIME()
  );
  CREATE INDEX IX_tasks_to ON dbo.tasks(assigned_to, status);
  CREATE INDEX IX_tasks_by ON dbo.tasks(assigned_by);
END
GO
-- task statuses are an admin-managed list (Masters), so there is no fixed CHECK on the column
IF EXISTS (SELECT 1 FROM sys.check_constraints WHERE name='CK_tasks_status') ALTER TABLE dbo.tasks DROP CONSTRAINT CK_tasks_status;
GO
IF OBJECT_ID('dbo.task_events') IS NULL
BEGIN
  CREATE TABLE dbo.task_events (
    id         BIGINT IDENTITY(1,1) NOT NULL CONSTRAINT PK_task_events PRIMARY KEY,
    task_id    UNIQUEIDENTIFIER NOT NULL CONSTRAINT FK_task_events_task REFERENCES dbo.tasks(id),
    actor_id   UNIQUEIDENTIFIER NULL,
    kind       NVARCHAR(20) NOT NULL,           -- created | target | status | remark | edited
    old_value  NVARCHAR(1000) NULL,
    new_value  NVARCHAR(1000) NULL,
    created_at DATETIME2 NOT NULL CONSTRAINT DF_task_events_created DEFAULT SYSUTCDATETIME()
  );
  CREATE INDEX IX_task_events_task ON dbo.task_events(task_id, created_at);
END
GO
INSERT INTO dbo.masters (kind, value, sort_order)
SELECT 'task_source', v.value, v.o FROM (VALUES
  ('JM To Do List',5),('QBR',10),('MBR',20),('Annual Business Review',30),('Weekly Review',40),('Daily Review (LHS)',50),('Production Meeting',55),('Quality Meeting',56),
  ('Management Meeting',60),('Customer Complaint',62),('Customer Visit',63),('Director Instruction',64),('Safety Committee',65),('Budget Review',66),('Audit',70),('Other',80)
) AS v(value, o)
WHERE NOT EXISTS (SELECT 1 FROM dbo.masters m WHERE m.kind='task_source' AND m.value=v.value);
GO
SELECT 'OK' AS result, OBJECT_ID('dbo.tasks') AS tasks_table, COL_LENGTH('dbo.users','manager_id') AS manager_col;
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
GO
-- JM To-Do Manager: department on every task (the list is the Departments master). Safe to run more than once.
IF COL_LENGTH('dbo.tasks','department') IS NULL
  ALTER TABLE dbo.tasks ADD department NVARCHAR(100) NULL;
GO
-- existing tasks get the department of the person they were given to
UPDATE t SET department = u.department FROM dbo.tasks t JOIN dbo.users u ON u.id = t.assigned_to WHERE t.department IS NULL AND u.department IS NOT NULL;
GO

GO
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
GO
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
