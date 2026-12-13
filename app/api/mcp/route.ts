import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { z } from "zod";
import { isGuid, query } from "@/lib/db";
import { HttpError } from "@/lib/http";
import { getMasterList, getMasterLists } from "@/lib/masters";
import { baseUrl, hashSecret } from "@/lib/oauth";
import type { DbUser } from "@/lib/server";
import {
  applyTaskPatch,
  attachHistory,
  canSeeTask,
  createTasks,
  getOverview,
  getUpdateFeed,
  istToday,
  markUpdatesSeen,
  resolvePerson,
  TASK_SELECT,
  TEAM_CTE,
  TEAM_OPT,
} from "@/lib/tasks-server";
import { notifyTaskAssignedInBackground } from "@/lib/task-notify";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** Bearer-token auth for the MCP endpoint: looks up the OAuth access token issued by /api/oauth/token. */
async function requireMcpUser(req: NextRequest): Promise<DbUser> {
  const m = /^Bearer\s+(.+)$/i.exec(req.headers.get("authorization") || "");
  if (!m) throw new HttpError(401, "Missing bearer token");
  const tokenHash = hashSecret(m[1].trim());
  const [row] = await query<{ user_id: string; access_expires_at: string; revoked: boolean }>(
    "SELECT user_id, access_expires_at, revoked FROM dbo.oauth_tokens WHERE access_hash=@h",
    { h: tokenHash }
  );
  if (!row || row.revoked || new Date(row.access_expires_at) < new Date()) throw new HttpError(401, "Token expired or revoked");
  query("UPDATE dbo.oauth_tokens SET last_used_at=SYSUTCDATETIME() WHERE access_hash=@h", { h: tokenHash }).catch(() => {});
  const [u] = await query<DbUser>(
    "SELECT id, login_id, email, full_name, role, phone, unit, department, active, must_change_password, source FROM dbo.users WHERE id=@id",
    { id: row.user_id }
  );
  if (!u || !u.active) throw new HttpError(401, "Account not available");
  return u;
}

const text = (s: string) => ({ content: [{ type: "text" as const, text: s }] });
const errText = (s: string) => ({ content: [{ type: "text" as const, text: s }], isError: true });

/** Wraps a tool handler so a thrown HttpError (or anything else) comes back as a normal tool error, not a transport failure. */
function safe<A extends any[]>(fn: (...a: A) => Promise<{ content: { type: "text"; text: string }[]; isError?: boolean }>) {
  return async (...a: A) => {
    try {
      return await fn(...a);
    } catch (e: any) {
      return errText(e instanceof HttpError ? e.message : e?.message || "Something went wrong");
    }
  };
}

const fmtTask = (t: any) =>
  `#${t.task_no} [${t.status}] ${t.task}\n  → ${t.assignee_name} · given by ${t.assigner_name} · given ${t.given_on}` +
  `${t.target_on ? ` · target ${t.target_on}` : " · no target date"}${t.department ? ` · ${t.department}` : ""}${t.source ? ` · ${t.source}` : ""}` +
  `${t.remark ? `\n  remark: ${t.remark}` : ""}`;

/** Resolves a name/User ID to an active person, or throws a friendly HttpError listing close matches. */
async function mustResolvePerson(raw: string) {
  const { person, suggestions } = await resolvePerson(raw);
  if (person) return person;
  if (suggestions.length) throw new HttpError(400, `"${raw}" is ambiguous — did you mean: ${suggestions.map((s) => `${s.name} (${s.login_id})`).join(", ")}?`);
  throw new HttpError(400, `No active person matches "${raw}". Use list_people to check the name or User ID.`);
}

/** Looks a task up by its task number (the human-facing #N shown everywhere in the app) and checks the caller may see it. */
async function taskByNo(taskNo: number, me: DbUser) {
  const [row] = await query<{ id: string }>("SELECT id FROM dbo.tasks WHERE task_no=@n", { n: taskNo });
  if (!row) throw new HttpError(404, `No task #${taskNo}`);
  return canSeeTask(row.id, me);
}

