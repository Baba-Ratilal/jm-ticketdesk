// Excel export / import for tickets, issues and MOM points.
import ExcelJS from "exceljs";
import { query } from "./db";
import { PRIORITIES, STATUSES } from "./constants";
import { MOM_STATUSES } from "./mom";
import { TASK_STATUSES } from "./tasks";
import { getMasterLists } from "./masters";
import { getRoleLabels } from "./roles";
import { HttpError } from "./http";
import { hashPassword } from "./password";
import { TEAM_CTE, TEAM_OPT } from "./tasks-server";

export type BulkKind = "tickets" | "issues" | "mom" | "tasks" | "managers";
export const BULK_KINDS: BulkKind[] = ["tickets", "issues", "mom", "tasks", "managers"];
export const MAX_IMPORT_ROWS = 2000;

type Col = { h: string; w: number };
const COLS: Record<BulkKind, Col[]> = {
  tickets: [
    { h: "Ticket No", w: 11 }, { h: "Type", w: 8 }, { h: "Category", w: 22 }, { h: "Priority", w: 10 }, { h: "Status", w: 12 },
    { h: "Description", w: 60 }, { h: "Unit", w: 16 }, { h: "Department", w: 18 }, { h: "ERP Module", w: 18 }, { h: "ERP Screen", w: 20 },
    { h: "Raised By (User ID)", w: 18 }, { h: "Raised Date", w: 13 }, { h: "Closed Date", w: 13 }, { h: "Assigned To (User ID)", w: 20 }, { h: "Target Date", w: 13 },
  ],
  issues: [
    { h: "Issue No", w: 10 }, { h: "Type", w: 8 }, { h: "Title", w: 40 }, { h: "Description", w: 60 }, { h: "Priority", w: 10 }, { h: "Status", w: 12 },
    { h: "ERP Module", w: 18 }, { h: "Raised Date", w: 13 }, { h: "Closed Date", w: 13 }, { h: "Assigned To (User ID)", w: 20 },
  ],
  mom: [
    { h: "Sr No", w: 8 }, { h: "MOM Date", w: 13 }, { h: "Point", w: 70 }, { h: "Target Date", w: 13 }, { h: "Status", w: 12 },
    { h: "Assigned To (User ID)", w: 20 }, { h: "Remark", w: 40 },
  ],
  tasks: [
    { h: "Task No", w: 9 }, { h: "Task", w: 70 }, { h: "Given Date", w: 13 }, { h: "Assigned To (User ID)", w: 22 }, { h: "Assigned By (User ID)", w: 22 },
    { h: "Source", w: 22 }, { h: "Department", w: 22 }, { h: "Target Date", w: 13 }, { h: "Status", w: 12 }, { h: "Remark", w: 40 },
  ],
  managers: [
    { h: "User ID", w: 16 }, { h: "Full Name", w: 28 }, { h: "Phone", w: 16 }, { h: "Email", w: 30 }, { h: "Unit", w: 14 },
    { h: "Department", w: 18 }, { h: "Designation", w: 24 }, { h: "Reports To (Manager User ID)", w: 34 },
  ],
};
const DATE_HEADERS = new Set(["Raised Date", "Closed Date", "Target Date", "MOM Date", "Given Date"]);
export const SHEET_NAME: Record<BulkKind, string> = { tickets: "Tickets", issues: "Issues", mom: "MOM", tasks: "Tasks", managers: "Managers & executives" };

const ymd = (v: unknown) => (typeof v === "string" && v ? v.slice(0, 10) : "");
const who = (login: unknown, name: unknown) => String(login || name || "");

function toDate(s: string): Date | string {
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? new Date(s + "T00:00:00Z") : s;
}

