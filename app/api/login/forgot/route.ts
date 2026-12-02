import type { NextRequest } from "next/server";
import { handle, HttpError } from "@/lib/http";
import { issuePasswordReset } from "@/lib/login";
import { clientKey } from "@/lib/ratelimit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * "Forgot password" step 1. The browser sends a User ID; if it belongs to a real, active, non-ERP account
 * with an email on file, a reset code is mailed to it. The response is the same either way, so this cannot
 * be used to check which User IDs exist.
 */
export async function POST(req: NextRequest) {
  return handle(async () => {
    const b = await req.json().catch(() => ({}));
    const r = await issuePasswordReset(String(b.loginId ?? ""), clientKey(req.headers));
    if (!r.ok) {
      if (r.reason === "limited") throw new HttpError(429, "Too many requests. Wait a while and try again.");
      throw new HttpError(400, "Enter your User ID.");
    }
    return { ok: true, message: "If that User ID exists and has an email on file, we've sent a reset code to it." };
  });
}
