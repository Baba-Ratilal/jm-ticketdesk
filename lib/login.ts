import { createHmac, randomInt, timingSafeEqual } from "crypto";
import { query } from "./db";
import { emailConfigured, esc, sendMail } from "./email";
import { limited } from "./ratelimit";
import { burnTime, hashPassword, verifyErpSecret, verifyPassword } from "./password";
import { passwordProblem } from "./policy";
import { getSetting } from "./settings";

export type TwoFaMode = "off" | "admin" | "all";
export type LoginUser = { id: string; login_id: string; full_name: string | null; role: string; email: string | null };

const MAX_FAILS = 5;
const LOCK_MINUTES = 15;
const OTP_MINUTES = 10;
const OTP_TRIES = 5;

/** off / admin (admins only) / all. TWOFA_DISABLE=1 in .env.local switches it off if mail ever breaks. */
export async function getTwoFaMode(): Promise<TwoFaMode> {
  if (process.env.TWOFA_DISABLE === "1") return "off";
  const v = await getSetting("twofa_mode");
  return v === "all" || v === "admin" ? v : "off";
}

const bypass = () => (process.env.TWOFA_BYPASS_IDS ?? "").split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);

export function needsOtp(mode: TwoFaMode, u: { role: string; login_id: string }): boolean {
  if (mode === "off" || bypass().includes(u.login_id.toLowerCase())) return false;
  return mode === "all" || u.role === "admin";
}

export type Check = { ok: true; u: LoginUser } | { ok: false; reason: "bad" | "locked" | "limited" };

/** Checks the user ID and password (and counts failures / locks the account). Used by the OTP step and by sign-in. */
export async function checkCredentials(loginIdRaw: string, password: string, ip: string): Promise<Check> {
  const loginId = loginIdRaw.trim().toLowerCase();
  if (!loginId || !password || loginId.length > 100 || password.length > 200) return { ok: false, reason: "bad" };

  // Slow down guessing. Only FAILED attempts count, so a rush of people signing in correctly (say 1000 at 9 am) never hits a limit.
  const perIp = ip === "direct" ? 1000 : 150; // many colleagues can share one office address, so this is generous
  const W = 10 * 60_000;
  if (limited(`ip:${ip}`, perIp, W, false) || limited(`id:${loginId}`, 10, W, false)) return { ok: false, reason: "limited" };

  const [u] = await query<any>(
    `SELECT id, login_id, full_name, role, email, active, password_hash, erp_secret,
            CASE WHEN locked_until IS NOT NULL AND locked_until > SYSUTCDATETIME() THEN 1 ELSE 0 END AS locked
       FROM dbo.users WHERE login_id = @login`,
    { login: loginId }
  );
  if (!u) {
    await burnTime(password); // same delay as a real check
    limited(`ip:${ip}`, perIp, W);
    limited(`id:${loginId}`, 10, W);
    return { ok: false, reason: "bad" };
  }
  if (u.locked) return { ok: false, reason: "locked" };

  let ok = false;
  if (u.active) {
    if (u.password_hash) ok = await verifyPassword(password, u.password_hash);
    else if (u.erp_secret) ok = verifyErpSecret(password, process.env.ERP_PW_SCHEME, u.erp_secret);
    else await burnTime(password);
  } else {
    await burnTime(password);
  }
  if (!ok) {
    await query(
      `UPDATE dbo.users
          SET failed_attempts = CASE WHEN failed_attempts + 1 >= @max THEN 0 ELSE failed_attempts + 1 END,
              locked_until    = CASE WHEN failed_attempts + 1 >= @max THEN DATEADD(minute, @mins, SYSUTCDATETIME()) ELSE locked_until END
        WHERE id = @id`,
      { id: u.id, max: MAX_FAILS, mins: LOCK_MINUTES }
    );
    limited(`ip:${ip}`, perIp, W);
    limited(`id:${loginId}`, 10, W);
    return { ok: false, reason: "bad" };
  }
  return { ok: true, u: { id: u.id, login_id: u.login_id, full_name: u.full_name, role: u.role, email: u.email } };
}

const hash = (userId: string, code: string) => createHmac("sha256", process.env.NEXTAUTH_SECRET ?? "").update(`${userId}:${code}`).digest("hex");

export const maskEmail = (e: string) => e.replace(/^(.).*(@.*)$/, (_m, a, b) => `${a}•••${b}`);

export type Issued = { ok: true; email: string } | { ok: false; error: string };