export async function exportRows(kind: BulkKind, me: { id: string; role: string }): Promise<any[][]> {
  if (kind === "tickets") {
    const rows = await query<any>(
      `SELECT t.ticket_no, t.type, t.category, t.priority, t.status, t.description, t.unit, t.department, t.erp_module, t.erp_screen,
              c.login_id AS c_login, c.full_name AS c_name, CONVERT(varchar(10), t.raised_date, 23) AS raised_on,
              CONVERT(varchar(10), t.closed_date, 23) AS closed_on, a.login_id AS a_login, a.full_name AS a_name,
              CONVERT(varchar(10), t.target_date, 23) AS target_on
         FROM dbo.tickets t JOIN dbo.users c ON c.id = t.created_by LEFT JOIN dbo.users a ON a.id = t.assigned_to
        ${me.role === "admin" ? "" : "WHERE t.assigned_to=@me OR t.assigned_to IS NULL"}
        ORDER BY t.ticket_no`,
      { me: me.id }
    );
    return rows.map((r) => [Number(r.ticket_no), r.type, r.category, r.priority, r.status, r.description, r.unit, r.department, r.erp_module, r.erp_screen,
      who(r.c_login, r.c_name), toDate(ymd(r.raised_on)), toDate(ymd(r.closed_on)), who(r.a_login, r.a_name), toDate(ymd(r.target_on))]);
  }
  if (kind === "issues") {
    const rows = await query<any>(
      `SELECT i.issue_no, i.type, i.title, i.description, i.priority, i.status, i.erp_module,
              CONVERT(varchar(10), i.raised_date, 23) AS raised_on, CONVERT(varchar(10), i.closed_date, 23) AS closed_on,
              a.login_id AS a_login, a.full_name AS a_name
         FROM dbo.issues i LEFT JOIN dbo.users a ON a.id = i.assigned_to ORDER BY i.issue_no`
    );
    return rows.map((r) => [Number(r.issue_no), r.type, r.title, r.description, r.priority, r.status, r.erp_module,
      toDate(ymd(r.raised_on)), toDate(ymd(r.closed_on)), who(r.a_login, r.a_name)]);
  }
  if (kind === "tasks") {
    const rows = await query<any>(
      `${TEAM_CTE}
       SELECT t.task_no, t.task, CONVERT(varchar(10), t.given_date, 23) AS given_on, a.login_id AS a_login, a.full_name AS a_name,
              b.login_id AS b_login, b.full_name AS b_name, t.source, t.department, CONVERT(varchar(10), t.target_date, 23) AS target_on, t.status, t.remark
         FROM dbo.tasks t JOIN dbo.users a ON a.id = t.assigned_to JOIN dbo.users b ON b.id = t.assigned_by
        ${me.role === "admin" ? "" : "WHERE t.assigned_to=@me OR t.assigned_by=@me OR t.assigned_to IN (SELECT id FROM team)"}
        ORDER BY t.task_no ${TEAM_OPT}`, { me: me.id });
    return rows.map((r) => [Number(r.task_no), r.task, toDate(ymd(r.given_on)), who(r.a_login, r.a_name), who(r.b_login, r.b_name), r.source, r.department, toDate(ymd(r.target_on)), r.status, r.remark]);
  }
  if (kind === "managers") {
    const rows = await query<any>(
      `SELECT u.login_id, u.full_name, u.phone, u.email, u.unit, u.department, u.designation,
              (SELECT STRING_AGG(COALESCE(m.login_id, m.full_name), ', ') FROM dbo.user_managers um JOIN dbo.users m ON m.id = um.manager_id WHERE um.user_id = u.id) AS m_login
         FROM dbo.users u WHERE u.active=1 ORDER BY u.full_name`);
    return rows.map((r) => [r.login_id, r.full_name, r.phone, r.email, r.unit, r.department, r.designation, r.m_login || ""]);
  }
  const rows = await query<any>(
    `SELECT m.sr_no, CONVERT(varchar(10), m.mom_date, 23) AS mom_on, m.point, CONVERT(varchar(10), m.target_date, 23) AS target_on,
            m.status, a.login_id AS a_login, a.full_name AS a_name, m.remark
       FROM dbo.mom_points m LEFT JOIN dbo.users a ON a.id = m.assigned_to ORDER BY m.sr_no`
  );
  return rows.map((r) => [Number(r.sr_no), toDate(ymd(r.mom_on)), r.point, toDate(ymd(r.target_on)), r.status, who(r.a_login, r.a_name), r.remark]);
}

const EXAMPLES: Record<BulkKind, any[]> = {
  tickets: ["", "IT", "Hardware", "Medium", "Open", "Printer in accounts is not printing", "", "", "", "", "ru005", toDate("2026-11-20"), "", "", ""],
  issues: ["", "ERP", "Sales invoice print format wrong", "Details here", "High", "Open", "Sales", toDate("2026-11-20"), "", ""],
  mom: ["", toDate("2026-11-20"), "Share the backup plan with management", toDate("2026-12-05"), "Open", "", ""],
  tasks: ["", "Share the Q3 review deck", toDate("2026-11-25"), "ru005", "", "QBR", "", toDate("2026-12-05"), "Open", ""],
  managers: ["ru005", "Example Person", "9876543210", "", "Unit 1", "MIS", "Executive", "ru001"],
};
// the template shows a manager row (reports to nobody here) and an executive under them, like the gate pass sheet
const EXAMPLES_MGR: any[][] = [
  ["ru001", "Example Manager", "9876543211", "manager@example.com", "Unit 1", "MIS", "Manager", ""],
  ["ru005", "Example Executive", "9876543210", "", "Unit 1", "MIS", "Executive", "ru001"],
];

