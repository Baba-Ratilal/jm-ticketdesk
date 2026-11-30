// One-time rollout helper: set every non-ERP, active user's password to the same starter password,
// and force each person to pick their own on the first sign-in. ERP accounts are left alone, because
// those passwords live in the ERP. This also clears any lockout, so people can get in cleanly.
//
// Usage (run on the server, in the app folder):
//   node --env-file=.env.local scripts/reset-everyone.js Admin@123
//
// It asks you to type "YES" to confirm before it changes anything, prints how many were reset, and
// writes a CSV (reset-everyone-<date>.csv: user ID, name, email, unit, department) next to the script
// so you can mail-merge or copy-paste it into one announcement. Nothing is printed for ERP accounts.

const fs = require("fs");
const path = require("path");
const readline = require("readline");
const { query, closePool } = require("../lib/dbcore");
const { hashPassword } = require("../lib/password");

function ask(q) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    rl.question(q, (a) => { rl.close(); resolve(a); });
  });
}

(async () => {
  const pw = (process.argv[2] || "").trim();
  if (!pw) {
    console.log("Usage: node --env-file=.env.local scripts/reset-everyone.js <password>");
    process.exit(1);
  }
  if (pw.length < 8) {
    console.log("The password must be at least 8 characters. Nothing changed.");
    process.exit(1);
  }

  const people = await query(
    "SELECT login_id, full_name, email, unit, department FROM dbo.users " +
    "WHERE active=1 AND source<>'erp' ORDER BY full_name"
  );
  if (people.length === 0) {
    console.log("No non-ERP active users to reset. Nothing changed.");
    process.exit(0);
  }

  console.log(`About to set the password of ${people.length} user(s) to the one you gave, and`);
  console.log("ask each of them to change it on their first sign-in. ERP accounts are not touched.");
  const yes = (await ask('Type YES to go ahead: ')).trim();
  if (yes !== "YES") { console.log("Cancelled. Nothing changed."); process.exit(0); }

  const hash = await hashPassword(pw);
  const r = await query(
    "UPDATE dbo.users SET password_hash=@h, must_change_password=1, failed_attempts=0, locked_until=NULL " +
    "WHERE active=1 AND source<>'erp'",
    { h: hash }
  );

  const stamp = new Date().toISOString().slice(0, 10);
  const outFile = path.join(__dirname, `reset-everyone-${stamp}.csv`);
  const esc = (v) => {
    const s = v == null ? "" : String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const lines = ["User ID,Full Name,Email,Unit,Department"];
  for (const p of people) lines.push([p.login_id, p.full_name, p.email, p.unit, p.department].map(esc).join(","));
  fs.writeFileSync(outFile, lines.join("\n"));

  console.log(`\nDone. ${people.length} user(s) now have the starter password.`);
  console.log(`A list of them (user ID, name, email, unit, department) is in:\n  ${outFile}`);
  console.log("Use that file for the announcement email. Everyone will be asked to pick their own");
  console.log("password the first time they sign in.");
  await closePool();
})().catch((e) => { console.error("Failed:", e.message); process.exit(1); });
