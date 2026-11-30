import type { NextRequest } from "next/server";
import { query } from "@/lib/db";
import { emailConfigured } from "@/lib/email";
import { handle, HttpError } from "@/lib/http";
import { getTwoFaMode } from "@/lib/login";
import { requireAdmin } from "@/lib/server";
import { setSetting } from "@/lib/settings";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function state() {
  const [c] = await query<{ no_email: number; total: number }>(
    "SELECT SUM(CASE WHEN email IS NULL OR email='' THEN 1 ELSE 0 END) AS no_email, COUNT(*) AS total FROM dbo.users WHERE active=1"
  );
  return { mode: await getTwoFaMode(), mailReady: emailConfigured(), withoutEmail: c.no_email ?? 0, total: c.total, envOff: process.env.TWOFA_DISABLE === "1" };
}

/** Admin: the current two-step sign-in setting. */
export async function GET(req: NextRequest) {
  return handle(async () => {
    await requireAdmin(req);
    return await state();
  });
}

/** Admin: { mode: "off" | "admin" | "all" } or { action: "force_password_change" }. */
export async function PUT(req: NextRequest) {
  return handle(async () => {
    const me = await requireAdmin(req);
    const b = await req.json().catch(() => ({}));

    if (b.action === "force_password_change") {
      // everyone except you must choose a new password at their next sign-in
      await query("UPDATE dbo.users SET must_change_password=1 WHERE id<>@me", { me: me.id });
      return { ...(await state()), forced: true };
    }

    if (!["off", "admin", "all"].includes(b.mode)) throw new HttpError(400, "Choose off, admins only, or everyone");
    if (b.mode !== "off") {
      if (!emailConfigured()) throw new HttpError(400, "Email (Microsoft 365) is not set up on the server yet, so codes cannot be sent. Set the MS_* values first.");
      if (!me.email) throw new HttpError(400, "Add your own email address first (Users page), otherwise you would be locked out.");
    }
    await setSetting("twofa_mode", b.mode);
    return await state();
  });
}
