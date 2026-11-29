import type { NextRequest } from "next/server";
import { handle, HttpError } from "@/lib/http";
import { ROLE_KEYS } from "@/lib/master-kinds";
import { getRoleLabels } from "@/lib/roles";
import { requireAdmin, requireUser } from "@/lib/server";
import { setSetting } from "@/lib/settings";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Everyone signed in: the names shown for the three roles. */
export async function GET(req: NextRequest) {
  return handle(async () => {
    await requireUser(req);
    return { labels: await getRoleLabels() };
  });
}

/** Admin: rename the roles on screen. An empty value goes back to the built-in name. */
export async function PUT(req: NextRequest) {
  return handle(async () => {
    await requireAdmin(req);
    const b = await req.json().catch(() => ({}));
    const labels: Record<string, unknown> = b.labels ?? {};
    const clean = ROLE_KEYS.map((k) => [k, String(labels[k] ?? "").trim().replace(/\s+/g, " ").slice(0, 40)] as const);
    const names = clean.map(([, v]) => v.toLowerCase()).filter(Boolean);
    if (new Set(names).size !== names.length) throw new HttpError(400, "Each role needs a different name");
    for (const [k, v] of clean) await setSetting(`role_label_${k}`, v || null);
    return { labels: await getRoleLabels() };
  });
}
