# To Do Desk — Office Server Setup (Windows Server + SQL Server)

> The app is called **To Do Desk** for users; the folders, database and Windows task on the server keep their original name "TicketDesk". Changing those would mean reinstalling, which is why they stay.


This version runs entirely on your own server: **SQL Server** for data (signing in with **Windows authentication**, so no SQL password exists), a **folder** for screenshots, **ERP user ID + password** for login (the user list is copied from the ERP's Oracle database every night at 12 AM), and optionally **Outlook (Microsoft Graph)** for email alerts.

It is built to live **beside** the HRMS without touching it: its own database, its own access rights (only that database), and its own port (3000). IIS in front is optional and provides HTTPS.

Plan for ~2–3 hours the first time, outside working hours.

---

## 0. Before you start

- Take a **snapshot/backup** of the server (or at least the SQL databases and IIS config).
- Tell your IT vendor what they need to do: see `NOTE-FOR-IT-VENDOR.md` (DNS name + HTTPS certificate). Start this first — it is the slowest part.
- You need: Windows admin on the server, SQL `sysadmin`, and — only if you want email alerts — a Microsoft Entra admin (step 3). For the ERP login (step 8) you also need an Oracle DBA to create a read-only account.

## 1. Install the prerequisites (once)

1. **Node.js 22 or 24 LTS** — nodejs.org, choose the **LTS** download (not "Current"), "Windows Installer (.msi)", default options (it adds itself to the system PATH). Check: open a *new* PowerShell → `node -v`.
   **Microsoft ODBC Driver 18 for SQL Server** — search for it on microsoft.com, download the x64 installer, default options. It is only a connection driver: it does not change SQL Server or the HRMS.
2. **Git for Windows** — git-scm.com, default options. Check: new PowerShell → `git --version`.
3. **IIS URL Rewrite** and **Application Request Routing (ARR) 3.0** — download both installers from iis.net.
   After installing: IIS Manager → click the **server name** (top of the tree) → *Application Request Routing Cache* → *Server Proxy Settings* → tick **Enable proxy** → Apply.
   (This does not change how the HRMS site works; it only allows sites that have a rewrite rule pointing at another address to proxy.)

## 2. Database

The app signs in to SQL Server as the Windows account it runs under (**SYSTEM**, see `deploy\install-task.ps1`) over a direct local channel (shared memory). There is **no SQL password** and no need to change SQL Server's authentication mode. No restart is needed.

1. Open `deploy\sql-setup.sql` in SSMS (connected as a sysadmin) and run it. It creates the `TicketDesk` database and gives SYSTEM access to **that database only**.
2. In SSMS select the `TicketDesk` database, open `deploy\schema.sql`, run it.
3. **Already created the database with an older version?** Run `deploy\upgrade-userid-windows.sql` once instead (it adds the new columns and the SYSTEM access; safe to re-run), and afterwards remove the old SQL login: `DROP USER ticketdesk_app; DROP LOGIN ticketdesk_app;`
4. Check the connection, in an elevated PowerShell in the app folder: `.\deploy\test-db.ps1`. Both lines ("As you" and "As SYSTEM") should start with **OK**. If not, see *If something goes wrong*.

## 3. Email alerts (optional) — Microsoft Entra app

People no longer sign in with Microsoft. The Entra app is used **only to send email** (new ticket, assigned, replies). Skip this section to run without email alerts (leave the `MS_*` lines in `.env.local` empty).

At entra.microsoft.com → *App registrations* → **New registration**:

- Name `TicketDesk`, *Accounts in this organizational directory only*. No redirect URI is needed.
- Copy **Application (client) ID** and **Directory (tenant) ID**.
- *Certificates & secrets* → New client secret → copy the **Value** now (shown once). Note the expiry date — set a calendar reminder to renew it, or email stops.
- *API permissions* → Add → Microsoft Graph → **Application** → `Mail.Send` → **Grant admin consent**.
- Strongly recommended: ask your Microsoft 365 admin to limit `Mail.Send` to the helpdesk mailbox only (Exchange Online "RBAC for Applications" / application access policy). Otherwise this app *could* send mail as anyone in the company.
- Sending mailbox: e.g. `helpdesk@jmaluminium.com` (a shared mailbox is fine, no licence needed).
- Emails go to people whose **email address** is known: the ERP's email column (if it has one). People without one simply get no email.

## 4. The address people use

Because nobody signs in through Microsoft any more, there are two ways to reach the site:

- **Simple (inside the office network only):** `http://<server IP>:3000`. Set `NEXTAUTH_URL` to exactly that. The app must then listen on the network, not only on the server itself: edit `deploy\start.cmd` and `start.cmd` now listens on `0.0.0.0` already; allow TCP 3000 in Windows Firewall for the **private/domain** profile only. **Caution:** passwords then travel unencrypted across the office network. Acceptable for a trial; use HTTPS before everyone starts using it.
- **Recommended: HTTPS name through IIS.** See `NOTE-FOR-IT-VENDOR.md` (an internal DNS name and a certificate, nothing public). Result: `https://helpdesk.<your domain>` opens on office PCs with a valid padlock, and `NEXTAUTH_URL` is that address. (The "Capture screen" button only works over HTTPS.)

## 5. Install the app

1. Put the app on the server, e.g. `D:\apps\ticketdesk`. The easiest way is `git clone` (see **Updating later (Git)** below); copying this folder also works.
2. Create the screenshot folder, e.g. `D:\TicketDeskFiles`.
3. In the app folder: copy `.env.example` → `.env.local` and fill it in (every line is explained in the file). Put your own ERP user ID in `INITIAL_ADMIN_IDS`.
4. In an elevated PowerShell in the app folder:
   ```powershell
   npm ci
   npm run build
   .\deploy\install-task.ps1
   ```
   Check it is alive: `Invoke-WebRequest http://127.0.0.1:3000/login -UseBasicParsing | Select StatusCode` → 200.

## 6. IIS site

1. Create a folder `C:\inetpub\ticketdesk-proxy` and copy `deploy\web.config` into it.
2. IIS Manager → Sites → **Add Website**: name `TicketDesk`, that folder, binding **https**, port 443, host name `helpdesk.jmaluminium.com`, select the certificate. (Add an http binding on port 80 if you want the automatic redirect.)
3. Do **not** edit the HRMS site.

## 7. First sign-in

You need one account that can sign in before the ERP copy has run (step 8). Create it on the server, in an elevated PowerShell in the app folder:

```powershell
node --env-file=.env.local scripts\set-password.js yourid --name "Your Name" --role admin
```

It asks for a password (nothing shows while you type). Then open the site and sign in with that user ID and password. Also put the same ID in `INITIAL_ADMIN_IDS` so it stays admin when it is later replaced by the ERP copy. (After step 8 you can use your ERP user ID and ERP password instead; users that come from the ERP use the ERP password.)

Open **Users** and set each person's role:
  - **IT team** for Danish and Prashant. They sign in with their own ERP user ID. They see only tickets assigned to them plus the unassigned pool (they can assign those to themselves), and their KPIs. They cannot see other people's tickets or the Users page.
  - **Admin** for anyone who should see and assign everything.
  - Type a **phone number** against each IT-team member. When a ticket is assigned, the person who raised it sees that name and number on the ticket.

The same command (`scripts\set-password.js`) also creates or resets accounts for people who are **not** in the ERP.

**Test checklist**
- Raise an IT ticket with a pasted screenshot and one from *Capture screen*.
- Raise an ERP ticket. As admin: assign, change status, add an internal note, reply. Check the Outlook emails arrive (look in Junk the first time).
- Sign in as an ordinary user: confirm they only see their own tickets and no internal notes.

## 8. ERP users and passwords (nightly, 12 AM)

Every night at 12 AM a scheduled task copies the user list from the ERP's Oracle database into TicketDesk, so people sign in with their ERP user ID and ERP password. A password changed in the ERP works in TicketDesk after the next run. An account that is disabled or removed in the ERP is disabled in TicketDesk. The sync **never** changes TicketDesk roles or phone numbers.

1. Ask your Oracle DBA for a **read-only** Oracle account that can `SELECT` from the ERP's user table only, and for the connect string (`host:port/service_name`). Oracle 12.1 or newer is supported without installing any Oracle client.
2. Copy `deploy\erp-sync.sample.sql` to `deploy\erp-sync.sql` and edit the table and column names to match the ERP's user table. (This file stays on the server and is not in Git.)
3. Fill in the `ERP_*` lines in `.env.local`. **How the ERP stores passwords decides `ERP_SECRET_MODE`:**
   - readable (plain text) or reversibly encrypted → `plain`. TicketDesk keeps only its own salted hash, never the readable password.
   - a hash, in hex text, made with md5 / sha1 / sha256 / sha512 → `hash`, and set `ERP_PW_SCHEME`. Other hash types are not supported yet.
4. Try it without changing anything: `npm run erp-sync -- --dry`. It prints how many users would be added, updated or disabled.
5. Run it for real once: `npm run erp-sync`. Then register the nightly task: `.\deploy\install-sync-task.ps1`. Results are written to `logs\erp-sync.log`.

Safety: if the ERP query returns no users, or would disable more than a fifth of the accounts, the sync stops and changes nothing. If a TicketDesk account created with `set-password` has the same user ID as an ERP user, it is left alone and the log says so.

## Backups

Back up **both**: the `TicketDesk` database and the screenshot folder (`UPLOAD_DIR`). Add them to the backup you already run for the HRMS.

## Updating later (Git)

The code lives in a **private GitHub repository**. The server only *pulls* from it. The database, the screenshot folder and `.env.local` are not in Git, so an update never touches your data.

**One-time setup (on your Mac)**
1. On github.com create a **private** repository, for example `jm-ticketdesk` (leave it empty).
2. Unzip the app, then in Terminal inside the folder:
   ```
   git remote add origin https://github.com/<your-account>/jm-ticketdesk.git
   git branch -M main
   git push -u origin main
   ```

**One-time setup (on the server)**
1. Install **Git for Windows** (git-scm.com). (You install it in section 1.)
2. Give the server read-only access to the repository: on GitHub open the repository → *Settings → Deploy keys → Add deploy key*, with a key made on the server by `ssh-keygen -t ed25519` (leave the passphrase empty, paste the `.pub` file). Tick nothing for write access.
3. Instead of copying the folder in step 5, clone it:
   ```powershell
   git clone git@github.com:<your-account>/jm-ticketdesk.git D:\apps\ticketdesk
   ```
   then continue with `.env.local`, `npm ci`, `npm run build` and `install-task.ps1` as in step 5.

**Every update**
1. On your Mac: put the new files in the folder, then `git add -A`, `git commit -m "what changed"`, `git push`.
2. On the server, in an elevated PowerShell in the app folder: `.\deploy\update.ps1`

The script stops the app, pulls, rebuilds and restarts it (about two minutes). If the build fails it puts the previous version back by itself. If the update includes database changes it lists the `deploy\upgrade-*.sql` files to run **once** in SSMS.

**Going back to an older version:** `git log --oneline` shows versions; then `.\deploy\update.ps1 -Version <the short code>`. To return to the latest, run `.\deploy\update.ps1` with no version.

Do not edit files on the server by hand; the script refuses to update if you did.

## If something goes wrong

| Symptom | Likely cause |
|---|---|
| Page shows 502 / 404 from IIS | App not running — check `logs\app.log`; ARR proxy not enabled; port in `web.config` ≠ `start.cmd` |
| "Wrong user ID or password" for a good ERP user | The nightly copy has not run yet (run `npm run erp-sync`), the account is disabled in the ERP, or `ERP_SECRET_MODE` / `ERP_PW_SCHEME` does not match how the ERP stores passwords |
| "This account is locked for 15 minutes" | Five wrong passwords in a row. Wait, or an admin runs `scripts\set-password.js` for a local account |
| `test-db.ps1` says FAIL as SYSTEM but OK as you | SYSTEM has no access to the TicketDesk database — run `deploy\sql-setup.sql` (or the upgrade script) again |
| `test-db.ps1`: data source name not found | The ODBC Driver 18 is not installed (or use `-Driver "ODBC Driver 17 for SQL Server"` if that is what you installed) |
| App log: "Windows authentication needs the 'msnodesqlv8' package" | `npm ci` could not install the optional Windows driver: run `npm ci` again, check `npm ls msnodesqlv8`, and send the output if it stays empty |
| Sign-in does nothing / loops back to login | `NEXTAUTH_URL` / `NEXTAUTH_SECRET` missing or wrong; site opened by a different address than `NEXTAUTH_URL` (use exactly the same one) |
| Tickets don't load / "Server error" | Database not reachable as SYSTEM, or wrong settings in `.env.local` — run `.\deploy\test-db.ps1`, then see `logs\app.log` |
| No emails | `MS_*` lines empty (email is off), the person has no email address in the ERP, `Mail.Send` not consented, or client secret expired — see `logs\app.log` ("Email error") |
| Can't upload screenshots | `UPLOAD_DIR` folder missing, or SYSTEM account lacks write access to it |
| "Capture screen" button missing | Page is not on HTTPS |

## Adding users, passwords and Issues

**Adding a user (admin).** Users page → **+ Add user**. Enter the user ID, name and role; leave the password empty to have one generated, or type a default. The temporary password is shown **once** — give it to the person. At their first sign-in they are taken straight to a "choose your own password" page and cannot use anything else until they do. **Reset password** on the same page does the same for someone who forgot theirs (not available for accounts that sign in with their ERP password — those are reset in the ERP). Everyone can change their own password later with the key icon in the sidebar.

**Issues (IT team and admins only).** An issue is an internal tracking item — an ERP bug, a server problem, a project — with its own owner, priority and status, notes and timeline. One issue can have several tickets linked to it (by ticket number, or "Create issue from this ticket" on any ticket). Regular users never see issues.

**Boards.** Both **Issues** and the ticket queue (**All tickets / Support queue**) have a **Board / List** switch. On the board, drag a card to another column to change its status (on a phone use the "Move to…" menu on the card). IT-team members can only move tickets that are unassigned or assigned to them.

**Updating the server.** This version adds database tables: run `deploy\upgrade-issues-passwords.sql` once in SSMS **before** starting the new version (safe to re-run; no restart needed).

## My work and the daily to-do email

**My work** (menu, IT team and admins) lists everything assigned to you — tickets and issues together, most urgent first, with how long each has been waiting. Admins also see a small table of what each team member has on their plate.

**Daily email at 9 AM, 2 PM and 4 PM.** Each IT-team member and admin gets their own list plus the number of unassigned tickets; admins also get the team table. People with nothing assigned and an empty queue are skipped (admins always get it).

Set-up, once:
1. **Emails.** Users page → type each team member's email in the *Email* column (Rushab, Ram, Vaibhav, Danish, Prashant). Make sure each is set to *IT team* or *Admin*.
2. **Sending.** Fill `MS_TENANT_ID`, `MS_CLIENT_ID`, `MS_CLIENT_SECRET` and `MS_SENDER` in `.env.local` (same values as the ticket alert emails; section 3). `MS_SENDER` can be a shared mailbox such as `helpdesk@…` — the emails then come from the helpdesk, not from a person. The Entra app needs the *Mail.Send* application permission, ideally limited to that one mailbox.
3. **Test:** `npm run send-digest -- --dry` shows who would get what and sends nothing. `npm run send-digest -- --to=you@company.com` sends every digest to your own address.
4. **Schedule:** in an elevated PowerShell, `.\deploy\install-digest-task.ps1` (task "TicketDesk digest"). Try it with `Start-ScheduledTask -TaskName 'TicketDesk digest'`; the log is `logs\digest.log`.

## Target date, dashboard and on-time delivery %

**Target date.** The IT team or an admin sets it on a ticket (Manage panel → *Target date*): the date we promise the requester. The requester sees it on their ticket list and on the ticket. Tickets past their target date are shown in red in the queue, board, *My work* and the daily email, and listed first.

**Overview** (first item under the menu for the IT team and admins, above the ticket queue): *Pending* (with overdue, due today, no target date, unassigned, IT vs ERP), *Solved* in the chosen period (this month / last 30 days / quarter / year / all time, with the average days to solve), and **On-time delivery %**. It also shows a per-person table and a 6-month trend.

**On-time delivery %** = tickets solved on or before their target date ÷ tickets solved that had a target date, in the chosen period. Dates are judged in India time. Tickets solved without a target date are not counted (the dashboard says how many), so set a target date on every ticket you take.

**Updating the server.** Run `deploy\upgrade-target-date.sql` once in SSMS **before** starting the new version (safe to re-run; no restart).

## Automatic assignment

Users page → **New tickets are assigned automatically to**: pick a person for IT tickets and one for ERP tickets (only IT-team members and admins are listed; choose "Nobody" to leave tickets in the queue). New tickets then go straight to that person, who is notified; the requester sees who is handling it. Admins can still reassign any ticket from the ticket page or the queue; IT-team members cannot take over a ticket assigned to someone else.

Run `deploy\upgrade-auto-assign.sql` once in SSMS first (safe to re-run). If it has not been run, tickets are still saved normally — they are just not auto-assigned.

**Target time (optional).** Next to the target date there is an optional time. With a time, a ticket counts as on time only if it is solved by that time on the target day, and it turns overdue (red) once that time passes; without a time it is on time until the end of the target day. Run `deploy\upgrade-target-time.sql` once in SSMS (after `upgrade-target-date.sql`) before starting this version.

**Confirming and keeping the history of target dates.** Choosing a target date/time does nothing until you press **Set target… / Change target…** and confirm the question that appears (it shows the old and new value). Every confirmed change is kept: the earlier targets appear under *Earlier targets* on the ticket, struck through, with who changed them and when, and the timeline records "changed from … to …". Removing a target also needs confirmation. Run `deploy\upgrade-target-history.sql` once in SSMS (after the target date and target time scripts) before starting this version; if it has not been run, tickets still open and save normally, they just do not keep the history.

## MOM tab (minutes of meeting)

1. In SSMS run `deploy\upgrade-mom.sql` once (before updating the app).
2. Update the app as usual. A **MOM** item appears in the menu for the IT team and admins.
3. Columns: Sr no, MOM date, Point, Target date, Status (Open / In Progress / On Hold / Done), Assigned to, Remark.
4. Admin can add, edit and delete points. The IT team can view all points and change only the status and remark (press Save on the row).
5. A target date in the past on a point that is not Done shows in red as overdue.

## Date on tickets and issues

1. In SSMS run `deploy\upgrade-raised-date.sql` once, **before** updating the app (the app reads the new column).
2. The New ticket and New issue forms now have a **Date** field (today by default; past dates allowed, future dates not). It is shown in the lists and on the ticket / issue page. Existing rows keep the date they were created.

## Closing date

1. In SSMS run `deploy\upgrade-closed-date.sql` once (after `upgrade-raised-date.sql`, before updating the app).
2. When an IT-team member or admin sets a ticket or issue to Resolved or Closed, the closing date is filled in with today. They can change it in the Manage panel (not before the raised date, not in the future). Reopening clears it.
3. It is shown on the ticket / issue page and in the lists. The on-time % still uses the actual time it was resolved, not this date.

## Importing many users at once

`deploy\users-to-import.csv` holds the ERP user list (103 people; shared gate/canteen/company logins left out). On the server, in the app folder:

```
node --env-file=.env.local scripts\import-users.js --dry
node --env-file=.env.local scripts\import-users.js
```

The first command only shows what it would do. The second adds everyone as a normal user with the temporary password `Admin@123`; each person must choose their own password at first sign-in (it is a TicketDesk password, not the ERP one). Existing user IDs are skipped. Use `--password "Other@123"` for a different temporary password. Set the IT team's roles afterwards on the Users page.

## Deleting (admin only) and the Overview

- Admins see a **Delete ticket** button (Manage panel on the ticket page) and a **Delete issue** button (issue page), each with a confirmation. Deleting is permanent: a ticket takes its replies, screenshots and history with it; an issue takes its notes and history (linked tickets stay). MOM points already had Delete. No SQL change needed.
- The **Overview** now has three blocks: Tickets, Issues and MOM points (pending, urgent/overdue, unassigned, solved/done), plus Issues and MOM columns in the team table under "Trend and team".

## Device requests (form IT/MOB/01)

1. In SSMS run `deploy\upgrade-device-requests.sql` once, then update the app. It creates 5 tables; nothing else changes.
2. Admin: open **Device requests** and set the **HR approver** and **Management approver** (used for every new request).
3. Anyone can raise a request: up to 10 employees, each with unit, department, designation, mobile type, SIM, laptop / PC, accessories and purpose. The requester picks the Department Head.
4. Approval goes Department Head → HR → Management. Each approver sees "waiting for your approval" on the list and approves or rejects (reject needs a reason). An approver can attach an image of their approval.
5. If someone approves outside the app (signed paper form, WhatsApp), an admin can record it on their behalf, and **must attach an image** of that approval. The page shows who recorded it.
6. After full approval the IT team enters the asset tag / serial no. and issued-on date for each row. When every row is issued the request becomes Issued.
7. **Print / Save as PDF** on the request page prints the form with its approvals. Admin can delete a request. Approval images are stored in the uploads folder under `device\`.

## Masters (admin only)

**Run `deploy\upgrade-masters.sql` in SSMS BEFORE updating the app.** It adds a `designation` column to users, creates `dbo.masters` and fills it with the current lists.

- **Masters** menu (admins): Units, Departments, Designations, IT categories, ERP categories, ERP modules. Add, rename, reorder, switch off or delete values. Ticket, issue, device-request and user forms read these lists.
- Renaming a value also updates existing tickets, issues and users that use it. Switching off hides it from new forms only.
- The designations seeded are generic (Director … Helper). Edit them to match JM's real titles.
- **Users** page: set unit, department and designation per user, edit the name, and choose them when adding a user. Names of ERP-source users may be overwritten if the ERP sync is later enabled.

## Tickets tab, Excel export / import, approval emails

No SQL script is needed for this version.

- **Overview** now shows only the KPIs; **Tickets**, **Issues** and **MOM** are separate tabs with the list / board and filters.
- **Export to Excel** (IT team + admins) on Tickets, Issues and MOM downloads everything (IT-team members get their own queue plus unassigned tickets).
- **Import from Excel** (admins): click **Import template**, fill it, then **Import from Excel**. The file is checked first; if any row is wrong nothing is imported and every problem is listed with its row number. Imported tickets/issues use the Raised Date and Closed Date from the file; "Raised By" defaults to the admin doing the import. Users, units, departments, categories and ERP modules must already exist (Users / Masters).
- **Device requests — approval emails:** the approver whose turn it is gets an email with the request and a *Review & decide* link: Department Head → HR → Management. The requester is mailed on rejection or full approval, and the IT team is mailed to issue the devices. This uses the same `MS_*` / `MS_SENDER` mail settings as the daily digest; without them nothing is sent and the request history says so. **Each approver needs an email address** — admins can now set it for every user on the Users page. Purpose is required for every employee row.

## Task Manager (new home of the app)

**Run `deploy\upgrade-tasks.sql` in SSMS BEFORE updating the app** (after `upgrade-masters.sql`). It adds the reporting line (`manager_id`) to users, the tasks tables, and the "Task sources" master list (QBR, MBR, Annual Business Review… — edit under Masters).

- **Menu:** Overview · Tasks · Support (admins also: Masters, Users). *Support* opens the whole ticketing area (My tickets, New ticket, Overview, Tickets, My work, Issues, MOM, Device requests) with a "← Tasks" link back.
- **Tasks:** one Excel-style grid. Anyone can give a task to anyone; the given date is automatic. The task, person and source are locked — only an admin can edit or delete. The person it is for sets Status (Open / In Progress / Done / **Not mine**), Remark and Target date; the giver can also move the target date. Every target-date change is kept (old dates show struck through) and *History* shows remark and status changes.
- **Who sees what:** the person, whoever gave it, every manager above the person (any depth), and admins.
- **Hierarchy:** admin sets *Manager* per person on the Users page, or in bulk: Users → *Import template* (same layout as the gate pass employee sheet: User ID, Full Name, Phone, Email, Unit, Department, Designation, Reports To (Manager User ID); one row per manager, then their executives) → *Import from Excel*. New User IDs are created (password Admin@123), existing ones are updated (blank cells stay as they are), nobody else is touched, new units/departments/designations are added to Masters, and loops are refused.
- **Overview:** my numbers, what I gave, and (for managers) the team with a team-member picker.
- **Excel:** Tasks has Export for everyone (own visible tasks) and Import for admins (Task, Given Date, Assigned To, Assigned By, Source, Target Date, Status, Remark).

## Update of 29 Nov 2026 (To Do Desk)

- The app is now called **To Do Desk** (was "JM To-Do Manager"). The sidebar, browser tab, sign-in page, and the From-name on every email all reflect the new name. The server task, the folder `D:\apps\ticketdesk`, and the database `TicketDesk` stay as they are.
- New task status **Stuck - Need Help** (counts as open; managers see a *Stuck* number on the Overview). **Re-run `deploy\upgrade-tasks.sql` in SSMS before updating the app**: it is safe to run again, it adds the status and the extra *Task sources* (JM To Do List, Production Meeting, Customer Complaint …, editable under Masters).
- Excel imports only ever **add** rows (tasks, tickets, issues, MOM). Existing rows are never changed or replaced.
- **Tasks import is open to everyone** (template, import and export). Tasks imported by a normal user are always given *by that user* (the "Assigned By" column is ignored); only an admin can set it. Tickets, issues, MOM and the people sheet stay admin-only.
- **More admin lists (Masters):** *Task statuses*, *Ticket priorities*, *Mobile types*, *Laptop / PC types*, plus *Roles / user groups*. **Run `deploy\upgrade-masters-2.sql` in SSMS BEFORE updating the app** (safe to run again). It drops the fixed priority / task-status checks in the database, makes room for longer names and seeds the lists.
  - Built-in values are marked **built in** and cannot be renamed, switched off or deleted, because the app's logic depends on them: priorities *Low, Medium, High, Critical* (High and Critical count as urgent) and statuses *Open, In Progress, Stuck - Need Help, Done, Not mine*. You can reorder them and add your own.
  - A status you add counts as an **open** task (only *Done* and *Not mine* are closed). A priority you add is shown like *Medium* and is not counted as urgent.
  - Device request form: mobile type and laptop / PC are dropdowns from the lists (the laptop box used to be free text).
  - Roles: User / IT team / Admin are fixed (permissions are built in); the admin can change only the **names shown on screen**.
- **Department on tasks:** new *Department* column, dropdown and filter (and in the Excel export / import). Leave it blank and it takes the department of the person the task is given to; a manager who looks after several departments picks the department per task. **Run `deploy\upgrade-task-department.sql` in SSMS before updating** (safe to run again; fills old tasks from the assignee's department). The COO seeing every manager's team needs no extra setup: set each manager's *Reports To* to the COO on the Users page or in the managers Excel sheet, and the COO's Overview / Tasks "Team" view then covers everyone below, at any depth.

## Sign-in security (before putting it on the internet)

**Run `deploy\upgrade-security.sql` in SSMS BEFORE updating the app** (it adds the table for sign-in codes; safe to run again).

- **Sign-in code by email (two-step):** Users page → *Sign-in security* → choose *Off / Admins only / Everyone*. After the password the person gets a 6-digit code by email (one use, 10 minutes, 5 tries, at most one new code every 30 seconds). It needs the Microsoft 365 mail setting (`MS_*`) and an email address on every person's record — the Users page shows how many are missing. The server will not let you switch it on without mail set up or without your own email, so you cannot lock yourself out.
- **If mail breaks and nobody can sign in:** add `TWOFA_DISABLE=1` to `.env.local` and restart the app (it switches the code step off for everyone), or run `UPDATE dbo.settings SET v='off' WHERE k='twofa_mode'` in SSMS. `TWOFA_BYPASS_IDS=admin1,admin2` lets named emergency accounts skip the code.
- **More than one manager per person:** on the Users page a person can have several managers (*Reports to:* chips, **×** removes one, the dropdown adds another); in the people Excel sheet put all their User IDs in *Reports To* separated by commas (`ru001, ru007`; a filled cell replaces that person's managers). Each manager sees that person's tasks in their Team view, and a person under two managers who both report to the COO is counted once for the COO. Loops (A under B under A) are refused. **Run `deploy\upgrade-managers.sql` in SSMS BEFORE updating the app** (it creates the table and copies everyone's current manager across; safe to run again).
- **Shared email addresses:** two or three people may have the same email (screens and Excel imports no longer reject it). Each person still signs in with their own user ID, and each code mail names the user ID it is for (in the subject too), so people sharing a mailbox can tell the codes apart. **Run `deploy\upgrade-shared-email.sql` in SSMS before updating** (it removes the "one email per person" rule; safe to run again).
- **Passwords:** the button *Make everyone change their password* makes everyone (except you) choose a new one at next sign-in — use it once before go-live so nobody keeps the shared starting password. Very common passwords (Admin@123, Password@123 …) are no longer accepted as new passwords.
- **Guessing limits:** 5 wrong passwords lock that account for 15 minutes (already there); new: a limit on FAILED attempts per user ID and per source address, and on code requests. Correct sign-ins are never limited, so a morning rush is fine. When the site sits behind Cloudflare or IIS set `TRUST_PROXY=1` in `.env.local` so the limit uses the real visitor address; leave it unset when people reach the app directly.
- **Headers:** a Content-Security-Policy, Permissions-Policy and the other standard security headers are now sent on every page; HSTS is added automatically when `NEXTAUTH_URL` starts with `https://`.
- **Still needed outside the app before public hosting:** HTTPS (Cloudflare proxy or IIS with a certificate), Cloudflare WAF and bot protection, the server patched, only port 443 open, the database never reachable from outside, backups, and an independent security test. A company VPN is the safer alternative to opening it publicly.

## Task mail (added 30 Nov 2026)

- **A task assignment mails the assignee.** When a task is created for someone (or reassigned to someone new on the Tasks admin edit), that person gets an email naming who gave it, the task text and the target date, with a link into the app. Giving a task to yourself sends no mail. A person with no email on their record is silently skipped. This uses the same `MS_*` mail settings as everything else — no extra setup if the daily ticket digest already works. Bulk Excel task import does **not** mail (it's meant for backfilling many tasks at once, not live hand-offs).
- **Tasks overview mail, 8 AM and 4 PM:** every active user with an email gets a short "your day" summary — Open / Overdue / Stuck / Due today / Done for tasks assigned to them, the same for tasks they gave out, and (for a manager) the same five numbers rolled up for their whole team plus a per-person breakdown table. This is separate from the existing ticket/issue digest (`send-digest.js`, 9 AM / 2 PM / 4 PM) — that one is about Tickets and Issues, this one is about Tasks. Someone with nothing open and nothing given gets no mail (so an empty plate isn't mailed twice a day); `--force` sends to everyone regardless.
  - **Test first (sends nothing):** `node --env-file=.env.local scripts\send-overview.js --dry`
  - **Schedule it:** in an elevated PowerShell, `.\deploy\install-overview-task.ps1` (task "TicketDesk overview", separate from "TicketDesk digest"). Try one now with `Start-ScheduledTask -TaskName 'TicketDesk overview'`; the log is `logs\overview.log`.

## A name instead of the IP (DNS)

1. In the office DNS server (Windows DNS on the domain controller): *Forward Lookup Zones* → `jmaluminium.com` (create the zone if it does not exist) → New Host (A) → name `todo`, IP `192.168.1.5` (keep this IP fixed: DHCP reservation).
2. Set `NEXTAUTH_URL=http://todo.jmaluminium.com:3000` in `.env.local`, restart the app, allow the same port in the firewall.
3. Do **not** point the public `jmaluminium.com` DNS at a private 192.168.x.x address. For access from outside the office, put the app behind IIS (see `deploy\web.config`) with an HTTPS certificate on `todo.jmaluminium.com`, then use `https://todo.jmaluminium.com` for `NEXTAUTH_URL`.

## HTTPS certificate for the public site (win-acme)

Needed once the vendor's DNS A record and the router's port forwarding (80 **and** 443, both to this server) are in place. Check the DNS first: `nslookup todo.jmaluminium.com 8.8.8.8` should return your office's public IP, not `192.168.1.5`.

1. In IIS Manager, add an **http** binding on port 80 to the `TicketDesk` site (same host name, `todo.jmaluminium.com`), next to the https binding from step 6. Port 80 is only used to prove you own the domain and to serve the redirect in `web.config` — it never reaches the app directly.
2. Download **win-acme** from win-acme.com (free; it's the standard Let's Encrypt client for IIS) → unzip anywhere, e.g. `C:\win-acme`.
3. Run `wacs.exe` as Administrator → **N** (create certificate) → source **IIS site** → pick `TicketDesk`. It gets the certificate and binds it into the site's https:443 binding by itself — nothing to copy or import by hand.
4. It also installs its own scheduled task that renews the certificate automatically (Let's Encrypt certificates last ~90 days); you don't come back to this again.
5. Set `NEXTAUTH_URL=https://todo.jmaluminium.com` in `.env.local` and restart the TicketDesk task. HSTS turns on by itself in `next.config.js` once `NEXTAUTH_URL` starts with `https://`.
6. Close port 3000 at the router if it was ever opened publicly — only 80 and 443 should be forwarded. The app keeps listening on 3000 internally; only IIS on this server talks to it, over 127.0.0.1.

## Forgot password (added 2 Dec 2026)

**Run `deploy\upgrade-password-reset.sql` in SSMS before updating the app** (it adds the table for reset codes; safe to run again).

- The sign-in page now has a **"Forgot password?"** link. A user enters their User ID; if it belongs to a real, active account that signs in with its own password (not an ERP-synced one) and has an email on file, a 6-digit code is emailed to it (one use, 15 minutes, 5 tries, at most one new code every 30 seconds, 5 codes per 15 minutes). They enter the code plus a new password to finish.
- The response to "send me a code" always reads the same regardless of whether the User ID exists, is ERP-managed, or has no email — so this page cannot be used to check which User IDs are real.
- ERP-synced accounts (sign in with the ERP password) get no code — there is nothing to reset here; the message they see is the same generic one, so this isn't revealed either. They still change their ERP password the normal way.
- Uses the same `MS_*` mail settings as the sign-in code and task mail — no extra setup if those already work.

## Tasks: sorting and an Updates pad (added 8 Dec 2026)

**Run `deploy\upgrade-update-reads.sql` in SSMS before updating the app** (adds one small table; safe to run again).

- The Tasks page now has a **Sort by** dropdown (Given date, Target date, Status, Task #) and a direction
  toggle, defaulting to Given date, oldest first.
- The Overview page (`/`) now has an **Updates** pad above the tiles: recent activity on tasks you gave or
  were given — someone else's status/remark/target-date change, a reassignment, or a brand-new task — with
  an unread dot and count, and a "Mark all as read" button. The first time each person opens it after this
  update, their mark starts at "now" so it doesn't dump the whole task history as unread; after that,
  anything that happens is unread until they mark it read.

## Connecting Claude to To Do Desk (added 13 Dec 2026)

**Run `deploy\upgrade-mcp-oauth.sql` in SSMS before updating the app** (adds three small tables for the
sign-in codes and tokens below; safe to run again). `npm ci` on the server will also pull in two new
dependencies (`@modelcontextprotocol/sdk`, `zod`) — nothing else to install by hand.

Any signed-in person can connect their own Claude to their own To Do Desk account, so Claude can read
and manage their tasks for them — "what's overdue for me?", "give Priya a task to check the chiller by
Friday", "mark task 42 as stuck". It acts only as the person who connected it, under the exact same rules
as the app (a manager still can't touch someone else's remarks unless they're above them in the
reporting line; reassigning a task is still admin-only).

- **How it works:** standard OAuth 2.1 (the same kind of "Allow access" screen Google or Microsoft show).
  In Claude, under Settings → Connectors → Add custom connector, a person enters
  `https://todo.jmaluminium.com/api/mcp` (or `http://192.168.1.5:3000/api/mcp` on the office network,
  until the certificate is in). Claude registers itself automatically, sends them to this app's own sign-in
  page (same User ID, password and emailed code as always), shows an "Allow" screen, and from then on calls
  the API with a token tied to that person — never their password.
- **What it can do:** list and read tasks (yours, given by you, your team's, or — if you're an admin —
  everyone's), create a task for one or more people, change a task's status/remark/target date, see the
  same Updates feed as the Overview page and mark it read, and read the KPI counts. Reassigning a task to
  someone else, or editing its text/source/department, stays admin-only, same as in the app.
- **New routes, all under the existing Node app** — nothing new to open at the firewall or in IIS:
  `/api/mcp` (the connector itself), `/oauth/authorize` and `/api/oauth/*` (the sign-in/consent screen and
  token exchange), and `/.well-known/oauth-authorization-server` + `/.well-known/oauth-protected-resource`
  (so Claude can find those automatically).
- **Tokens:** an access token lasts 1 hour and is refreshed automatically by Claude in the background; the
  refresh token lasts 6 months and is replaced every time it's used, so a stolen one stops working the
  moment the real client refreshes next. There's no admin screen yet to revoke a specific person's
  connection — ask IT to run `DELETE FROM dbo.oauth_tokens WHERE user_id = (SELECT id FROM dbo.users WHERE
  login_id = '<user id>')` in SSMS if one needs to be cut off immediately (removing the connector in Claude
  does this on the user's own side too).
- **Before HTTPS is live:** the connector works on the LAN over `http://192.168.1.5:3000/api/mcp`, but sign-in
  still goes over plain HTTP then — keep that to the office network, not the public `todo.jmaluminium.com`
  address, until the certificate is in.

## Self sign-up (added 14 Dec 2026)

**Run `deploy\upgrade-signup.sql` in SSMS before updating the app** (adds one small table for pending
sign-ups; safe to run again).

- The sign-in page now has a **"Create an account"** link → `/signup`. A person fills in their name, work
  email, phone (optional), unit/department/designation (same dropdowns as the admin "add user" form), **at
  least one manager** (same "Reports to" picker as the admin Users page — required, so they're correctly
  placed in the reporting line from day one), and a password. They confirm the email with a mailed 6-digit
  code (10 minutes, 5 tries, like the other email codes in this app), and the account is created
  immediately — no admin step.
- **Email is restricted** to `jmaluminium.com` and `jmaluminium.in` by default. To change that list without
  a code change, set `SIGNUP_EMAIL_DOMAINS="jmaluminium.com,jmaluminium.in"` in `.env.local` (comma-separated)
  and restart the TicketDesk task.
- **The User ID is generated, not chosen**: first letter of the first name + first letter of the last name,
  plus a 3-digit number — "Rushab Mutha" → `RM001`, or `RM002` if `RM001` is already taken, and so on
  (widens to 4 digits in the extremely unlikely case 999 is reached for the same initials). It's shown once
  on the "Account created" screen and carried into the sign-in page automatically.
- New accounts are role **User**, source `local` (sign in with their own password, same as anyone an admin
  creates by hand) — an admin can still change their role, department, etc. afterward in the Users page.
- Needs the same `MS_*` mail settings as the sign-in code and task mail — no extra setup if those already work;
  if mail isn't configured, sign-up tells the person to ask an admin instead of silently failing.
