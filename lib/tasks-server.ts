import { isGuid, query } from "./db";
import { HttpError } from "./http";
import { getMasterList, getMasterLists } from "./masters";
import { pushConfigured, sendPushInBackground } from "./push";
import type { DbUser } from "./server";

export const istToday = () => new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const day = (v: any) => (v ? new Date(v.getTime ? v.getTime() : v).toISOString().slice(0, 10) : null);

/** SQL prefix: a CTE `team` holding everyone below @me in the reporting lines (any depth; a person with two managers appears under both). Use IN (SELECT id FROM team) so repeats do not matter. */
export const TEAM_CTE = `;WITH team AS (
    SELECT user_id AS id FROM dbo.user_managers WHERE manager_id = @me
    UNION ALL
    SELECT um.user_id FROM dbo.user_managers um JOIN team ON um.manager_id = team.id
  )`;
export const TEAM_OPT = "OPTION (MAXRECURSION 30)";

export const TASK_SELECT = `SELECT t.id, t.task_no, t.task, CONVERT(varchar(10), t.given_date, 23) AS given_on,
       t.assigned_to, a.full_name AS assignee_name, t.assigned_by, b.full_name AS assigner_name, t.source, t.department,
       CONVERT(varchar(10), t.target_date, 23) AS target_on, t.status, t.remark, CONVERT(varchar(10), t.done_date, 23) AS done_on
  FROM dbo.tasks t JOIN dbo.users a ON a.id = t.assigned_to JOIN dbo.users b ON b.id = t.assigned_by`;

/** Who may see a task: admin, the assignee, the giver, or anyone above the assignee in the hierarchy. */
export async function canSeeTask(taskId: string, me: DbUser): Promise<{ t: any; isTeamLead: boolean }> {
  if (!isGuid(taskId)) throw new HttpError(404, "Task not found");
  const [t] = await query<any>("SELECT id, assigned_to, assigned_by, status, target_date, remark, source, task FROM dbo.tasks WHERE id=@id", { id: taskId });
  if (!t) throw new HttpError(404, "Task not found");
  const [r] = await query<{ n: number }>(`${TEAM_CTE} SELECT COUNT(*) AS n FROM team WHERE id=@to ${TEAM_OPT}`, { me: me.id, to: t.assigned_to });
  const isTeamLead = (r?.n ?? 0) > 0;
  if (me.role !== "admin" && t.assigned_to !== me.id && t.assigned_by !== me.id && !isTeamLead) throw new HttpError(404, "Task not found");
  return { t, isTeamLead };
}

export async function logTaskEvent(taskId: string, actorId: string | null, kind: string, oldV: string | null, newV: string | null) {
  await query("INSERT INTO dbo.task_events (task_id, actor_id, kind, old_value, new_value) VALUES (@t, @a, @k, @o, @n)", {
    t: taskId, a: actorId, k: kind, o: oldV?.slice(0, 1000) ?? null, n: newV?.slice(0, 1000) ?? null,
  });
  pushForEvent(taskId, actorId, kind, oldV, newV).catch((e) => console.error("event push failed:", e));
}

function pushBodyFor(kind: string, actor: string, oldV: string | null, newV: string | null): string {
  const isDate = (v: string | null) => !!v && DATE_RE.test(v);
  switch (kind) {
    case "created": return `${actor} gave you this task${isDate(newV) ? `, target ${newV}` : ""}`;
    case "status": return `${actor} changed the status: ${oldV} → ${newV}`;
    case "remark": return `${actor}: ${newV || "(cleared remark)"}`;
    case "target": return `${actor} moved the target date: ${isDate(oldV) ? oldV : "none"} → ${isDate(newV) ? newV : "none"}`;
    case "edited": return oldV === "reassigned" ? `${actor} reassigned this to ${newV}` : `${actor} edited the task`;
    default: return `${actor} updated this task`;
  }
}

/** Pushes to whichever of {assignee, giver} didn't just make this change — same pairing the Updates pad uses. No-op if push isn't configured. */
async function pushForEvent(taskId: string, actorId: string | null, kind: string, oldV: string | null, newV: string | null) {
  if (!pushConfigured()) return;
  const [t] = await query<{ task_no: number; task: string; assigned_to: string; assigned_by: string }>(
    "SELECT task_no, task, assigned_to, assigned_by FROM dbo.tasks WHERE id=@id",
    { id: taskId }
  );
  if (!t) return;
  const recipients = [...new Set([t.assigned_to, t.assigned_by])].filter((id) => id && id !== actorId);
  if (!recipients.length) return;

  let actorName = "Someone";
  if (actorId) {
    const [a] = await query<{ full_name: string | null; login_id: string }>("SELECT full_name, login_id FROM dbo.users WHERE id=@id", { id: actorId });
    if (a) actorName = a.full_name || a.login_id;
  }
  sendPushInBackground(recipients, `#${t.task_no} ${t.task}`.slice(0, 120), pushBodyFor(kind, actorName, oldV, newV), {
    taskId,
    taskNo: String(t.task_no),
    kind,
  });
}

