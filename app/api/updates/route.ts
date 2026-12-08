import type { NextRequest } from "next/server";
import { query } from "@/lib/db";
import { handle } from "@/lib/http";
import { requireUser } from "@/lib/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Recent activity on tasks you gave or were given — a status, remark or target-date change, a
 * reassignment, or a brand-new task — made by someone other than you. Each item is flagged "unread"
 * if it happened after you last opened this (see POST /api/updates/seen, which marks everything read).
 */
export async function GET(req: NextRequest) {
  return handle(async () => {
    const me = await requireUser(req);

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
        direction: r.assigned_to === me.id ? "for_me" : "by_me",
        assignee_name: r.assignee_name || r.assignee_login,
        giver_name: r.giver_name || r.giver_login,
        actor_name: r.actor_name || r.actor_login || "Someone",
        unread: new Date(r.created_at) > new Date(lastSeenAt),
      })),
    };
  });
}
