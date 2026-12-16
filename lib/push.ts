// Real push notifications (an alert on the phone even with the app closed), via Firebase Cloud
// Messaging. Does nothing — safely — until FIREBASE_SERVICE_ACCOUNT_JSON is set, same spirit as
// emailConfigured() for mail: this is a bonus channel, never something the rest of the app depends on.
import admin from "firebase-admin";
import { query } from "./db";

let appOk: boolean | null = null;

function ensureApp(): boolean {
  if (appOk !== null) return appOk;
  const json = process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
  if (!json) return (appOk = false);
  try {
    if (!admin.apps.length) admin.initializeApp({ credential: admin.credential.cert(JSON.parse(json)) });
    return (appOk = true);
  } catch (e) {
    console.error("firebase-admin init failed:", e);
    return (appOk = false);
  }
}

export const pushConfigured = () => !!process.env.FIREBASE_SERVICE_ACCOUNT_JSON;

/** Called by the Android app right after sign-in (and whenever Firebase hands it a fresh token). */
export async function registerPushToken(userId: string, token: string, platform = "android") {
  await query(
    `UPDATE dbo.push_tokens SET user_id=@u, platform=@p, updated_at=SYSUTCDATETIME() WHERE token=@t;
     IF @@ROWCOUNT = 0 INSERT INTO dbo.push_tokens (user_id, token, platform) VALUES (@u, @t, @p);`,
    { u: userId, t: token, p: platform }
  );
}

export async function unregisterPushToken(token: string) {
  await query("DELETE FROM dbo.push_tokens WHERE token=@t", { t: token });
}

/**
 * Sends one notification to every device registered to each of these people (usually 0-2: the
 * task's assignee and giver, minus whoever just made the change). Silently does nothing if push
 * isn't configured, there are no recipients, or none of them have a registered device. Never
 * throws — a dead or expired device token is just dropped from dbo.push_tokens.
 */
export async function sendPushToUsers(userIds: string[], title: string, body: string, data: Record<string, string> = {}): Promise<void> {
  if (!ensureApp() || !userIds.length) return;
  const tokens: string[] = [];
  for (const uid of userIds) {
    const rows = await query<{ token: string }>("SELECT token FROM dbo.push_tokens WHERE user_id=@u", { u: uid });
    tokens.push(...rows.map((r) => r.token));
  }
  if (!tokens.length) return;

  const res = await admin.messaging().sendEachForMulticast({
    tokens,
    notification: { title: title.slice(0, 200), body: body.slice(0, 500) },
    data,
    android: { priority: "high" },
  });
  const dead = res.responses
    .map((r, i) => (!r.success && r.error?.code === "messaging/registration-token-not-registered" ? tokens[i] : null))
    .filter((t): t is string => !!t);
  for (const t of dead) await unregisterPushToken(t);
}

/** Fire and forget — safe because this is a long-running server, not serverless. A push failure never blocks the task action that triggered it. */
export function sendPushInBackground(userIds: string[], title: string, body: string, data?: Record<string, string>) {
  sendPushToUsers(userIds, title, body, data).catch((e) => console.error("push send failed:", e));
}
