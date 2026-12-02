import type { NextRequest } from "next/server";
import { handle, HttpError } from "@/lib/http";
import { resetPassword } from "@/lib/login";
import { clientKey, limited } from "@/lib/ratelimit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** "Forgot password" step 2: check the emailed code and set the new password. */
export async function POST(req: NextRequest) {
  return handle(async () => {
    const ip = clientKey(req.headers);
    if (limited(`reset-verify:${ip}`, 30, 15 * 60_000)) throw new HttpError(429, "Too many attempts. Wait a while and try again.");
    const b = await req.json().catch(() => ({}));
    const r = await resetPassword(String(b.loginId ?? ""), String(b.code ?? ""), String(b.next ?? ""));
    if (!r.ok) throw new HttpError(400, r.error);
    return { ok: true };
  });
}
