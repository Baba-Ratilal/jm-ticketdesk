// Self sign-up: a person enters their own name, work email, phone and department, confirms the email
// with a mailed code, and an account is created for them with an auto-generated User ID (initials + a
// number, e.g. "RM001" for Rushab Mutha). Mirrors the forgot-password OTP pattern in lib/login.ts.
import { createHmac, randomInt, timingSafeEqual } from "crypto";
import { emailConfigured, esc, sendMail } from "./email";
import { getMasterLists } from "./masters";
import { hashPassword } from "./password";
import { passwordProblem } from "./policy";
import { limited } from "./ratelimit";
import { isGuid, query } from "./db";

const CODE_MINUTES = 10;
const CODE_TRIES = 5;
const BAD_CODE = "That code is wrong or has expired.";

const hash = (email: string, code: string) => createHmac("sha256", process.env.NEXTAUTH_SECRET ?? "").update(`${email.toLowerCase()}:${code}`).digest("hex");

/** The work email domains sign-up is open to. Override with SIGNUP_EMAIL_DOMAINS="a.com,b.in" in .env.local without a redeploy. */
export function allowedSignupDomains(): string[] {
  return (process.env.SIGNUP_EMAIL_DOMAINS || "jmaluminium.com,jmaluminium.in").split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);
}

export function emailDomainOk(email: string): boolean {
  const at = email.lastIndexOf("@");
  if (at < 0) return false;
  return allowedSignupDomains().includes(email.slice(at + 1).toLowerCase());
}

/** "RM" for "Rushab Mutha" (first word + last word); a two-letter name for a single-word name; never empty. */
function initialsFor(fullName: string): string {
  const words = fullName.trim().split(/\s+/).filter(Boolean);
  const raw = words.length >= 2 ? words[0][0] + words[words.length - 1][0] : (words[0] || "us").slice(0, 2);
  const letters = raw.toLowerCase().replace(/[^a-z]/g, "");
  return (letters || "us").padEnd(2, "x").slice(0, 2);
}

/** Picks the next free "<initials><NNN>" User ID, widening to 4 digits in the unlikely case 999 is reached. */
async function nextLoginId(fullName: string): Promise<string> {
  const prefix = initialsFor(fullName);
  for (const width of [3, 4]) {
    const max = width === 3 ? 999 : 9999;
    for (let n = 1; n <= max; n++) {
      const candidate = `${prefix}${String(n).padStart(width, "0")}`;
      const [dup] = await query("SELECT id FROM dbo.users WHERE login_id=@l", { l: candidate });
      if (!dup) return candidate;
    }
  }
  // astronomically unlikely for a company this size, but never loop forever
  return `${prefix}${Date.now().toString(36)}`;
}

export type SignupInput = {
  fullName: string;
  email: string;
  phone: string;
  unit: string;
  department: string;
  designation: string;
  password: string;
  managerIds: string[];
};

export type SignupStart = { ok: true } | { ok: false; error: string };

