import type { NextRequest } from "next/server";
import { isGuid, query } from "@/lib/db";
import { handle, HttpError } from "@/lib/http";
import { requireAdmin, requireUser } from "@/lib/server";
import { applyTaskPatch, canSeeTask } from "@/lib/tasks-server";
import { notifyTaskAssignedInBackground } from "@/lib/task-notify";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Dated history of target-date, status and remark changes. */
export async function GET(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    const { id } = await ctx.params;
    const me = await requireUser(req);
    await canSeeTask(id, me);
    const events = await query(
      `SELECT e.id, e.kind, e.old_value, e.new_value, u.full_name AS actor_name, e.created_at
         FROM dbo.task_events e LEFT JOIN dbo.users u ON u.id = e.actor_id WHERE e.task_id=@id ORDER BY e.id`, { id });
    return { events };
  });
}

/**
 * The task text, person and source are locked: only an admin can change them.
 * Status and remark can be set by the assignee, the person who gave the task, anyone
 * above the assignee in the reporting line (a manager, via isTeamLead), or an admin.
 * The assignee, the giver, a manager or an admin can move the target date (every change is kept).
 * The rules live in lib/tasks-server.ts's applyTaskPatch, shared with the MCP "update_task" tool.
 */
export async function PATCH(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    const { id } = await ctx.params;
    const me = await requireUser(req);
    const b = await req.json().catch(() => ({}));
    const { reassignedTo } = await applyTaskPatch(id, me, b);
    if (reassignedTo) notifyTaskAssignedInBackground(id, me.id);
    return { ok: true };
  });
}

export async function DELETE(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    const { id } = await ctx.params;
    await requireAdmin(req);
    if (!isGuid(id)) throw new HttpError(404, "Not found");
    await query("SET XACT_ABORT ON; BEGIN TRAN; DELETE FROM dbo.task_events WHERE task_id=@id; DELETE FROM dbo.tasks WHERE id=@id; COMMIT;", { id });
    return { ok: true };
  });
}