export async function buildWorkbook(kind: BulkKind, data: any[][] | null, lists?: Awaited<ReturnType<typeof getMasterLists>>) {
  const wb = new ExcelJS.Workbook();
  wb.creator = "To Do Desk";
  const ws = wb.addWorksheet(SHEET_NAME[kind], { views: [{ state: "frozen", ySplit: 1 }] });
  const cols = COLS[kind];
  ws.columns = cols.map((c) => ({ header: c.h, width: c.w }));
  const head = ws.getRow(1);
  head.font = { bold: true, color: { argb: "FFFFFFFF" } };
  head.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF4F46E5" } };
  head.alignment = { vertical: "middle" };
  cols.forEach((c, i) => {
    if (DATE_HEADERS.has(c.h)) ws.getColumn(i + 1).numFmt = "dd-mmm-yyyy";
  });
  for (const r of data ?? (kind === "managers" ? EXAMPLES_MGR : [EXAMPLES[kind]])) ws.addRow(r);
  ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: cols.length } };
  if (!data) {
    const info = wb.addWorksheet("Read me");
    info.getColumn(1).width = 28;
    info.getColumn(2).width = 90;
    const add = (a: string, b = "") => info.addRow([a, b]);
    add("How to use");
    info.getRow(1).font = { bold: true, size: 13 };
    if (kind === "managers") {
      add("1.", "One row per person: the manager first, then their executives. Put the manager's User ID in the last column for each executive. If someone has more than one manager, put all their User IDs there separated by commas (for example ru001, ru007); a filled cell replaces that person's managers. Leave it empty for someone at the top.");
      add("2.", `Don't know an existing manager's User ID? Open the "People" sheet (another tab at the bottom of this file) — it lists everyone already in the system with their User ID and department.`);
      add("3.", "A User ID that already exists is updated (blank cells are left as they are). A new User ID is created; Full Name is then required, the password is Admin@123 and it must be changed at first sign-in.");
      add("4.", "Unit, Department and Designation that are not yet in Masters are added to Masters. Existing people not in the file are not touched.");
      add("5.", "If anything is wrong nothing is imported and every problem is listed. A reporting line that loops back on itself is refused.");
    } else {
    add("1.", "Fill one row per item on the first sheet. The first row is only an EXAMPLE — overwrite or delete it, or it will be imported.");
    add("2.", "Leave the first column (number) empty — numbers are given automatically. Dates: dd-mm-yyyy or yyyy-mm-dd, not in the future.");
    add("3.", `Don't know someone's User ID? Open the "People" sheet (another tab at the bottom of this file) — it lists everyone's name, department and User ID. You can type EITHER the User ID or the person's exact full name in a User ID column; both work.`);
    add("4.", kind === "tasks"
      ? "Assigned To can be anyone active in the system, not only the IT team. Giving the same task to more than one person? List their User IDs or names separated by commas (for example ru005, ru011) — one task is created for each."
      : "Assigned To must be an IT-team member or admin — check the People sheet's \"Role\" column.");
    add("5.", "Resolved / Closed rows need a Closed Date (today is used if left empty). If any row has a problem nothing is imported and the problems are listed.");
    }
    add("");
    if (kind !== "managers") add("Allowed values");
    if (kind !== "managers") info.getRow(info.rowCount).font = { bold: true };
    if (kind !== "managers") add("Type", "IT, ERP");
    if (kind !== "managers") add("Priority", (lists?.priority ?? PRIORITIES).join(", "));
    if (kind !== "managers") add("Status", (kind === "mom" ? MOM_STATUSES : kind === "tasks" ? (lists?.task_status ?? TASK_STATUSES) : STATUSES).join(", "));
    if (lists && kind === "tickets") {
      add("Category (IT)", lists.it_category.join(", "));
      add("Category (ERP)", lists.erp_category.join(", "));
      add("Unit", lists.unit.join(", "));
      add("Department", lists.department.join(", "));
    }
    if (lists && kind === "tasks") { add("Source", lists.task_source.join(", ")); add("Department", lists.department.join(", ")); }
    if (lists && (kind === "tickets" || kind === "issues")) add("ERP Module", lists.erp_module.join(", "));

    // A lookup sheet so a User ID column never needs leaving this file to fill in: every active
    // person, their department and role, sorted by name. Typing the exact Full Name shown here
    // works everywhere a "(User ID)" column is asked for — the import accepts either.
    const people = await query<{ login_id: string; full_name: string | null; department: string | null; role: string }>(
      "SELECT login_id, full_name, department, role FROM dbo.users WHERE active=1 ORDER BY full_name, login_id"
    );
    const roleLabels = await getRoleLabels();
    const ppl = wb.addWorksheet("People");
    ppl.views = [{ state: "frozen", ySplit: 1 }];
    ppl.columns = [
      { header: "Full Name", width: 30 },
      { header: "User ID", width: 16 },
      { header: "Department", width: 20 },
      { header: "Role", width: 12 },
    ];
    const pplHead = ppl.getRow(1);
    pplHead.font = { bold: true, color: { argb: "FFFFFFFF" } };
    pplHead.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF4F46E5" } };
    pplHead.alignment = { vertical: "middle" };
    for (const p of people) ppl.addRow([p.full_name || p.login_id, p.login_id, p.department || "", roleLabels[p.role as keyof typeof roleLabels] || p.role]);
    ppl.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: 4 } };
  }
  return Buffer.from(await wb.xlsx.writeBuffer());
}

