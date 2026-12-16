import type { NextRequest } from "next/server";
import { handle, HttpError } from "@/lib/http";
import { unregisterPushToken } from "@/lib/push";
import { requireUser } from "@/lib/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** The Android app calls this right before signing out, so a signed-out device stops receiving pushes for that account. */
export async function POST(req: NextRequest) {
  return handle(async () => {
    await requireUser(req); // must still be signed in to call this — just confirms the request is genuine
    const b = await req.json().catch(() => ({}));
    const token = String(b.token ?? "").trim();
    if (!token) throw new HttpError(400, "Missing device token");
    await unregisterPushToken(token);
    return { ok: true };
  });
}