export type TaskPatch = {
  status?: string;
  remark?: string;
  target_on?: string | null;
  task?: string;
  assigned_to?: string;
  source?: string;
  department?: string;
};

/**
 * The task text, person and source are locked: only an admin can change them.
 * Status and remark can be set by the assignee, the person who gave the task, anyone
 * above the assignee in the reporting line (a manager, via isTeamLead), or an admin.
 * The assignee, the giver, a manager or an admin can move the target date (every change is kept).
 * Shared by the PATCH /api/tasks/:id route and the MCP "update_task" tool, so both enforce the
 * exact same rules. Returns the new assignee's id when the task was reassigned, else null — the
 * caller is responsible for firing the "task assigned" notification.
 */
export async function applyTaskPatch(id: string, me: DbUser, b: TaskPatch): Promise<{ reassignedTo: string | null }> {
  const { t, isTeamLead } = await canSeeTask(id, me);
  const isAdmin = me.role === "admin";
  const isAssignee = t.assigned_to === me.id;
  const isGiver = t.assigned_by === me.id;
  const canUpdate = isAssignee || isGiver || isTeamLead || isAdmin;
  const sets: string[] = [];
  const p: Record<string, unknown> = { id };
  let reassignedTo: string | null = null;

  if (b.status !== undefined) {
    if (!canUpdate) throw new HttpError(403, "Only the person the task is given to, the person who gave it, or their manager can change its status");
    if (!(await getMasterList("task_status")).includes(b.status)) throw new HttpError(400, "Invalid status");
    if (b.status !== t.status) {
      sets.push("status=@status", b.status === "Done" ? "done_date=@today" : "done_date=NULL");
      p.status = b.status; p.today = istToday();
      await logTaskEvent(id, me.id, "status", t.status, b.status);
    }
  }
  if (b.remark !== undefined) {
    if (!canUpdate) throw new HttpError(403, "Only the person the task is given to, the person who gave it, or their manager can write the remark");
    const r = String(b.remark ?? "").trim().slice(0, 1000);
    if (r !== (t.remark ?? "")) {
      sets.push("remark=@remark"); p.remark = r || null;
      await logTaskEvent(id, me.id, "remark", t.remark ?? null, r || null);
    }
  }
  if (b.target_on !== undefined) {
    if (!canUpdate) throw new HttpError(403, "You cannot change this target date");
    const v = b.target_on ? String(b.target_on) : null;
    if (v && (!DATE_RE.test(v) || v < "2020-01-01")) throw new HttpError(400, "Invalid target date");
    const old = day(t.target_date);
    if (v !== old) {
      sets.push("target_date=@target"); p.target = v;
      await logTaskEvent(id, me.id, "target", old, v);
    }
  }
  // admin only: the locked fields
  if (b.task !== undefined || b.assigned_to !== undefined || b.source !== undefined || b.department !== undefined) {
    if (!isAdmin) throw new HttpError(403, "Only an admin can edit a task");
    if (b.task !== undefined) {
      const task = String(b.task).trim().slice(0, 1000);
      if (task.length < 3) throw new HttpError(400, "Write the task");
      sets.push("task=@task"); p.task = task;
      await logTaskEvent(id, me.id, "edited", t.task, task);
    }
    if (b.assigned_to !== undefined) {
      if (!isGuid(String(b.assigned_to))) throw new HttpError(400, "Choose a person");
      const [u] = await query<{ full_name: string }>("SELECT full_name FROM dbo.users WHERE id=@id AND active=1", { id: b.assigned_to });
      if (!u) throw new HttpError(400, "Choose an active person");
      const reassigned = b.assigned_to !== t.assigned_to;
      sets.push("assigned_to=@to"); p.to = b.assigned_to;
      await logTaskEvent(id, me.id, "edited", "reassigned", u.full_name);
      if (reassigned) reassignedTo = b.assigned_to;
    }
    if (b.department !== undefined) {
      const dp = String(b.department ?? "").trim();
      if (dp && !(await getMasterLists()).department.includes(dp)) throw new HttpError(400, "Choose the department from the list");
      sets.push("department=@dept"); p.dept = dp || null;
    }
    if (b.source !== undefined) {
      const s = String(b.source ?? "").trim();
      if (s && !(await getMasterLists()).task_source.includes(s)) throw new HttpError(400, "Choose the source from the list");
      sets.push("source=@source"); p.source = s || null;
    }
  }
  if (sets.length) await query(`UPDATE dbo.tasks SET ${sets.join(", ")}, updated_at=SYSUTCDATETIME() WHERE id=@id`, p);
  return { reassignedTo };
}