/** Make a 6-digit code, store only its hash, and mail it. At most 1 per 30 seconds and 5 per 15 minutes. */
export async function issueOtp(u: LoginUser): Promise<Issued> {
  if (!u.email) return { ok: false, error: "Your account has no email address. Ask IT to add it." };
  if (!emailConfigured()) return { ok: false, error: "Email is not set up on the server, so the code cannot be sent. Ask IT." };

  const [r] = await query<{ recent: number; last_s: number | null }>(
    `SELECT COUNT(*) AS recent, DATEDIFF(second, MAX(created_at), SYSUTCDATETIME()) AS last_s
       FROM dbo.login_otps WHERE user_id=@id AND created_at > DATEADD(minute, -15, SYSUTCDATETIME())`,
    { id: u.id }
  );
  if (r.last_s !== null && r.last_s < 30) return { ok: false, error: "A code was just sent. Wait 30 seconds before asking for another." };
  if (r.recent >= 5) return { ok: false, error: "Too many codes requested. Try again in 15 minutes." };

  const code = String(randomInt(100000, 1000000));
  const [row] = await query<{ id: string }>(
    `UPDATE dbo.login_otps SET used=1 WHERE user_id=@id AND used=0;
     INSERT INTO dbo.login_otps (user_id, code_hash, expires_at) OUTPUT INSERTED.id
     VALUES (@id, @h, DATEADD(minute, @m, SYSUTCDATETIME()));`,
    { id: u.id, h: hash(u.id, code), m: OTP_MINUTES }
  );
  try {
    await sendMail(
      u.email,
      `To Do Desk sign-in code for ${u.login_id}: ${code}`,
      `<div style="font-family:Segoe UI,Arial,sans-serif;max-width:480px;color:#0f172a">
         <h2 style="margin:0 0 8px">Your sign-in code</h2>
         <p style="margin:0 0 14px;color:#475569">Hello ${esc(u.full_name || u.login_id)} (user ID <b>${esc(u.login_id)}</b>), enter this code to finish signing in. It works once and expires in ${OTP_MINUTES} minutes.</p>
         <p style="font-size:32px;letter-spacing:8px;font-weight:700;margin:0 0 14px">${code}</p>
         <p style="color:#64748b;font-size:13px">If you did not try to sign in, ignore this email and tell IT — someone may know your password.</p>
       </div>`
    );
  } catch (e) {
    console.error("OTP mail failed:", e);
    await query("DELETE FROM dbo.login_otps WHERE id=@id", { id: row.id });
    return { ok: false, error: "The code could not be emailed. Try again, or ask IT." };
  }
  return { ok: true, email: maskEmail(u.email) };
}

/** Checks the code (single use, 10 minutes, 5 tries). */
export async function verifyOtp(userId: string, code: string): Promise<boolean> {
  const [o] = await query<{ id: string; code_hash: string; attempts: number }>(
    `SELECT TOP 1 id, code_hash, attempts FROM dbo.login_otps
      WHERE user_id=@id AND used=0 AND expires_at > SYSUTCDATETIME() ORDER BY created_at DESC`,
    { id: userId }
  );
  if (!o) return false;
  if (o.attempts >= OTP_TRIES) {
    await query("UPDATE dbo.login_otps SET used=1 WHERE id=@id", { id: o.id });
    return false;
  }
  await query("UPDATE dbo.login_otps SET attempts = attempts + 1 WHERE id=@id", { id: o.id });
  const a = Buffer.from(o.code_hash, "hex"), b = Buffer.from(hash(userId, code), "hex");
  const ok = a.length === b.length && timingSafeEqual(a, b);
  if (ok) await query("UPDATE dbo.login_otps SET used=1 WHERE id=@id", { id: o.id });
  return ok;
}

const RESET_MINUTES = 15;
const RESET_TRIES = 5;

export type ResetIssue = { ok: true } | { ok: false; reason: "bad" | "limited" };

/**
 * "Forgot password" step 1. Always looks the same to the caller whether or not the User ID exists, is
 * ERP-managed (those sign in with an ERP password, not one of ours, so there's nothing here to reset),
 * or has no email on file — so this cannot be used to find out which User IDs are real. If the account is
 * real, active, has its own password and an email, a reset code is mailed to it (capped like the sign-in
 * code: 1 per 30 seconds, 5 per 15 minutes).
 */