/** Step 1: validates everything and, if all is well, mails a 6-digit code to confirm the email. */
export async function startSignup(input: SignupInput, ip: string): Promise<SignupStart> {
  const fullName = input.fullName.trim().slice(0, 200);
  const email = input.email.trim().toLowerCase();
  const phone = input.phone.trim();

  if (fullName.length < 2) return { ok: false, error: "Enter your name." };
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return { ok: false, error: "Enter a valid email address." };
  if (!emailDomainOk(email)) return { ok: false, error: `Use your work email (${allowedSignupDomains().join(" or ")}).` };
  if (phone && !/^[0-9+()\-\s]{6,20}$/.test(phone)) return { ok: false, error: "Enter a valid phone number." };
  const problem = passwordProblem(input.password);
  if (problem) return { ok: false, error: problem };
  if (!emailConfigured()) return { ok: false, error: "Sign-up needs email, which isn't set up on this server yet. Ask an admin to create your account." };

  const lists = await getMasterLists();
  const pick = (v: string, list: string[], what: string): string | { error: string } => {
    const s = v.trim();
    if (!s) return { error: `Choose your ${what}.` };
    if (!list.includes(s)) return { error: `Choose your ${what} from the list.` };
    return s;
  };
  const unit = pick(input.unit, lists.unit, "unit");
  if (typeof unit !== "string") return { ok: false, error: unit.error };
  const department = pick(input.department, lists.department, "department");
  if (typeof department !== "string") return { ok: false, error: department.error };
  const designation = pick(input.designation, lists.designation, "designation");
  if (typeof designation !== "string") return { ok: false, error: designation.error };

  const managerIds = [...new Set(input.managerIds.filter(isGuid))];
  if (!managerIds.length) return { ok: false, error: "Choose at least one manager — who do you report to?" };
  if (managerIds.length > 10) return { ok: false, error: "Choose at most 10 managers." };
  for (const m of managerIds) {
    const [u] = await query("SELECT id FROM dbo.users WHERE id=@id AND active=1", { id: m });
    if (!u) return { ok: false, error: "Choose an active person as manager." };
  }

  const perIp = ip === "direct" ? 300 : 20;
  const W = 15 * 60_000;
  if (limited(`signup-ip:${ip}`, perIp, W) || limited(`signup-email:${email}`, 5, W)) return { ok: false, error: "Too many attempts. Wait a while and try again." };

  const [recent] = await query<{ last_s: number | null }>(
    "SELECT DATEDIFF(second, MAX(created_at), SYSUTCDATETIME()) AS last_s FROM dbo.signups WHERE email=@e",
    { e: email }
  );
  if (recent.last_s !== null && recent.last_s < 30) return { ok: false, error: "A code was just sent — wait a bit before asking for another." };

  const code = String(randomInt(100000, 1000000));
  await query(
    `DELETE FROM dbo.signups WHERE email=@e;
     INSERT INTO dbo.signups (email, full_name, phone, unit, department, designation, manager_ids, password_hash, code_hash, expires_at)
     VALUES (@e, @n, @p, @u, @d, @g, @mgr, @ph, @h, DATEADD(minute, @m, SYSUTCDATETIME()))`,
    { e: email, n: fullName, p: phone || null, u: unit, d: department, g: designation, mgr: JSON.stringify(managerIds), ph: await hashPassword(input.password), h: hash(email, code), m: CODE_MINUTES }
  );

  try {
    await sendMail(
      email,
      "Confirm your email for To Do Desk",
      `<div style="font-family:Segoe UI,Arial,sans-serif;max-width:480px;color:#0f172a">
         <h2 style="margin:0 0 8px">Confirm your email</h2>
         <p style="margin:0 0 14px;color:#475569">Hello ${esc(fullName)}, use this code to finish creating your To Do Desk account. It works once and expires in ${CODE_MINUTES} minutes.</p>
         <p style="font-size:32px;letter-spacing:8px;font-weight:700;margin:0 0 14px">${code}</p>
         <p style="color:#64748b;font-size:13px">If you did not try to sign up, ignore this email — no account has been created.</p>
       </div>`
    );
  } catch (e) {
    console.error("Sign-up code mail failed:", e);
    return { ok: false, error: "Could not send the confirmation email. Try again shortly." };
  }
  return { ok: true };
}

export type SignupFinish = { ok: true; login_id: string } | { ok: false; error: string };

/** Step 2: checks the emailed code (single use, 10 minutes, 5 tries) and creates the account. */
export async function finishSignup(emailRaw: string, codeRaw: string): Promise<SignupFinish> {
  const email = emailRaw.trim().toLowerCase();
  const code = String(codeRaw ?? "").trim();
  if (!email || !code) return { ok: false, error: BAD_CODE };

  const [r] = await query<any>(
    `SELECT TOP 1 id, full_name, phone, unit, department, designation, manager_ids, password_hash, code_hash, attempts, expires_at
       FROM dbo.signups WHERE email=@e ORDER BY created_at DESC`,
    { e: email }
  );
  if (!r || r.attempts >= CODE_TRIES || new Date(r.expires_at) < new Date()) return { ok: false, error: BAD_CODE };

  await query("UPDATE dbo.signups SET attempts = attempts + 1 WHERE id=@id", { id: r.id });
  const a = Buffer.from(r.code_hash, "hex"), b = Buffer.from(hash(email, code), "hex");
  if (!(a.length === b.length && timingSafeEqual(a, b))) return { ok: false, error: BAD_CODE };

  // re-check: a chosen manager might have been deactivated while the email code was pending
  let managerIds: string[] = [];
  try {
    managerIds = JSON.parse(r.manager_ids || "[]");
  } catch {}
  const liveManagers: string[] = [];
  for (const m of managerIds) {
    const [u] = await query("SELECT id FROM dbo.users WHERE id=@id AND active=1", { id: m });
    if (u) liveManagers.push(m);
  }

  const loginId = await nextLoginId(r.full_name);
  const [row] = await query<{ id: string }>(
    `INSERT INTO dbo.users (login_id, full_name, email, role, phone, unit, department, designation, source, password_hash, must_change_password, active)
     OUTPUT INSERTED.id
     VALUES (@l, @n, @e, 'user', @p, @u, @d, @g, 'local', @h, 0, 1)`,
    { l: loginId, n: r.full_name, e: email, p: r.phone, u: r.unit, d: r.department, g: r.designation, h: r.password_hash }
  );
  for (const m of liveManagers) await query("INSERT INTO dbo.user_managers (user_id, manager_id) VALUES (@u, @m)", { u: row.id, m });
  await query("DELETE FROM dbo.signups WHERE email=@e", { e: email });
  return { ok: true, login_id: loginId };
}
