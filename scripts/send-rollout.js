// One-time rollout mail: tell every active user their user ID and the starter password.
// Each person gets their own mail (shared mailbox is fine — each code and each rollout mail
// still names which user ID it is for).
//
// Usage on the server, in the app folder:
//   node --env-file=.env.local scripts/send-rollout.js Admin@123                              send for real (no attachment)
//   node --env-file=.env.local scripts/send-rollout.js Admin@123 --attach=D:\apps\training.pptx    send for real with that file attached to every mail
//   node --env-file=.env.local scripts/send-rollout.js Admin@123 --dry                        preview only
//   node --env-file=.env.local scripts/send-rollout.js Admin@123 --to=you@jmaluminium.com     send everyone's mail to you (dry-test with real content)
//
// Needs MS_TENANT_ID, MS_CLIENT_ID, MS_CLIENT_SECRET and MS_SENDER in .env.local (same vars
// the daily digest uses). Pair this with scripts/reset-everyone.js, which sets the password
// itself — this only tells people what it is.
//
// The attachment is read once at startup and reused for every recipient. Microsoft Graph
// caps a single sendMail request at 4 MB over the wire, which means an attachment up to
// ~3 MB (base64 inflates by about 33%). Bigger than that and the script refuses — export
// the PPT with "Save as, PowerPoint" and smaller pictures.

const fs = require("fs");
const path = require("path");
const { query, closePool } = require("../lib/dbcore");

const args = process.argv.slice(2);
const DRY = args.includes("--dry");
const TO_OVERRIDE = (args.find((a) => a.startsWith("--to=")) || "").slice(5);
const ATTACH_PATH = (args.find((a) => a.startsWith("--attach=")) || "").slice(9);
const LIMIT = Number((args.find((a) => a.startsWith("--limit=")) || "").slice(8)) || 0;
const STARTER = (args.find((a) => !a.startsWith("--")) || "").trim();
const APP_URL = (process.env.NEXTAUTH_URL || "http://192.168.1.5:3000").replace(/\/$/, "");
const SENDER_NAME = "Rushab Mutha";
const log = (...a) => console.log(new Date().toISOString().replace("T", " ").slice(0, 19), ...a);

if (!STARTER) {
  console.log("Usage: node --env-file=.env.local scripts/send-rollout.js <starter-password> [--dry] [--to=one@address] [--attach=path\\to\\file] [--limit=N]");
  process.exit(1);
}
if (!DRY && !TO_OVERRIDE && !process.env.MS_TENANT_ID) {
  console.log("Set MS_TENANT_ID / MS_CLIENT_ID / MS_CLIENT_SECRET / MS_SENDER in .env.local first (same vars the daily digest uses).");
  process.exit(1);
}

// Read the attachment once (same bytes reused for every recipient).
const MIME_BY_EXT = {
  ".pptx": "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  ".ppt": "application/vnd.ms-powerpoint",
  ".pdf": "application/pdf",
  ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
};
let attachment = null;
if (ATTACH_PATH) {
  if (!fs.existsSync(ATTACH_PATH)) { console.log(`Attachment not found: ${ATTACH_PATH}`); process.exit(1); }
  const buf = fs.readFileSync(ATTACH_PATH);
  if (buf.length > 3 * 1024 * 1024) {
    console.log(`Attachment is ${(buf.length/1024/1024).toFixed(2)} MB — too big for Graph sendMail (3 MB limit per request).`);
    console.log("Export the PPT smaller (Slides › Download › PowerPoint; or shrink the images), or put the file on a shared drive and link to it in the mail body instead.");
    process.exit(1);
  }
  const ext = path.extname(ATTACH_PATH).toLowerCase();
  attachment = {
    "@odata.type": "#microsoft.graph.fileAttachment",
    name: path.basename(ATTACH_PATH),
    contentType: MIME_BY_EXT[ext] || "application/octet-stream",
    contentBytes: buf.toString("base64"),
  };
  console.log(`Attaching ${attachment.name} (${(buf.length/1024).toFixed(0)} KB) to every mail.`);
}

const esc = (s) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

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

async function send(to, subject, html) {
  const message = {
    subject,
    body: { contentType: "HTML", content: html },
    toRecipients: [{ emailAddress: { address: to } }],
  };
  if (attachment) message.attachments = [attachment];
  const res = await fetch(`https://graph.microsoft.com/v1.0/users/${encodeURIComponent(process.env.MS_SENDER)}/sendMail`, {
    method: "POST",
    headers: { Authorization: `Bearer ${await token()}`, "Content-Type": "application/json" },
    body: JSON.stringify({ message, saveToSentItems: true }),
  });
  if (!res.ok) throw new Error(`Graph sendMail (${res.status}): ${await res.text()}`);
}

