import { handle } from "@/lib/http";
import { query } from "@/lib/db";
import { getMasterLists } from "@/lib/masters";
import { allowedSignupDomains } from "@/lib/signup";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Public (no sign-in needed yet): the dropdown values, the manager list, and the allowed email domains for the sign-up form. */
export async function GET() {
  return handle(async () => {
    const lists = await getMasterLists();
    const people = await query<{ id: string; full_name: string | null; login_id: string }>(
      "SELECT id, full_name, login_id FROM dbo.users WHERE active=1 ORDER BY COALESCE(NULLIF(full_name,''), login_id)"
    );
    return {
      unit: lists.unit,
      department: lists.department,
      designation: lists.designation,
      domains: allowedSignupDomains(),
      people: people.map((p) => ({ id: p.id, name: p.full_name || p.login_id })),
    };
  });
}
