import type { NextRequest } from "next/server";
import { handle, HttpError } from "@/lib/http";
import { clientKey } from "@/lib/ratelimit";
import { startSignup } from "@/lib/signup";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Sign-up step 1: validates the form and, if all is well, emails a 6-digit code to confirm the address. */
export async function POST(req: NextRequest) {
  return handle(async () => {
    const b = await req.json().catch(() => ({}));
    const r = await startSignup(
      {
        fullName: String(b.full_name ?? ""),
        email: String(b.email ?? ""),
        phone: String(b.phone ?? ""),
        unit: String(b.unit ?? ""),
        department: String(b.department ?? ""),
        designation: String(b.designation ?? ""),
        password: String(b.password ?? ""),
        managerIds: Array.isArray(b.manager_ids) ? b.manager_ids.map(String) : [],
      },
      clientKey(req.headers)
    );
    if (!r.ok) throw new HttpError(400, r.error);
    return { ok: true };
  });
}