// ---------- reading an uploaded file ----------
function cellText(v: any): string {
  if (v == null) return "";
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  if (typeof v === "object") {
    if ("result" in v) return cellText(v.result);
    if ("text" in v) return String(v.text ?? "").trim();
    if ("richText" in v) return v.richText.map((x: any) => x.text).join("").trim();
    return "";
  }
  return String(v).trim();
}

function parseDate(raw: string, label: string, errs: string[]): string | null {
  if (!raw) return null;
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(raw);
  let y: number, mo: number, d: number;
  if (m) [y, mo, d] = [+m[1], +m[2], +m[3]];
  else if ((m = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/.exec(raw))) [d, mo, y] = [+m[1], +m[2], +m[3]];
  else {
    errs.push(`${label} "${raw}" is not a date (use dd-mm-yyyy)`);
    return null;
  }
  const dt = new Date(Date.UTC(y, mo - 1, d));
  if (dt.getUTCMonth() !== mo - 1) {
    errs.push(`${label} "${raw}" is not a real date`);
    return null;
  }
  const s = dt.toISOString().slice(0, 10);
  if (s < "2020-01-01") errs.push(`${label} ${s} is too old`);
  return s;
}

const pick = (raw: string, allowed: readonly string[]) => allowed.find((a) => a.toLowerCase() === raw.toLowerCase());
const today = () => new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);

type Person = { id: string; login_id: string | null; full_name: string | null; role: string };

export async function readSheet(buf: Buffer, kind: BulkKind) {
  const wb = new ExcelJS.Workbook();
  try {
    await wb.xlsx.load(buf as any);
  } catch {
    throw new HttpError(400, "That file could not be read. Upload an .xlsx file (use the template).");
  }
  const ws = wb.worksheets[0];
  if (!ws) throw new HttpError(400, "The file has no sheets");
  const want = COLS[kind].map((c) => c.h);
  const headerRow = ws.getRow(1);
  const idx: Record<string, number> = {};
  headerRow.eachCell((c, n) => {
    idx[cellText(c.value).toLowerCase()] = n;
  });
  const optional = (h: string) => /No$/.test(h) || (kind === "managers" && h !== "User ID");
  const missing = want.filter((h) => !idx[h.toLowerCase()] && !optional(h));
  if (missing.length) throw new HttpError(400, `Wrong columns. Missing: ${missing.join(", ")}. Download the template and keep its headings.`);
  const rows: { n: number; get: (h: string) => string }[] = [];
  ws.eachRow((row, n) => {
    if (n === 1) return;
    const get = (h: string) => (idx[h.toLowerCase()] ? cellText(row.getCell(idx[h.toLowerCase()]).value) : "");
    if (want.some((h) => !/No$/.test(h) && get(h))) rows.push({ n, get });
  });
  if (!rows.length) throw new HttpError(400, "No rows found under the headings");
  if (rows.length > MAX_IMPORT_ROWS) throw new HttpError(400, `Too many rows (${rows.length}). Import at most ${MAX_IMPORT_ROWS} at a time.`);
  return rows;
}

export type ImportResult = { count: number; errors: string[]; notes?: string[] };

