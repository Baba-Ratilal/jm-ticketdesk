import type { NextRequest } from "next/server";
import { isGuid, query } from "@/lib/db";
import { handle, HttpError } from "@/lib/http";
import { getMasterLists } from "@/lib/masters";
import { hashPassword } from "@/lib/password";
import { generatePassword, LOGIN_ID_RE, passwordProblem } from "@/lib/policy";
import { requireAdmin } from "@/lib/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Admin only: set role (user / IT team / admin), phone number, or disable / enable an account. */
export async function PATCH(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    const params = await ctx.params;
    await requireAdmin(req);
    if (!isGuid(params.id)) throw new HttpError(404, "User not found");
    const body = await req.json().catch(() => ({}));

    const [u] = await query<{ role: string; active: boolean; phone: string | null; source: string; login_id: string | null; email: string | null }>(
      "SELECT role, active, phone, source, login_id, email FROM dbo.users WHERE id=@id",
      { id: params.id }
    );
    if (!u) throw new HttpError(404, "User not found");

    // reset the password: a temporary one that must be changed at the next sign-in (shown once)
    if (body.reset_password) {
      if (u.source === "erp") throw new HttpError(400, "This account uses its ERP password. Reset it in the ERP.");
      const given = String(body.password ?? "");
      const password = given || generatePassword();
      if (given) {
        const problem = passwordProblem(given, u.login_id);
        if (problem) throw new HttpError(400, problem);
      }
      await query(
        "UPDATE dbo.users SET password_hash=@h, must_change_password=1, failed_attempts=0, locked_until=NULL WHERE id=@id",
        { h: await hashPassword(password), id: params.id }
      );
      return { ok: true, password };
    }

    const newRole = body.role ?? u.role;
    const newActive = body.active ?? u.active;
    if (!["user", "agent", "admin"].includes(newRole)) throw new HttpError(400, "Invalid role");
    if (typeof newActive !== "boolean") throw new HttpError(400, "Invalid value");
    let newPhone: string | null = u.phone;
    if (body.phone !== undefined) {
      const p = String(body.phone ?? "").trim();
      if (p && !/^[0-9+()\-\s]{6,20}$/.test(p)) throw new HttpError(400, "Enter a valid phone number");
      newPhone = p || null;
    }

    let newEmail: string | null = u.email;
    if (body.email !== undefined) {
      const e = String(body.email ?? "").trim().toLowerCase();
      if (e && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)) throw new HttpError(400, "Enter a valid email address");
      // the same email may be used by two or three people (shared mailbox): sign-in is by user ID, and each code names its user ID
      newEmail = e || null;
    }

    // master details: name, unit, department, designation (values come from the Masters lists)
    const extra: string[] = [];
    const ep: Record<string, unknown> = {};
    if (body.full_name !== undefined) {
      const n = String(body.full_name).trim().replace(/\s+/g, " ").slice(0, 200);
      if (n.length < 2) throw new HttpError(400, "Enter the person's name");
      extra.push("full_name=@fn"); ep.fn = n;
    }
    if (body.login_id !== undefined) {
      const l = String(body.login_id).trim().toLowerCase();
      if (!LOGIN_ID_RE.test(l) || l.includes("--")) throw new HttpError(400, "A user ID can use letters, numbers and . _ @ - only");
      if (l !== (u.login_id ?? "")) {
        if (u.source === "erp") throw new HttpError(400, "This user ID comes from the ERP and is matched by it. Change it in the ERP, not here.");
        const [dup] = await query("SELECT id FROM dbo.users WHERE login_id=@l AND id<>@id", { l, id: params.id });
        if (dup) throw new HttpError(409, "Another person already has that user ID");
        extra.push("login_id=@lid", "failed_attempts=0", "locked_until=NULL"); ep.lid = l;
      }
    }
    if (body.unit !== undefined || body.department !== undefined || body.designation !== undefined) {
      const lists = await getMasterLists();
      for (const [field, list, what] of [["unit", lists.unit, "unit"], ["department", lists.department, "department"], ["designation", lists.designation, "designation"]] as const) {
        if (body[field] === undefined) continue;
        const v = String(body[field] ?? "").trim();
        if (v && !list.includes(v)) throw new HttpError(400, `Choose the ${what} from the list`);
        extra.push(`${field}=@${field}`); ep[field] = v || null;
      }
    }

    // who this person reports to: one or more managers (a manager sees everything below them)
    let newManagers: string[] | null = null;
    if (body.manager_ids !== undefined) {
      if (!Array.isArray(body.manager_ids)) throw new HttpError(400, "Choose the managers");
      const ids = [...new Set(body.manager_ids.map((x: unknown) => String(x)))] as string[];
      if (ids.length > 10) throw new HttpError(400, "At most 10 managers");
      for (const m of ids) {
        if (!isGuid(m)) throw new HttpError(400, "Choose a manager");
        if (m === params.id) throw new HttpError(400, "A person cannot be their own manager");
        const [mu] = await query("SELECT id FROM dbo.users WHERE id=@id AND active=1", { id: m });
        if (!mu) throw new HttpError(400, "Choose an active manager");
        // refuse a loop: the new manager must not already report (directly or not) to this person
        const [loop] = await query<{ n: number }>(
          `;WITH up AS (SELECT manager_id AS id FROM dbo.user_managers WHERE user_id=@m UNION ALL SELECT um.manager_id FROM dbo.user_managers um JOIN up ON um.user_id = up.id)
           SELECT COUNT(*) AS n FROM up WHERE id=@me OPTION (MAXRECURSION 100)`, { m, me: params.id });
        if ((loop?.n ?? 0) > 0) throw new HttpError(400, "That would make a loop — that person already reports to this one");
      }
      newManagers = ids;
    }

    // never leave the system without an active admin
    const losesAdmin = u.role === "admin" && u.active && (newRole !== "admin" || !newActive);
    if (losesAdmin) {
      const [{ n }] = await query<{ n: number }>(
        "SELECT COUNT(*) AS n FROM dbo.users WHERE role='admin' AND active=1 AND id<>@id",
        { id: params.id }
      );
      if (n < 1) throw new HttpError(400, "There must be at least one active admin");
    }

    await query(`UPDATE dbo.users SET role=@role, active=@active, phone=@phone, email=@email${extra.map((e) => ", " + e).join("")} WHERE id=@id`, {
      ...ep,
      phone: newPhone,
      email: newEmail,
      role: newRole,
      active: newActive ? 1 : 0,
      id: params.id,
    });
    if (newManagers) {
      await query(
        `SET XACT_ABORT ON; BEGIN TRAN;
         DELETE FROM dbo.user_managers WHERE user_id=@id;
         INSERT INTO dbo.user_managers (user_id, manager_id) SELECT @id, CAST(j.value AS uniqueidentifier) FROM OPENJSON(@ids) j;
         COMMIT;`,
        { id: params.id, ids: JSON.stringify(newManagers) }
      );
    }
    return { ok: true };
  });
}
