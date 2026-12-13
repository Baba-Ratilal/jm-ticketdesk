import type { NextRequest } from "next/server";
import { handle } from "@/lib/http";
import { requireUser } from "@/lib/server";
import { getUpdateFeed } from "@/lib/tasks-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Recent activity on tasks you gave or were given — a status, remark or target-date change, a
 * reassignment, or a brand-new task — made by someone other than you. Each item is flagged "unread"
 * if it happened after you last opened this (see POST /api/updates/seen, which marks everything read).
 * The query lives in lib/tasks-server.ts's getUpdateFeed, shared with the MCP "list_updates" tool.
 */
export async function GET(req: NextRequest) {
  return handle(async () => {
    const me = await requireUser(req);
    return getUpdateFeed(me);
  });
}
