import type { NextRequest } from "next/server";
import { handle } from "@/lib/http";
import { requireUser } from "@/lib/server";
import { markUpdatesSeen } from "@/lib/tasks-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** "Mark all as read" on the Updates pad — moves your last-seen mark to now. */
export async function POST(req: NextRequest) {
  return handle(async () => {
    const me = await requireUser(req);
    await markUpdatesSeen(me.id);
    return { ok: true };
  });
}