export async function attachHistory<T extends { id: string }>(rows: T[]): Promise<(T & { history: { from: string | null; to: string | null }[] })[]> {
  if (!rows.length) return [];
  const ev = await query<{ task_id: string; old_value: string | null; new_value: string | null }>(
    "SELECT task_id, old_value, new_value FROM dbo.task_events WHERE kind='target' ORDER BY id"
  );
  const by = new Map<string, { from: string | null; to: string | null }[]>();
  for (const e of ev) {
    const k = String(e.task_id).toLowerCase();
    if (!by.has(k)) by.set(k, []);
    by.get(k)!.push({ from: e.old_value, to: e.new_value });
  }
  return rows.map((r) => ({ ...r, history: by.get(String(r.id).toLowerCase()) ?? [] }));
}

/**
 * Gives one task to one or more people — one independent copy per person, each with its own
 * status, remark and target date from then on. Shared by POST /api/tasks and the MCP "create_task"
 * tool, so both insert rows and log "created" events exactly the same way.
 */
export async function createTasks(
  me: DbUser,
  opts: { task: string; toIds: string[]; source: string | null; department: string; target: string | null }
): Promise<string[]> {
  const ids: string[] = [];
  for (const to of opts.toIds) {
    const [row] = await query<{ id: string }>(
      `INSERT INTO dbo.tasks (task, assigned_to, assigned_by, source, target_date, department)
       OUTPUT INSERTED.id
       SELECT @task, @to, @me, @source, @target, COALESCE(NULLIF(@dept, ''), (SELECT department FROM dbo.users WHERE id=@to))`,
      { task: opts.task, to, me: me.id, source: opts.source, target: opts.target, dept: opts.department }
    );
    await logTaskEvent(row.id, me.id, "created", null, opts.target);
    ids.push(row.id);
  }
  return ids;
}

export type PersonMatch = { id: string; name: string; login_id: string };

/**
 * Matches a person by User ID or full name (exact, case-insensitive first; a unique partial
 * match otherwise). Shared by the Excel bulk-import matcher's logic and the MCP tools, so a
 * person can be given a task by typing either their User ID or their name.
 */
export async function resolvePerson(raw: string): Promise<{ person: PersonMatch | null; suggestions: PersonMatch[] }> {
  const q = raw.trim();
  if (!q) return { person: null, suggestions: [] };
  const people = await query<{ id: string; login_id: string; full_name: string | null }>(
    "SELECT id, login_id, full_name FROM dbo.users WHERE active=1"
  );
  const norm: PersonMatch[] = people.map((p) => ({ id: p.id, login_id: p.login_id, name: p.full_name || p.login_id }));
  if (isGuid(q)) {
    const exact = norm.find((p) => p.id === q.toLowerCase());
    if (exact) return { person: exact, suggestions: [] };
  }
  const k = q.toLowerCase();
  const exact = norm.find((p) => p.login_id.toLowerCase() === k || p.name.toLowerCase() === k);
  if (exact) return { person: exact, suggestions: [] };
  const partial = norm.filter((p) => p.name.toLowerCase().includes(k) || p.login_id.toLowerCase().includes(k));
  if (partial.length === 1) return { person: partial[0], suggestions: [] };
  return { person: null, suggestions: partial.slice(0, 8) };
}

/**
 * The same "recent activity on tasks you gave or were given" feed shown on the Overview page's
 * Updates pad — shared with the MCP "list_updates" tool so both read it the same way.
 */
