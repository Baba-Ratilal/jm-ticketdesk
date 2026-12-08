import type { NextRequest } from "next/server";
import { query } from "@/lib/db";
import { handle } from "@/lib/http";
import { requireUser } from "@/lib/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** "Mark all as read" on the Updates pad — moves your last-seen mark to now. */
export async function POST(req: NextRequest) {
  return handle(async () => {
    const me = await requireUser(req);
    await query(
      `UPDATE dbo.update_reads SET last_seen_at = SYSUTCDATETIME() WHERE user_id=@me;
       IF @@ROWCOUNT = 0 INSERT INTO dbo.update_reads (user_id) VALUES (@me);`,
      { me: me.id }
    );
    return { ok: true };
  });
}
