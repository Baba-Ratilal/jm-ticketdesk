// Tasks overview email — "your day" numbers, mirroring the in-app Overview page. Sent to
// every active user with an email, at 8:00 AM and 4:00 PM (see deploy/install-overview-task.ps1).
// A separate thing from the ticket/issue digest (scripts/send-digest.js, 9/2/4) — this one
// is about Tasks only: what's assigned to you, what you gave out, and (for managers) your team.
//
//   node --env-file=.env.local scripts/send-overview.js            send for real
//   node --env-file=.env.local scripts/send-overview.js --dry      preview one sample, send nothing
//   node --env-file=.env.local scripts/send-overview.js --to=you@jmaluminium.com   send everyone's mail to you
//
// Needs MS_TENANT_ID, MS_CLIENT_ID, MS_CLIENT_SECRET and MS_SENDER in .env.local (same as
// the other mail scripts). Skips anyone with nothing open and nothing given, so people whose
// plate is empty aren't mailed twice a day for no reason — pass --force to mail everyone.

const { query, closePool } = require("../lib/dbcore");

const args = process.argv.slice(2);
const DRY = args.includes("--dry");
const FORCE = args.includes("--force");
const TO_OVERRIDE = (args.find((a) => a.startsWith("--to=")) || "").slice(5);
const base = (process.env.NEXTAUTH_URL || "http://192.168.1.5:3000").replace(/\/$/, "");
const log = (...a) => console.log(new Date().toISOString().replace("T", " ").slice(0, 19), ...a);

const configured = () => !!(process.env.MS_TENANT_ID && process.env.MS_CLIENT_ID && process.env.MS_CLIENT_SECRET && process.env.MS_SENDER);
if (!DRY && !configured()) {
  console.log("Set MS_TENANT_ID / MS_CLIENT_ID / MS_CLIENT_SECRET / MS_SENDER in .env.local first (same vars the other mail scripts use).");
  process.exit(1);
}

const esc = (s) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const istToday = () => new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);