function buildServer(me: DbUser): McpServer {
  const server = new McpServer({ name: "to-do-desk", version: "1.0.0" });

  server.registerTool(
    "list_tasks",
    {
      title: "List tasks",
      description:
        "Lists tasks from To Do Desk. view=mine (default): tasks given to you. view=given: tasks you gave to others. " +
        "view=team: tasks for the people who report to you, directly or indirectly (empty if you don't manage anyone). " +
        "view=all: every task (admins only). Optionally filter by status or by one person (name or User ID, within team/all).",
      inputSchema: {
        view: z.enum(["mine", "given", "team", "all"]).default("mine").describe("Which tasks to list"),
        status: z.string().optional().describe('Only tasks with this status, e.g. "Open", "Stuck - Need Help", "Done"'),
        person: z.string().optional().describe("Within team/all, only this person's tasks (name or User ID)"),
        limit: z.number().int().min(1).max(200).default(50),
      },
    },
    safe(async ({ view, status, person, limit }) => {
      const isAdmin = me.role === "admin";
      const [{ n: teamSize }] = await query<{ n: number }>(`${TEAM_CTE} SELECT COUNT(*) AS n FROM team ${TEAM_OPT}`, { me: me.id });
      let where = "t.assigned_to=@me";
      const p: Record<string, unknown> = { me: me.id };

      if (view === "given") where = "t.assigned_by=@me";
      else if (view === "team") {
        if (!teamSize) return text("You don't have anyone reporting to you, so there's no team view.");
        where = "t.assigned_to IN (SELECT id FROM team)";
      } else if (view === "all") {
        if (!isAdmin) return errText("Only an admin can list every task — try view=mine, given or team.");
        where = "1=1";
      }
      if ((view === "team" || view === "all") && person) {
        const pr = await mustResolvePerson(person);
        where += " AND t.assigned_to=@person";
        p.person = pr.id;
      }
      if (status) {
        const statuses = await getMasterList("task_status");
        if (!statuses.includes(status)) return errText(`"${status}" isn't a status in use. Valid: ${statuses.join(", ")}`);
        where += " AND t.status=@status";
        p.status = status;
      }

      const rows = await query<any>(`${TEAM_CTE} ${TASK_SELECT} WHERE ${where} ORDER BY t.task_no DESC ${TEAM_OPT}`, p);
      if (!rows.length) return text("No tasks match.");
      const shown = rows.slice(0, limit);
      const more = rows.length - shown.length;
      return text(`${rows.length} task${rows.length === 1 ? "" : "s"}${more > 0 ? ` (showing ${shown.length})` : ""}:\n\n` + shown.map(fmtTask).join("\n\n") + (more > 0 ? `\n\n…and ${more} more. Narrow with status or person, or raise limit.` : ""));
    })
  );

  server.registerTool(
    "get_task",
    {
      title: "Get one task",
      description: "Full detail for one task, by its task number (the #N shown in the app), including its target-date history and recent events.",
      inputSchema: { task_no: z.number().int().positive() },
    },
    safe(async ({ task_no }) => {
      const { t } = await taskByNo(task_no, me);
      const [row] = await attachHistory([{ ...t, id: t.id }]);
      const [full] = await query<any>(`${TASK_SELECT} WHERE t.id=@id`, { id: t.id });
      const events = await query<any>(
        `SELECT e.kind, e.old_value, e.new_value, u.full_name AS actor_name, e.created_at
           FROM dbo.task_events e LEFT JOIN dbo.users u ON u.id = e.actor_id WHERE e.task_id=@id ORDER BY e.id DESC`,
        { id: t.id }
      );
      const hist = row.history.length ? `\nTarget-date history: ${row.history.map((h: any) => `${h.from ?? "none"} → ${h.to ?? "none"}`).join("; ")}` : "";
      const evLines = events.slice(0, 15).map((e: any) => `  - [${e.kind}] ${e.actor_name || "Someone"}: ${e.old_value ?? "—"} → ${e.new_value ?? "—"} (${e.created_at})`);
      return text(`${fmtTask(full)}${hist}\n\nRecent events:\n${evLines.join("\n") || "  (none)"}`);
    })
  );

  server.registerTool(
    "create_task",
    {
      title: "Create a task",
      description:
        "Gives a new task to one or more people — each gets their own independent copy with their own status, remark and target date. " +
        "People can be named by their full name or their User ID; use list_people first if unsure.",
      inputSchema: {
        task: z.string().min(3).max(1000).describe("What the task is"),
        assigned_to: z.array(z.string().min(1)).min(1).max(50).describe("Names or User IDs of who this is for"),
        target_on: z.string().regex(DATE_RE).optional().describe("Target date, YYYY-MM-DD"),
        source: z.string().optional().describe("Where this task came from, e.g. a meeting name — must be one of the configured sources"),
        department: z.string().optional().describe("Defaults to each person's own department if left out"),
      },
    },
    safe(async ({ task, assigned_to, target_on, source, department }) => {
      const toIds: string[] = [];
      for (const raw of assigned_to) {
        const p = await mustResolvePerson(raw);
        if (!toIds.includes(p.id)) toIds.push(p.id);
      }
      if (source) {
        const sources = await getMasterLists();
        if (!sources.task_source.includes(source)) return errText(`"${source}" isn't a configured source. Valid: ${sources.task_source.join(", ")}`);
      }
      if (department) {
        const lists = await getMasterLists();
        if (!lists.department.includes(department)) return errText(`"${department}" isn't a configured department. Valid: ${lists.department.join(", ")}`);
      }
      const ids = await createTasks(me, { task, toIds, source: source || null, department: department || "", target: target_on || null });
      for (const id of ids) notifyTaskAssignedInBackground(id, me.id);
      const nos = await query<{ task_no: number }>(`SELECT task_no FROM dbo.tasks WHERE id IN (${ids.map((_, i) => `@i${i}`).join(",")})`, Object.fromEntries(ids.map((id, i) => [`i${i}`, id])));
      return text(`Created task${ids.length > 1 ? "s" : ""} ${nos.map((n) => `#${n.task_no}`).join(", ")} for ${toIds.length} ${toIds.length === 1 ? "person" : "people"}.`);
    })
  );

  server.registerTool(
    "update_task",
    {
      title: "Update a task",
      description:
        "Changes a task's status, remark and/or target date — same rules as the app: only the person it's given to, the person who gave it, " +
        "their manager, or an admin can change these. Reassigning to someone else is admin-only. Leave a field out to leave it unchanged; " +
        'pass target_on: "" to clear the target date.',
      inputSchema: {
        task_no: z.number().int().positive(),
        status: z.string().optional(),
        remark: z.string().max(1000).optional(),
        target_on: z.string().optional().describe('YYYY-MM-DD, or "" to clear it'),
        reassign_to: z.string().optional().describe("Admin only: name or User ID of the new assignee"),
      },
    },
    safe(async ({ task_no, status, remark, target_on, reassign_to }) => {
      const { t } = await taskByNo(task_no, me);
      const patch: Record<string, unknown> = {};
      if (status !== undefined) patch.status = status;
      if (remark !== undefined) patch.remark = remark;
      if (target_on !== undefined) patch.target_on = target_on || null;
      if (reassign_to !== undefined) patch.assigned_to = (await mustResolvePerson(reassign_to)).id;
      if (!Object.keys(patch).length) return errText("Nothing to change — pass status, remark, target_on or reassign_to.");

      const { reassignedTo } = await applyTaskPatch(t.id, me, patch);
      if (reassignedTo) notifyTaskAssignedInBackground(t.id, me.id);
      return text(`Updated task #${task_no}.`);
    })
  );

  server.registerTool(
    "list_people",
    {
      title: "List people",
      description: "Active people in To Do Desk, for looking up a name or User ID before creating or reassigning a task.",
      inputSchema: { search: z.string().optional().describe("Filter by part of a name, User ID or department") },
    },
    safe(async ({ search }) => {
      const rows = await query<{ login_id: string; full_name: string | null; department: string | null }>(
        "SELECT login_id, full_name, department FROM dbo.users WHERE active=1 ORDER BY COALESCE(NULLIF(full_name,''), login_id)"
      );
      const k = (search || "").toLowerCase();
      const filtered = k ? rows.filter((r) => (r.full_name || "").toLowerCase().includes(k) || r.login_id.toLowerCase().includes(k) || (r.department || "").toLowerCase().includes(k)) : rows;
      if (!filtered.length) return text("No one matches.");
      return text(filtered.map((r) => `${r.full_name || r.login_id} (${r.login_id})${r.department ? ` — ${r.department}` : ""}`).join("\n"));
    })
  );

  server.registerTool(
    "list_updates",
    {
      title: "List recent updates",
      description: "Recent activity on tasks you gave or were given — new tasks, status/remark/target changes, reassignments — the same feed as the Overview page's Updates pad.",
      inputSchema: {
        unread_only: z.boolean().default(false),
        direction: z.enum(["for_me", "by_me", "both"]).default("both").describe("for_me: tasks given to you. by_me: tasks you gave."),
        limit: z.number().int().min(1).max(100).default(20),
      },
    },
    safe(async ({ unread_only, direction, limit }) => {
      const { items } = await getUpdateFeed(me);
      let filtered = direction === "both" ? items : items.filter((i) => i.direction === direction);
      if (unread_only) filtered = filtered.filter((i) => i.unread);
      if (!filtered.length) return text("Nothing to show.");
      const shown = filtered.slice(0, limit);
      const lines = shown.map((i) => {
        const who = i.direction === "for_me" ? `given by ${i.giver_name}` : `given to ${i.assignee_name}`;
        return `${i.unread ? "● NEW" : "  "} #${i.task_no} ${i.task} (${who}) — [${i.kind}] ${i.actor_name}: ${i.old_value ?? "—"} → ${i.new_value ?? "—"} (${i.created_at})`;
      });
      return text(lines.join("\n"));
    })
  );

  server.registerTool(
    "mark_updates_read",
    { title: "Mark updates as read", description: "Marks every current update as read — same as the \"Mark all as read\" button on the Overview page." },
    safe(async () => {
      await markUpdatesSeen(me.id);
      return text("Marked all updates as read.");
    })
  );

  server.registerTool(
    "overview",
    {
      title: "Task overview / KPIs",
      description: "Summary counts — open, overdue, due today, stuck, done — for your own tasks, tasks you've given, and (if you manage anyone) your team.",
    },
    safe(async () => {
      const o = await getOverview(me);
      const line = (label: string, c: any) => `${label}: open ${c.open_n}, overdue ${c.overdue}, due today ${c.due_today}, stuck ${c.stuck}, done ${c.done_n}`;
      const parts = [line("Mine", o.mine), line("Given by me", o.given)];
      if (o.team) {
        parts.push(line("My team (total)", o.team));
        parts.push(...o.members.map((m: any) => `  - ${line(m.name, m)}`));
      }
      return text(`As of ${istToday()} (India time):\n` + parts.join("\n"));
    })
  );

  return server;
}

const methodNotAllowed = () =>
  NextResponse.json({ jsonrpc: "2.0", error: { code: -32000, message: "Method not allowed." }, id: null }, { status: 405 });

export async function POST(req: NextRequest) {
  let me: DbUser;
  try {
    me = await requireMcpUser(req);
  } catch {
    const base = baseUrl(req);
    return NextResponse.json(
      { error: "unauthorized" },
      { status: 401, headers: { "WWW-Authenticate": `Bearer resource_metadata="${base}/.well-known/oauth-protected-resource"` } }
    );
  }

  const server = buildServer(me);
  const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  await server.connect(transport);
  return transport.handleRequest(req);
}

export async function GET() {
  return methodNotAllowed();
}

export async function DELETE() {
  return methodNotAllowed();
}