export async function getUpdateFeed(me: DbUser) {
  let [row] = await query<{ last_seen_at: string }>("SELECT last_seen_at FROM dbo.update_reads WHERE user_id=@me", { me: me.id });
  if (!row) {
    await query("INSERT INTO dbo.update_reads (user_id) VALUES (@me)", { me: me.id });
    [row] = await query<{ last_seen_at: string }>("SELECT last_seen_at FROM dbo.update_reads WHERE user_id=@me", { me: me.id });
  }
  const lastSeenAt = row.last_seen_at;

  const rows = await query<any>(
    `SELECT TOP 300 e.id, e.kind, e.old_value, e.new_value, e.created_at,
            t.id AS task_id, t.task_no, t.task, t.assigned_to, t.assigned_by,
            ass.full_name AS assignee_name, ass.login_id AS assignee_login,
            giv.full_name AS giver_name, giv.login_id AS giver_login,
            act.full_name AS actor_name, act.login_id AS actor_login
       FROM dbo.task_events e
       JOIN dbo.tasks t ON t.id = e.task_id
       JOIN dbo.users ass ON ass.id = t.assigned_to
       JOIN dbo.users giv ON giv.id = t.assigned_by
       LEFT JOIN dbo.users act ON act.id = e.actor_id
      WHERE (t.assigned_to=@me OR t.assigned_by=@me) AND (e.actor_id IS NULL OR e.actor_id <> @me)
      ORDER BY e.id DESC`,
    { me: me.id }
  );

  return {
    lastSeenAt,
    items: rows.map((r) => ({
      id: r.id,
      kind: r.kind,
      old_value: r.old_value,
      new_value: r.new_value,
      created_at: r.created_at,
      task_id: r.task_id,
      task_no: r.task_no,
      task: r.task,
      direction: (r.assigned_to === me.id ? "for_me" : "by_me") as "for_me" | "by_me",
      assignee_name: r.assignee_name || r.assignee_login,
      giver_name: r.giver_name || r.giver_login,
      actor_name: r.actor_name || r.actor_login || "Someone",
      unread: new Date(r.created_at) > new Date(lastSeenAt),
    })),
  };
}

/** "Mark all as read" — moves the person's last-seen mark to now. Shared with the MCP "mark_updates_read" tool. */
export async function markUpdatesSeen(userId: string) {
  await query(
    `UPDATE dbo.update_reads SET last_seen_at = SYSUTCDATETIME() WHERE user_id=@me;
     IF @@ROWCOUNT = 0 INSERT INTO dbo.update_reads (user_id) VALUES (@me);`,
    { me: userId }
  );
}

const OVERVIEW_COUNTS = `COUNT(CASE WHEN t.status NOT IN ('Done','Not mine') THEN 1 END) AS open_n,
  COUNT(CASE WHEN t.status NOT IN ('Done','Not mine') AND t.target_date < @today THEN 1 END) AS overdue,
  COUNT(CASE WHEN t.status NOT IN ('Done','Not mine') AND t.target_date = @today THEN 1 END) AS due_today,
  COUNT(CASE WHEN t.status NOT IN ('Done','Not mine') AND t.target_date IS NULL THEN 1 END) AS no_target,
  COUNT(CASE WHEN t.status = 'Stuck - Need Help' THEN 1 END) AS stuck,
  COUNT(CASE WHEN t.status = 'Not mine' THEN 1 END) AS not_mine,
  COUNT(CASE WHEN t.status = 'Done' THEN 1 END) AS done_n`;

/** Counts for the Overview: my tasks, tasks I gave, and (for managers) the team. Shared with the MCP "overview" tool. */
export async function getOverview(me: DbUser) {
  const p = { me: me.id, today: istToday() };
  const [mine] = await query<any>(`SELECT ${OVERVIEW_COUNTS} FROM dbo.tasks t WHERE t.assigned_to=@me`, p);
  const [given] = await query<any>(`SELECT ${OVERVIEW_COUNTS} FROM dbo.tasks t WHERE t.assigned_by=@me AND t.assigned_to<>@me`, p);
  const members = await query<any>(
    `${TEAM_CTE}
     SELECT u.id, COALESCE(NULLIF(u.full_name,''), u.login_id) AS name, ${OVERVIEW_COUNTS}
       FROM dbo.users u LEFT JOIN dbo.tasks t ON t.assigned_to = u.id
      WHERE u.id IN (SELECT id FROM team) AND u.active=1
      GROUP BY u.id, u.full_name, u.login_id ORDER BY 2 ${TEAM_OPT}`,
    p
  );
  const team = members.reduce(
    (a: any, m: any) => ({ open_n: a.open_n + m.open_n, overdue: a.overdue + m.overdue, due_today: a.due_today + m.due_today, stuck: a.stuck + m.stuck, not_mine: a.not_mine + m.not_mine, done_n: a.done_n + m.done_n }),
    { open_n: 0, overdue: 0, due_today: 0, stuck: 0, not_mine: 0, done_n: 0 }
  );
  return { mine, given, team: members.length ? team : null, members };
}