let cached;
async function token() {
  if (cached && cached.exp > Date.now() + 60000) return cached.token;
  const res = await fetch(`https://login.microsoftonline.com/${process.env.MS_TENANT_ID}/oauth2/v2.0/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: process.env.MS_CLIENT_ID,
      client_secret: process.env.MS_CLIENT_SECRET,
      scope: "https://graph.microsoft.com/.default",
      grant_type: "client_credentials",
    }),
  });
  const j = await res.json();
  if (!res.ok) throw new Error(`Graph token error: ${j.error_description || res.status}`);
  cached = { token: j.access_token, exp: Date.now() + j.expires_in * 1000 };
  return cached.token;
}

async function sendMail(to, subject, html) {
  const res = await fetch(`https://graph.microsoft.com/v1.0/users/${encodeURIComponent(process.env.MS_SENDER)}/sendMail`, {
    method: "POST",
    headers: { Authorization: `Bearer ${await token()}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      message: { subject, body: { contentType: "HTML", content: html }, toRecipients: [{ emailAddress: { address: to } }] },
      saveToSentItems: false,
    }),
  });
  if (!res.ok) throw new Error(`Graph sendMail (${res.status}): ${await res.text()}`);
}

const COUNTS = `COUNT(CASE WHEN t.status NOT IN ('Done','Not mine') THEN 1 END) AS open_n,
  COUNT(CASE WHEN t.status NOT IN ('Done','Not mine') AND t.target_date < @today THEN 1 END) AS overdue,
  COUNT(CASE WHEN t.status NOT IN ('Done','Not mine') AND t.target_date = @today THEN 1 END) AS due_today,
  COUNT(CASE WHEN t.status = 'Stuck - Need Help' THEN 1 END) AS stuck,
  COUNT(CASE WHEN t.status = 'Not mine' THEN 1 END) AS not_mine,
  COUNT(CASE WHEN t.status = 'Done' THEN 1 END) AS done_n`;

function tile(label, value, bad) {
  const color = bad && value > 0 ? "#c0372f" : "#121a1d";
  return `<td style="padding:10px 14px;background:#f4f7f8;border-radius:8px;text-align:center">
    <div style="font-size:22px;font-weight:700;color:${color}">${value}</div>
    <div style="font-size:11px;color:#72848a;margin-top:2px;letter-spacing:.2px">${esc(label)}</div>
  </td>`;
}
function tileRow(c) {
  return `<table width="100%" cellpadding="0" cellspacing="6" style="margin:6px 0 2px"><tr>
    ${tile("Open", c.open_n)}${tile("Overdue", c.overdue, true)}${tile("Stuck", c.stuck, true)}${tile("Due today", c.due_today)}${tile("Done", c.done_n)}
  </tr></table>`;
}
function tileRowGiven(c) {
  return `<table width="100%" cellpadding="0" cellspacing="6" style="margin:6px 0 2px"><tr>
    ${tile("Open", c.open_n)}${tile("Overdue", c.overdue, true)}${tile("Stuck", c.stuck, true)}${tile("Not mine", c.not_mine, true)}${tile("Done", c.done_n)}
  </tr></table>`;
}
const h3 = (t) => `<h3 style="margin:22px 0 4px;font-size:14px;color:#121a1d">${t}</h3>`;

function html(person, label, mine, given, team, members) {
  const teamBlock = members && members.length
    ? h3(`Your team (${members.length})`) + tileRow(team) +
      `<table width="100%" cellpadding="0" cellspacing="0" style="border:1px solid #e5eaec;border-collapse:collapse;font-size:13px;margin-top:8px">
         <tr style="background:#f4f7f8;color:#72848a;font-size:12px;text-align:left"><th style="padding:6px 10px">Person</th><th style="padding:6px 10px">Open</th><th style="padding:6px 10px">Overdue</th><th style="padding:6px 10px">Stuck</th><th style="padding:6px 10px">Done</th></tr>
         ${members.map((m) => `<tr><td style="padding:6px 10px;border-top:1px solid #e5eaec">${esc(m.name)}</td><td style="padding:6px 10px;border-top:1px solid #e5eaec">${m.open_n}</td><td style="padding:6px 10px;border-top:1px solid #e5eaec${m.overdue ? ";color:#c0372f;font-weight:600" : ""}">${m.overdue}</td><td style="padding:6px 10px;border-top:1px solid #e5eaec${m.stuck ? ";color:#c0372f;font-weight:600" : ""}">${m.stuck}</td><td style="padding:6px 10px;border-top:1px solid #e5eaec">${m.done_n}</td></tr>`).join("")}
       </table>`
    : "";
  const urgent = mine.overdue + mine.stuck;
  return `<!doctype html><html><body style="margin:0;background:#edf1f2;font-family:Segoe UI,Arial,sans-serif;color:#121a1d">
  <table width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:22px 10px">
  <table width="640" cellpadding="0" cellspacing="0" style="max-width:640px;background:#fff;border:1px solid #dce3e5;border-radius:12px">
   <tr><td style="padding:20px 24px">
     <h2 style="margin:0 0 4px;font-size:18px">${label} overview, ${esc(person.full_name || person.login_id)}</h2>
     <p style="margin:0 0 14px;color:#46575d;font-size:14px">${mine.open_n} task${mine.open_n === 1 ? "" : "s"} open${urgent ? `, <b style="color:#c0372f">${urgent} need attention</b>` : ""}.</p>
     ${h3("Assigned to you")}
     ${tileRow(mine)}
     ${given.open_n + given.overdue + given.not_mine + given.done_n > 0 ? h3("Given by you") + tileRowGiven(given) : ""}
     ${teamBlock}
     <p style="margin:20px 0 0"><a href="${base}/" style="display:inline-block;background:#0b6e75;color:#fff;text-decoration:none;font-weight:600;padding:9px 16px;border-radius:9px">Open To Do Desk</a></p>
   </td></tr>
   <tr><td style="padding:12px 24px;border-top:1px solid #eef2f3;color:#72848a;font-size:12px">To Do Desk · sent automatically at 8 AM and 4 PM</td></tr>
  </table></td></tr></table></body></html>`;
}

(async () => {
  const today = istToday();
  const hour = Number(new Date(Date.now() + 330 * 60000).toISOString().slice(11, 13));
  const label = hour < 13 ? "Morning" : "Afternoon";

  const people = await query(
    "SELECT id, login_id, full_name, email FROM dbo.users WHERE active=1 AND email IS NOT NULL ORDER BY full_name"
  );
  if (!people.length) { log("No active users with an email. Nothing to send."); await closePool(); return; }

  let sent = 0, skipped = 0, failed = 0;
  for (const p of people) {
    const [mine] = await query(`SELECT ${COUNTS} FROM dbo.tasks t WHERE t.assigned_to=@me`, { me: p.id, today });
    const [given] = await query(`SELECT ${COUNTS} FROM dbo.tasks t WHERE t.assigned_by=@me AND t.assigned_to<>@me`, { me: p.id, today });
    const members = await query(
      `;WITH team AS (
          SELECT user_id AS id FROM dbo.user_managers WHERE manager_id = @me
          UNION ALL
          SELECT um.user_id FROM dbo.user_managers um JOIN team ON um.manager_id = team.id
        )
       SELECT u.id, COALESCE(NULLIF(u.full_name,''), u.login_id) AS name, ${COUNTS}
         FROM dbo.users u LEFT JOIN dbo.tasks t ON t.assigned_to = u.id
        WHERE u.id IN (SELECT id FROM team) AND u.active=1
        GROUP BY u.id, u.full_name, u.login_id ORDER BY 2 OPTION (MAXRECURSION 30)`,
      { me: p.id, today }
    );
    const team = members.reduce(
      (a, m) => ({ open_n: a.open_n + m.open_n, overdue: a.overdue + m.overdue, due_today: a.due_today + m.due_today, stuck: a.stuck + m.stuck, not_mine: a.not_mine + m.not_mine, done_n: a.done_n + m.done_n }),
      { open_n: 0, overdue: 0, due_today: 0, stuck: 0, not_mine: 0, done_n: 0 }
    );

    const nothingGoingOn = mine.open_n === 0 && given.open_n === 0 && members.length === 0;
    if (nothingGoingOn && !FORCE && !DRY) { skipped++; continue; }

    const subject = `${label} overview: ${mine.open_n} open task${mine.open_n === 1 ? "" : "s"}${mine.overdue ? `, ${mine.overdue} overdue` : ""}`;
    const body = html(p, label, mine, given, team, members);

    if (DRY) {
      log(`[dry] would send to ${p.email}: "${subject}"`);
      if (p === people[0]) { console.log(""); console.log(body); console.log(""); }
      sent++;
      continue;
    }
    const dest = TO_OVERRIDE || p.email;
    try {
      await sendMail(dest, subject, body);
      sent++;
      log(`sent to ${dest} (${p.login_id})`);
    } catch (e) {
      failed++;
      log(`FAILED for ${p.login_id} / ${dest}: ${e.message}`);
    }
    await new Promise((r) => setTimeout(r, 300));
  }
  log(`Done. Sent: ${sent}. Skipped (nothing open): ${skipped}. Failed: ${failed}.`);
  await closePool();
})().catch((e) => { console.error("Overview mail failed:", e.message); process.exit(1); });
