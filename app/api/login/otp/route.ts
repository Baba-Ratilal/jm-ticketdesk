import type { NextRequest } from "next/server";
import { handle, HttpError } from "@/lib/http";
import { checkCredentials, getTwoFaMode, issueOtp, needsOtp } from "@/lib/login";
import { clientKey } from "@/lib/ratelimit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Sign-in step 1. The browser sends the user ID and password; if this person needs a code, it is emailed
 * and { otp: true } comes back. The real check still happens at sign-in, so skipping this step gains nothing.
 */
export async function POST(req: NextRequest) {
  return handle(async () => {
    const b = await req.json().catch(() => ({}));
    const r = await checkCredentials(String(b.loginId ?? ""), String(b.password ?? ""), clientKey(req.headers));
    if (!r.ok) {
      if (r.reason === "locked") throw new HttpError(423, "Too many wrong attempts. This account is locked for 15 minutes — try again later or ask IT.");
      if (r.reason === "limited") throw new HttpError(429, "Too many attempts. Wait a few minutes and try again.");
      throw new HttpError(401, "Wrong user ID or password, or the account is disabled.");
    }
    if (!needsOtp(await getTwoFaMode(), r.u)) return { otp: false };
    const sent = await issueOtp(r.u);
    if (!sent.ok) throw new HttpError(400, sent.error);
    return { otp: true, email: sent.email };
  });
}
