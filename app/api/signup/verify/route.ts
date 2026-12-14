import type { NextRequest } from "next/server";
import { handle, HttpError } from "@/lib/http";
import { clientKey, limited } from "@/lib/ratelimit";
import { finishSignup } from "@/lib/signup";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Sign-up step 2: checks the emailed code and creates the account, returning its new User ID. */
export async function POST(req: NextRequest) {
  return handle(async () => {
    const ip = clientKey(req.headers);
    if (limited(`signup-verify:${ip}`, 30, 15 * 60_000)) throw new HttpError(429, "Too many attempts. Wait a while and try again.");
    const b = await req.json().catch(() => ({}));
    const r = await finishSignup(String(b.email ?? ""), String(b.code ?? ""));
    if (!r.ok) throw new HttpError(400, r.error);
    return { ok: true, login_id: r.login_id };
  });
}
