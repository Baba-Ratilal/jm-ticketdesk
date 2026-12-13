import type { NextRequest } from "next/server";
import { handle } from "@/lib/http";
import { requireUser } from "@/lib/server";
import { getOverview } from "@/lib/tasks-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Counts for the Overview: my tasks, tasks I gave, and (for managers) the team. Shared with the MCP "overview" tool. */
export async function GET(req: NextRequest) {
  return handle(async () => {
    const me = await requireUser(req);
    return getOverview(me);
  });
}
