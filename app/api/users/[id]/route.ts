import type { NextRequest } from "next/server";
import { isGuid, query } from "@/lib/db";
import { esc, sendMail } from "@/lib/email";
import { handle, HttpError } from "@/lib/http";
import { getMasterLists } from "@/lib/masters";
import { hashPassword } from "@/lib/password";
import { generatePassword, LOGIN_ID_RE, passwordProblem } from "@/lib/policy";
import { requireAdmin } from "@/lib/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// The same starter password used for the initial rollout — intentionally a known, common value (it
// fails the normal password-strength check on purpose, which is why this path sets it directly rather
// than through the strength check), always paired with must_change_password so it only ever works once.
const WELCOME_PASSWORD = "Admin@123";

/** Admin only: set role (user / IT team / admin), phone number, or disable / enable an account. */
export async function PATCH(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    const params = await ctx.params;
    await requireAdmin(req);
    if (!isGuid(params.id)) throw new HttpError(404, "User not found");
    const body = await req.json().catch(() => ({}));

    const [u] = await query<{ role: string; active: boolean; phone: string | null; source: string; login_id: string | null; email: string | null; full_name: string | null }>(
      "SELECT role, active, phone, source, login_id, email, full_name FROM dbo.users WHERE id=@id",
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

    // Send (or resend) the welcome mail by hand: sets the password back to the standard starter one
    // and emails the sign-in details, same content as the original rollout mail. For someone who missed
    // it, joined later, or is locked out and just needs a fresh start.
    if (body.send_welcome) {
      if (u.source === "erp") throw new HttpError(400, "This account signs in with its ERP password — there is nothing to reset or send.");
      if (!u.active) throw new HttpError(400, "This account is disabled.");
      if (!u.email) throw new HttpError(400, "Add an email address for this person first.");

      await query(
        "UPDATE dbo.users SET password_hash=@h, must_change_password=1, failed_attempts=0, locked_until=NULL WHERE id=@id",
        { h: await hashPassword(WELCOME_PASSWORD), id: params.id }
      );

      const appUrl = (process.env.NEXTAUTH_URL || "http://192.168.1.5:3000").replace(/\/$/, "");
      const firstName = (u.full_name || u.login_id || "").split(" ")[0] || "there";
      try {
        await sendMail(
          u.email,
          "Your To Do Desk sign-in details",
          `<div style="font-family:'Segoe UI',Arial,sans-serif;color:#0f172a;max-width:560px;font-size:15px;line-height:1.55">
             <table style="width:100%;border-collapse:collapse;background:#243F8F;color:#fff;margin-bottom:20px"><tr><td style="padding:14px 20px;font-weight:700">TO DO DESK · JM ALUMINIUM</td></tr></table>
             <p>Hi ${esc(firstName)},</p>
             <p>Here are your sign-in details for To Do Desk, our internal tasks and support system.</p>
             <table style="border-collapse:collapse;margin:10px 0 18px">
               <tr><td style="padding:6px 16px 6px 0;color:#64748b">App</td><td style="padding:6px 0"><a href="${esc(appUrl)}" style="color:#243F8F;font-weight:600;text-decoration:none">${esc(appUrl)}</a></td></tr>
               <tr><td style="padding:6px 16px 6px 0;color:#64748b">User ID</td><td style="padding:6px 0;font-weight:700;color:#243F8F">${esc(u.login_id || "")}</td></tr>
               <tr><td style="padding:6px 16px 6px 0;color:#64748b">Starter password</td><td style="padding:6px 0;font-weight:600">${esc(WELCOME_PASSWORD)}</td></tr>
             </table>
             <p>You will be asked to pick your own password the first time you sign in — not <b>${esc(WELCOME_PASSWORD)}</b> and not something simple like your name or mobile number.</p>
             <p>If you can't sign in, reply to this mail and we'll help.</p>
           </div>`
        );
      } catch {
        throw new HttpError(502, "The password was reset, but the mail could not be sent. Check the mail settings and try again, or share the password directly.");
      }
      return { ok: true, password: WELCOME_PASSWORD };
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