export async function importRows(kind: BulkKind, buf: Buffer, me: { id: string; role?: string }, dry: boolean): Promise<ImportResult> {
  const rows = await readSheet(buf, kind);
  const people = await query<Person>("SELECT id, login_id, full_name, role FROM dbo.users WHERE active=1");
  const find = (raw: string, staffOnly: boolean) => {
    const k = raw.toLowerCase();
    return people.find((p) => (!staffOnly || p.role === "admin" || p.role === "agent") && (p.login_id?.toLowerCase() === k || p.full_name?.toLowerCase() === k));
  };
  const lists = await getMasterLists();
  const errors: string[] = [];
  const out: any[] = [];

  if (kind === "tasks") {
    for (const { n, get } of rows) {
      const errs: string[] = [];
      const task = get("Task").slice(0, 1000);
      if (task.length < 3) errs.push("Task is required");
      // Assigned To can list more than one User ID or name, separated by commas — the same task is
      // then created once for each of them, same as giving a task to several people in the app itself.
      const toRaw = get("Assigned To (User ID)");
      const toNames = toRaw.split(",").map((s) => s.trim()).filter(Boolean);
      if (!toNames.length) errs.push("Assigned To is required");
      const toMatches = toNames.map((raw) => ({ raw, p: find(raw, false) }));
      for (const m of toMatches) if (!m.p) errs.push(`Assigned To "${m.raw}" is not an active user`);
      const byRaw = me.role === "admin" ? get("Assigned By (User ID)") : ""; // everyone else always gives the tasks as themselves
      const by = byRaw ? find(byRaw, false) : undefined;
      if (byRaw && !by) errs.push(`Assigned By "${byRaw}" is not an active user`);
      const dept = get("Department");
      if (dept && !lists.department.includes(dept)) errs.push(`Department "${dept}" is not in the Masters list`);
      const source = get("Source");
      if (source && !lists.task_source.includes(source)) errs.push(`Source "${source}" is not in the Masters list`);
      const status = pick(get("Status") || "Open", lists.task_status);
      if (!status) errs.push(`Status must be one of ${lists.task_status.join(", ")}`);
      const given = parseDate(get("Given Date"), "Given Date", errs) || today();
      if (given > today()) errs.push("Given Date cannot be in the future");
      const target = parseDate(get("Target Date"), "Target Date", errs);
      if (!errs.length) {
        for (const m of toMatches) {
          out.push({ task, to: m.p!.id, by: me.role === "admin" ? (by?.id ?? me.id) : me.id, source: source || null, dept: dept || null, status, given, target, remark: get("Remark").slice(0, 1000) || null, done: status === "Done" ? today() : null });
        }
      }
      if (errs.length) errors.push(...errs.map((e) => `Row ${n}: ${e}`));
    }
    if (errors.length) return { count: 0, errors: errors.slice(0, 60) };
    if (dry) return { count: out.length, errors: [] };
    await query(
      `SET XACT_ABORT ON; BEGIN TRAN;
       DECLARE @ids TABLE (id UNIQUEIDENTIFIER);
       INSERT INTO dbo.tasks (task, given_date, assigned_to, assigned_by, source, department, target_date, status, remark, done_date)
       OUTPUT INSERTED.id INTO @ids
       SELECT task, given, [to], [by], source, COALESCE(NULLIF(dept, ''), (SELECT department FROM dbo.users WHERE id=[to])), target, status, remark, done
         FROM OPENJSON(@rows) WITH (task nvarchar(1000) '$.task', given date '$.given', [to] uniqueidentifier '$.to', [by] uniqueidentifier '$.by', source nvarchar(100) '$.source', dept nvarchar(100) '$.dept',
              target date '$.target', status nvarchar(40) '$.status', remark nvarchar(1000) '$.remark', done date '$.done');
       INSERT INTO dbo.task_events (task_id, actor_id, kind, old_value, new_value) SELECT id, @me, 'created', NULL, 'Imported from Excel' FROM @ids;
       COMMIT;`,
      { rows: JSON.stringify(out), me: me.id }
    );
    return { count: out.length, errors: [] };
  }

  if (kind === "managers") return importPeople(rows, people, find, dry);

  for (const { n, get } of rows) {
    const errs: string[] = [];
    const type = kind === "mom" ? "" : pick(get("Type"), ["IT", "ERP"]);
    if (kind !== "mom" && !type) errs.push("Type must be IT or ERP");
    const priority = kind === "mom" ? "" : (get("Priority") ? pick(get("Priority"), lists.priority) : "Medium");
    if (kind !== "mom" && !priority) errs.push(`Priority must be one of ${lists.priority.join(", ")}`);
    const status = pick(get("Status") || "Open", kind === "mom" ? MOM_STATUSES : STATUSES);
    if (!status) errs.push(`Status must be one of ${(kind === "mom" ? MOM_STATUSES : STATUSES).join(", ")}`);
    const asg = get("Assigned To (User ID)");
    let assignee: string | null = null;
    if (asg) {
      const p = find(asg, true);
      if (!p) errs.push(`Assigned To "${asg}" is not an active IT-team member or admin`);
      else assignee = p.id;
    }

    if (kind === "mom") {
      const momOn = parseDate(get("MOM Date"), "MOM Date", errs);
      if (!momOn) errs.push("MOM Date is required");
      const point = get("Point").slice(0, 1000);
      if (point.length < 3) errs.push("Point is required");
      out.push({ mom: momOn, point, target: parseDate(get("Target Date"), "Target Date", errs), status, assignee, remark: get("Remark").slice(0, 1000) || null });
    } else {
      const raised = parseDate(get("Raised Date"), "Raised Date", errs) || today();
      if (raised > today()) errs.push("Raised Date cannot be in the future");
      const done = status === "Resolved" || status === "Closed";
      let closed: string | null = null;
      if (done) {
        closed = parseDate(get("Closed Date"), "Closed Date", errs) || today();
        if (closed < raised) errs.push("Closed Date is before the Raised Date");
        if (closed > today()) errs.push("Closed Date cannot be in the future");
      }
      const description = get("Description").slice(0, 5000);
      const erpModule = get("ERP Module");
      if (type === "ERP" && erpModule && !lists.erp_module.includes(erpModule)) errs.push(`ERP Module "${erpModule}" is not in the Masters list`);
      if (kind === "issues") {
        const title = get("Title").slice(0, 150);
        if (title.length < 3) errs.push("Title is required");
        out.push({ type, title, description, priority, status, erp: type === "ERP" && erpModule ? erpModule : null, raised, closed, assignee });
      } else {
        if (description.length < 5) errs.push("Description is required");
        const cats = type === "IT" ? lists.it_category : lists.erp_category;
        const category = get("Category");
        if (!cats.includes(category)) errs.push(`Category "${category}" is not valid for ${type || "this type"}`);
        const unit = get("Unit"), dept = get("Department");
        if (unit && !lists.unit.includes(unit)) errs.push(`Unit "${unit}" is not in the Masters list`);
        if (dept && !lists.department.includes(dept)) errs.push(`Department "${dept}" is not in the Masters list`);
        const by = get("Raised By (User ID)");
        let creator = me.id;
        if (by) {
          const p = find(by, false);
          if (!p) errs.push(`Raised By "${by}" is not an active user`);
          else creator = p.id;
        }
        const firstLine = description.split(/\r?\n/).find((l) => l.trim()) || description;
        out.push({
          type, category, priority, status, title: firstLine.trim().replace(/\s+/g, " ").slice(0, 120), description,
          unit: unit || null, dept: dept || null, erp: type === "ERP" && erpModule ? erpModule : null,
          screen: type === "ERP" ? get("ERP Screen").slice(0, 150) || null : null,
          creator, raised, closed, assignee, target: parseDate(get("Target Date"), "Target Date", errs),
        });
      }
    }
    if (errs.length) errors.push(...errs.map((e) => `Row ${n}: ${e}`));
  }
  if (errors.length) return { count: 0, errors: errors.slice(0, 60).concat(errors.length > 60 ? [`…and ${errors.length - 60} more problems`] : []) };
  if (dry) return { count: out.length, errors: [] };

  const json = JSON.stringify(out);
  if (kind === "mom") {
    await query(
      `INSERT INTO dbo.mom_points (mom_date, point, target_date, status, assigned_to, remark, created_by)
       SELECT mom, point, target, status, assignee, remark, @me
         FROM OPENJSON(@rows) WITH (mom date '$.mom', point nvarchar(1000) '$.point', target date '$.target', status nvarchar(20) '$.status', assignee uniqueidentifier '$.assignee', remark nvarchar(1000) '$.remark')`,
      { rows: json, me: me.id }
    );
  } else if (kind === "issues") {
    await query(
      `SET XACT_ABORT ON; BEGIN TRAN;
       DECLARE @ids TABLE (id UNIQUEIDENTIFIER);
       INSERT INTO dbo.issues (type, title, description, priority, status, erp_module, created_by, assigned_to, raised_date, closed_date, created_at, updated_at, resolved_at)
       OUTPUT INSERTED.id INTO @ids
       SELECT type, title, description, priority, status, erp, @me, assignee, raised, closed,
              DATEADD(minute,-330,DATEADD(hour,9,CAST(raised AS datetime2))), SYSUTCDATETIME(),
              CASE WHEN closed IS NULL THEN NULL ELSE DATEADD(minute,-330,DATEADD(hour,12,CAST(closed AS datetime2))) END
         FROM OPENJSON(@rows) WITH (type nvarchar(10) '$.type', title nvarchar(150) '$.title', description nvarchar(max) '$.description', priority nvarchar(10) '$.priority',
              status nvarchar(20) '$.status', erp nvarchar(100) '$.erp', assignee uniqueidentifier '$.assignee', raised date '$.raised', closed date '$.closed');
       INSERT INTO dbo.issue_events (issue_id, actor_id, action, detail) SELECT id, @me, 'created', 'Imported from Excel' FROM @ids;
       COMMIT;`,
      { rows: json, me: me.id }
    );
  } else {
    await query(
      `SET XACT_ABORT ON; BEGIN TRAN;
       DECLARE @ids TABLE (id UNIQUEIDENTIFIER);
       INSERT INTO dbo.tickets (type, category, priority, status, title, description, unit, department, erp_module, erp_screen, created_by, assigned_to, raised_date, closed_date, target_date, created_at, updated_at, resolved_at)
       OUTPUT INSERTED.id INTO @ids
       SELECT type, category, priority, status, title, description, unit, dept, erp, screen, creator, assignee, raised, closed, target,
              DATEADD(minute,-330,DATEADD(hour,9,CAST(raised AS datetime2))), SYSUTCDATETIME(),
              CASE WHEN closed IS NULL THEN NULL ELSE DATEADD(minute,-330,DATEADD(hour,12,CAST(closed AS datetime2))) END
         FROM OPENJSON(@rows) WITH (type nvarchar(10) '$.type', category nvarchar(100) '$.category', priority nvarchar(10) '$.priority', status nvarchar(20) '$.status',
              title nvarchar(150) '$.title', description nvarchar(max) '$.description', unit nvarchar(100) '$.unit', dept nvarchar(100) '$.dept', erp nvarchar(100) '$.erp',
              screen nvarchar(150) '$.screen', creator uniqueidentifier '$.creator', assignee uniqueidentifier '$.assignee', raised date '$.raised', closed date '$.closed', target date '$.target');
       INSERT INTO dbo.ticket_events (ticket_id, actor_id, action, detail) SELECT id, @me, 'created', 'Imported from Excel' FROM @ids;
       COMMIT;`,
      { rows: json, me: me.id }
    );
  }
  return { count: out.length, errors: [] };
}


