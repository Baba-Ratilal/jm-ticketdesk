import type { NextRequest } from "next/server";
import { handle, HttpError } from "@/lib/http";
import { registerPushToken } from "@/lib/push";
import { requireUser } from "@/lib/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** The Android app calls this right after sign-in (and whenever Firebase hands it a fresh token). */
export async function POST(req: NextRequest) {
  return handle(async () => {
    const me = await requireUser(req);
    const b = await req.json().catch(() => ({}));
    const token = String(b.token ?? "").trim();
    if (!token || token.length > 400) throw new HttpError(400, "Missing or invalid device token");
    await registerPushToken(me.id, token, String(b.platform ?? "android").slice(0, 20));
    return { ok: true };
  });
}