export async function issuePasswordReset(loginIdRaw: string, ip: string): Promise<ResetIssue> {
  const loginId = loginIdRaw.trim().toLowerCase();
  if (!loginId || loginId.length > 100) return { ok: false, reason: "bad" };

  const perIp = ip === "direct" ? 300 : 20;
  const W = 15 * 60_000;
  if (limited(`reset-ip:${ip}`, perIp, W) || limited(`reset-id:${loginId}`, 3, W)) return { ok: false, reason: "limited" };

  const [u] = await query<any>(
    "SELECT id, login_id, full_name, email, active, source FROM dbo.users WHERE login_id=@login",
    { login: loginId }
  );

  if (u && u.active && u.source !== "erp" && u.email && emailConfigured()) {
    const [r] = await query<{ recent: number; last_s: number | null }>(
      `SELECT COUNT(*) AS recent, DATEDIFF(second, MAX(created_at), SYSUTCDATETIME()) AS last_s
         FROM dbo.password_resets WHERE user_id=@id AND created_at > DATEADD(minute, -15, SYSUTCDATETIME())`,
      { id: u.id }
    );
    if ((r.last_s === null || r.last_s >= 30) && r.recent < 5) {
      const code = String(randomInt(100000, 1000000));
      await query(
        `UPDATE dbo.password_resets SET used=1 WHERE user_id=@id AND used=0;
         INSERT INTO dbo.password_resets (user_id, code_hash, expires_at)
         VALUES (@id, @h, DATEADD(minute, @m, SYSUTCDATETIME()));`,
        { id: u.id, h: hash(u.id, code), m: RESET_MINUTES }
      );
      try {
        await sendMail(
          u.email,
          `To Do Desk password reset code for ${u.login_id}`,
          `<div style="font-family:Segoe UI,Arial,sans-serif;max-width:480px;color:#0f172a">
             <h2 style="margin:0 0 8px">Reset your password</h2>
             <p style="margin:0 0 14px;color:#475569">Hello ${esc(u.full_name || u.login_id)}, use this code to set a new password for user ID <b>${esc(u.login_id)}</b>. It works once and expires in ${RESET_MINUTES} minutes.</p>
             <p style="font-size:32px;letter-spacing:8px;font-weight:700;margin:0 0 14px">${code}</p>
             <p style="color:#64748b;font-size:13px">If you did not ask to reset your password, ignore this email — your password is unchanged.</p>
           </div>`
        );
      } catch (e) {
        console.error("Password reset mail failed:", e);
      }
    }
  }
  // Same response whether or not an account was actually found/mailed — that's the point.
  return { ok: true };
}

export type ResetResult = { ok: true } | { ok: false; error: string };
const BAD_CODE = "That code is wrong or has expired.";

/** "Forgot password" step 2: check the emailed code (single use, 15 minutes, 5 tries) and set the new password. */
export async function resetPassword(loginIdRaw: string, code: string, next: string): Promise<ResetResult> {
  const loginId = loginIdRaw.trim().toLowerCase();
  const c = String(code ?? "").trim();
  if (!loginId || !c) return { ok: false, error: BAD_CODE };

  const [u] = await query<{ id: string; login_id: string }>(
    "SELECT id, login_id FROM dbo.users WHERE login_id=@login AND active=1 AND source != 'erp'",
    { login: loginId }
  );
  if (!u) return { ok: false, error: BAD_CODE };

  const [r] = await query<{ id: string; code_hash: string; attempts: number }>(
    `SELECT TOP 1 id, code_hash, attempts FROM dbo.password_resets
      WHERE user_id=@id AND used=0 AND expires_at > SYSUTCDATETIME() ORDER BY created_at DESC`,
    { id: u.id }
  );
  if (!r || r.attempts >= RESET_TRIES) return { ok: false, error: BAD_CODE };

  await query("UPDATE dbo.password_resets SET attempts = attempts + 1 WHERE id=@id", { id: r.id });
  const a = Buffer.from(r.code_hash, "hex"), b = Buffer.from(hash(u.id, c), "hex");
  if (!(a.length === b.length && timingSafeEqual(a, b))) return { ok: false, error: BAD_CODE };

  const problem = passwordProblem(next, loginId);
  if (problem) return { ok: false, error: problem };

  await query(
    `UPDATE dbo.password_resets SET used=1 WHERE id=@id;
     UPDATE dbo.users SET password_hash=@h, must_change_password=0, failed_attempts=0, locked_until=NULL WHERE id=@uid;`,
    { id: r.id, h: await hashPassword(next), uid: u.id }
  );
  return { ok: true };
}