/** Managers & executives: creates missing users, updates existing ones (blank cells stay as they are), sets who reports to whom. */
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
async function importPeople(
  rows: { n: number; get: (h: string) => string }[],
  people: Person[],
  find: (raw: string, staffOnly: boolean) => Person | undefined,
  dry: boolean
): Promise<ImportResult> {
  const everyone = await query<{ id: string; login_id: string | null; full_name: string | null; email: string | null; active: boolean }>(
    "SELECT id, login_id, full_name, email, active FROM dbo.users"
  );
  const links = await query<{ user_id: string; manager_id: string }>("SELECT user_id, manager_id FROM dbo.user_managers");
  const byLogin = new Map(everyone.filter((u) => u.login_id).map((u) => [u.login_id!.toLowerCase(), u]));
  const loginOf = new Map(everyone.map((u) => [u.id, (u.login_id || "").toLowerCase()]));
  const sheetIds = new Set(rows.map((r) => r.get("User ID").toLowerCase()).filter(Boolean));
  const errors: string[] = [];
  const out: any[] = [];
  const seen = new Set<string>();
  const newMasters = new Map<string, Set<string>>();
  const lists = await getMasterLists();
  // who reports to whom today (several managers per person are allowed)
  const mgrOf = new Map<string, Set<string>>();
  for (const l of links) {
    const u = loginOf.get(l.user_id), m = loginOf.get(l.manager_id);
    if (u && m) (mgrOf.get(u) ?? mgrOf.set(u, new Set()).get(u)!).add(m);
  }
  let created = 0, updated = 0;

  for (const { n, get } of rows) {
    const errs: string[] = [];
    const login = get("User ID").toLowerCase();
    if (!login || !/^[a-z0-9._@-]{1,100}$/.test(login) || login.includes("--")) errs.push(`User ID "${get("User ID")}" can use letters, numbers and . _ @ - only`);
    if (seen.has(login)) errs.push(`User ID "${login}" appears twice in the file`);
    seen.add(login);
    const existing = byLogin.get(login);
    if (existing && !existing.active) errs.push(`"${login}" is a disabled account. Enable it on the Users page first`);
    const name = get("Full Name").replace(/\s+/g, " ").slice(0, 200);
    if (!existing && name.length < 2) errs.push(`"${login}" is new, so Full Name is required`);
    const phone = get("Phone");
    if (phone && !/^[0-9+()\-\s]{6,20}$/.test(phone)) errs.push(`Phone "${phone}" is not valid`);
    const email = get("Email").toLowerCase();
    if (email) {
      if (!EMAIL_RE.test(email)) errs.push(`Email "${email}" is not valid`);
      // the same email may be shared by several people, so no duplicate check
    }
    const unit = get("Unit").slice(0, 100), dept = get("Department").slice(0, 100), desig = get("Designation").slice(0, 100);
    for (const [kind, v, list] of [["unit", unit, lists.unit], ["department", dept, lists.department], ["designation", desig, lists.designation]] as const) {
      if (v && !list.some((x) => x.toLowerCase() === v.toLowerCase())) {
        if (!newMasters.has(kind)) newMasters.set(kind, new Set());
        newMasters.get(kind)!.add(v);
      }
    }
    const mRaw = get("Reports To (Manager User ID)");
    // one or several managers, separated by commas (or ; or /). Filling the cell replaces this person's managers.
    const mgrs: string[] = [];
    for (const part of mRaw.split(/[,;/\n]/).map((x) => x.trim()).filter(Boolean)) {
      const k = part.toLowerCase();
      const hit = sheetIds.has(k) ? k : find(part, false)?.login_id?.toLowerCase() ?? (byLogin.get(k)?.active ? k : undefined);
      if (!hit) errs.push(`Reports To "${part}" is not in the file or an active user`);
      else if (hit === login) errs.push("A person cannot report to themselves");
      else if (!mgrs.includes(hit)) mgrs.push(hit);
    }
    if (mgrs.length > 10) errs.push("At most 10 managers per person");
    if (!errs.length) {
      if (mgrs.length) mgrOf.set(login, new Set(mgrs));
      existing ? updated++ : created++;
      out.push({ login, name: name || null, phone: phone || null, email: email || null, unit: unit || null, dept: dept || null, desig: desig || null, mgrs, isNew: !existing });
    } else errors.push(...errs.map((e) => `Row ${n}: ${e}`));
  }
  // a reporting chain must never loop back on itself
  for (const o of out) {
    const todo = [...(o.mgrs as string[])], seenUp = new Set<string>();
    let looped = false;
    while (todo.length && seenUp.size < 5000) {
      const cur = todo.pop()!;
      if (cur === o.login) { looped = true; break; }
      if (seenUp.has(cur)) continue;
      seenUp.add(cur);
      todo.push(...(mgrOf.get(cur) ?? []));
    }
    if (looped) errors.push(`${o.login}: the reporting chain loops back on itself`);
  }
  if (errors.length) return { count: 0, errors: errors.slice(0, 60).concat(errors.length > 60 ? [`…and ${errors.length - 60} more problems`] : []) };

  const added = [...newMasters.entries()].flatMap(([k, s]) => [...s].map((v) => ({ kind: k, value: v })));
  const notes = [
    `${created} new user${created === 1 ? "" : "s"} will be created (password Admin@123, changed at first sign-in)`,
    `${updated} existing user${updated === 1 ? "" : "s"} will be updated (blank cells stay as they are)`,
    ...(added.length ? [`Added to Masters: ${added.map((a) => a.value).join(", ")}`] : []),
    "People not in the file are not touched",
  ];
  if (dry) return { count: out.length, errors: [], notes };

  const hash = await hashPassword("Admin@123");
  await query(
    `SET XACT_ABORT ON; BEGIN TRAN;
     IF OBJECT_ID('dbo.masters') IS NOT NULL
       INSERT INTO dbo.masters (kind, value, sort_order)
       SELECT j.kind, j.value, (SELECT ISNULL(MAX(m.sort_order),0) FROM dbo.masters m WHERE m.kind=j.kind) + 10 * ROW_NUMBER() OVER (PARTITION BY j.kind ORDER BY j.value)
         FROM OPENJSON(@masters) WITH (kind nvarchar(20) '$.kind', value nvarchar(100) '$.value') j
        WHERE NOT EXISTS (SELECT 1 FROM dbo.masters m WHERE m.kind=j.kind AND m.value=j.value);
     ;WITH j AS (SELECT * FROM OPENJSON(@rows) WITH (login nvarchar(100) '$.login', name nvarchar(200) '$.name', phone nvarchar(20) '$.phone', email nvarchar(200) '$.email',
          unit nvarchar(100) '$.unit', dept nvarchar(100) '$.dept', desig nvarchar(100) '$.desig', isNew bit '$.isNew'))
     UPDATE u SET full_name=COALESCE(j.name,u.full_name), phone=COALESCE(j.phone,u.phone), email=COALESCE(j.email,u.email),
                  unit=COALESCE(j.unit,u.unit), department=COALESCE(j.dept,u.department), designation=COALESCE(j.desig,u.designation)
       FROM dbo.users u JOIN j ON j.login = u.login_id WHERE j.isNew = 0;
     INSERT INTO dbo.users (login_id, full_name, role, phone, email, unit, department, designation, source, password_hash, must_change_password)
     SELECT j.login, j.name, 'user', j.phone, j.email, j.unit, j.dept, j.desig, 'local', @hash, 1
       FROM OPENJSON(@rows) WITH (login nvarchar(100) '$.login', name nvarchar(200) '$.name', phone nvarchar(20) '$.phone', email nvarchar(200) '$.email',
          unit nvarchar(100) '$.unit', dept nvarchar(100) '$.dept', desig nvarchar(100) '$.desig', isNew bit '$.isNew') j
      WHERE j.isNew = 1;
     DELETE um FROM dbo.user_managers um JOIN dbo.users u ON u.id = um.user_id JOIN OPENJSON(@repl) WITH (login nvarchar(100) '$') r ON r.login = u.login_id;
     INSERT INTO dbo.user_managers (user_id, manager_id)
     SELECT DISTINCT u.id, m.id FROM OPENJSON(@links) WITH (login nvarchar(100) '$.login', mgr nvarchar(100) '$.mgr') j
       JOIN dbo.users u ON u.login_id = j.login JOIN dbo.users m ON m.login_id = j.mgr;
     COMMIT;`,
    {
      rows: JSON.stringify(out), masters: JSON.stringify(added), hash,
      repl: JSON.stringify(out.filter((o) => o.mgrs.length).map((o) => o.login)),
      links: JSON.stringify(out.flatMap((o) => (o.mgrs as string[]).map((m) => ({ login: o.login, mgr: m })))),
    }
  );
  return { count: out.length, errors: [], notes };
}
