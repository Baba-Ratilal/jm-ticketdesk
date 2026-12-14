import { handle } from "@/lib/http";
import { getMasterLists } from "@/lib/masters";
import { allowedSignupDomains } from "@/lib/signup";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Public (no sign-in needed yet): the dropdown values and the allowed email domains for the sign-up form. */
export async function GET() {
  return handle(async () => {
    const lists = await getMasterLists();
    return { unit: lists.unit, department: lists.department, designation: lists.designation, domains: allowedSignupDomains() };
  });
}