function bodyHtml(p) {
  const firstName = (p.full_name || p.login_id).split(" ")[0];
  return `
<div style="font-family:'Segoe UI',Arial,sans-serif;color:#0F1724;max-width:640px;font-size:15px;line-height:1.55">
  <table style="width:100%;border-collapse:collapse;background:#243F8F;color:#fff;margin-bottom:24px">
    <tr><td style="padding:16px 22px;font-weight:700;letter-spacing:0.4px;font-size:15px">TO DO DESK · JM ALUMINIUM</td></tr>
  </table>
  <p>Hi ${esc(firstName)},</p>
  <p>We are moving our internal to-do and support requests to one place — <b>To Do Desk</b> — so that nothing stays stuck in WhatsApp and nobody has to chase an update. From today, please use it for tasks you give, tasks given to you, and IT / ERP support requests.</p>
  <h3 style="margin:22px 0 6px;font-size:16px">Your sign-in</h3>
  <table style="border-collapse:collapse;margin:8px 0 18px">
    <tr><td style="padding:6px 16px 6px 0;color:#64748B">App</td><td style="padding:6px 0"><a href="${esc(APP_URL)}" style="color:#243F8F;font-weight:600;text-decoration:none">${esc(APP_URL)}</a> &nbsp;<span style="color:#64748B;font-size:13px">(bookmark it)</span></td></tr>
    <tr><td style="padding:6px 16px 6px 0;color:#64748B">User ID</td><td style="padding:6px 0;font-weight:700;color:#243F8F">${esc(p.login_id)}</td></tr>
    <tr><td style="padding:6px 16px 6px 0;color:#64748B">Starter password</td><td style="padding:6px 0;font-weight:600">${esc(STARTER)}</td></tr>
  </table>
  <p>The app will ask you to pick your own password the first time you sign in. Please choose something only you know — not <b>${esc(STARTER)}</b> and not something simple like your name or your mobile number. Weak and common passwords are refused on purpose.</p>
  <h3 style="margin:22px 0 6px;font-size:16px">What to do on day one</h3>
  <ol style="padding-left:22px;margin:6px 0 16px">
    <li>Sign in with the details above and set your new password.</li>
    <li>Open <b>Tasks</b> and look at what is assigned to you. Mark anything already done as <b>Done</b>.</li>
    <li>If a machine, laptop or software is not working, open <b>Support</b> and raise a ticket — not WhatsApp.</li>
    <li>If you give work to others, give it from <b>Tasks → New</b>, so the person has it in writing and you can see the status.</li>
  </ol>
  <p>A short training deck (PPT) is attached — please go through it before you sign in. It covers the whole flow in about 10 slides.</p>
  <p>Please start using it from this week. If you cannot sign in, reply to this mail and I will help.</p>
  <p style="margin-top:28px">Regards,<br>${esc(SENDER_NAME)}<br><span style="color:#64748B">Dy. Manager — MIS &amp; ERP</span></p>
  <hr style="border:none;border-top:1px solid #E2E6EC;margin:28px 0 12px">
  <p style="color:#64748B;font-size:12px">You are receiving this because an account was created for you on To Do Desk. If this does not apply to you, please reply to this mail and I will remove it.</p>
</div>`;
}

(async () => {
  const people = await query(
    "SELECT login_id, full_name, email FROM dbo.users WHERE active=1 AND source<>'erp' ORDER BY full_name"
  );
  const withMail = people.filter((p) => p.email && /@/.test(p.email));
  const noMail = people.filter((p) => !p.email || !/@/.test(p.email));

  log(`${people.length} active non-ERP users. ${withMail.length} have an email, ${noMail.length} do not.`);
  if (noMail.length) {
    log("No email (skipped) — add it on the Users page and re-run for them:");
    for (const p of noMail) log(`  ${p.login_id}  ${p.full_name || ""}`);
  }
  const recipients = LIMIT > 0 ? withMail.slice(0, LIMIT) : withMail;
  if (LIMIT > 0) log(`--limit=${LIMIT} — only the first ${recipients.length} of ${withMail.length} will be sent to.`);
  if (DRY) {
    log("Dry run — nothing was sent. Sample first mail below:");
    console.log("");
    console.log(`To:      ${TO_OVERRIDE || withMail[0]?.email || "(no users)"}`);
    console.log(`Subject: You're on To Do Desk — your user ID and starter password`);
    console.log(`Attach:  ${attachment ? `${attachment.name}` : "(none)"}`);
    console.log("");
    console.log(bodyHtml(withMail[0] || { login_id: "ra005", full_name: "Sample User" }));
    await closePool();
    return;
  }

  let ok = 0, fail = 0;
  for (const p of recipients) {
    const dest = TO_OVERRIDE || p.email;
    try {
      await send(dest, "You're on To Do Desk — your user ID and starter password", bodyHtml(p));
      ok++;
      log(`sent to ${dest} (${p.login_id})`);
    } catch (e) {
      fail++;
      log(`FAILED for ${p.login_id} / ${dest}: ${e.message}`);
    }
    await new Promise((r) => setTimeout(r, 400)); // stay under Graph's per-second limits
  }
  log(`Done. Sent: ${ok}. Failed: ${fail}. Skipped (no email): ${noMail.length}.${LIMIT > 0 ? ` Remaining (not sent due to --limit=${LIMIT}): ${Math.max(0, withMail.length - recipients.length)}.` : ""}`);
  await closePool();
})().catch((e) => { console.error("Rollout mail failed:", e.message); process.exit(1); });
