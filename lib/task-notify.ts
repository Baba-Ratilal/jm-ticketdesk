import { query } from "./db";
import { emailTemplate, esc, sendMail } from "./email";

/**
 * Mails the person a task was given to. Runs in the background (see notifyInBackground
 * below): the caller does not wait for it, and a failed mail never blocks creating or
 * reassigning a task. Does nothing if the task was given to yourself, or if mail isn't
 * configured (sendMail already no-ops then).
 */
export async function notifyTaskAssigned(taskId: string, actorId: string) {
  const [t] = await query<any>(
    `SELECT t.id, t.task_no, t.task, t.assigned_to, t.assigned_by, CONVERT(varchar(10), t.target_date, 23) AS target_on,
            a.email AS assignee_email, a.full_name AS assignee_name, a.login_id AS assignee_login,
            b.full_name AS assigner_name, b.login_id AS assigner_login
       FROM dbo.tasks t
       JOIN dbo.users a ON a.id = t.assigned_to
       JOIN dbo.users b ON b.id = t.assigned_by
      WHERE t.id=@id`,
    { id: taskId }
  );
  if (!t) return;
  if (t.assigned_to === actorId) return; // given to yourself — no mail needed
  if (!t.assignee_email) return;

  const base = (process.env.NEXTAUTH_URL || "").replace(/\/$/, "");
  const givenBy = t.assigner_name || t.assigner_login || "a colleague";

  await sendMail(
    t.assignee_email,
    `Task #${t.task_no} assigned to you — To Do Desk`,
    emailTemplate({
      ticketUrl: `${base}/tasks`,
      ticketNo: Number(t.task_no),
      title: String(t.task).slice(0, 160),
      heading: "A task was given to you",
      lines: [
        `<b>${esc(givenBy)}</b> gave you a task${t.target_on ? `, due <b>${esc(t.target_on)}</b>` : ""}.`,
        esc(String(t.task)).slice(0, 400),
      ],
      buttonText: "Open Tasks",
    })
  );
}

/** Fire and forget — safe because this is a long-running server, not serverless. */
export function notifyTaskAssignedInBackground(taskId: string, actorId: string) {
  notifyTaskAssigned(taskId, actorId).catch((e) => console.error("task notify failed:", e));
}
