// Shared (browser + server) definitions for the Task Manager.
export const TASK_STATUSES = ["Open", "In Progress", "Stuck - Need Help", "Done", "Not mine"] as const;

export type TaskStatus = string;

export type Task = {
  id: string;
  task_no: number;
  task: string;
  given_on: string;
  assigned_to: string;
  assignee_name: string | null;
  assigned_by: string;
  assigner_name: string | null;
  source: string | null;
  department: string | null;
  target_on: string | null;
  status: TaskStatus;
  remark: string | null;
  done_on: string | null;
  /** earlier target dates, oldest first: [{from, to}] */
  history: { from: string | null; to: string | null }[];
};

export type TaskEvent = { id: number; kind: string; old_value: string | null; new_value: string | null; actor_name: string | null; created_at: string };
export type PersonLite = { id: string; name: string };

/** One row on the Overview page's "Updates" pad — recent activity on a task you gave or were given. */
export type UpdateItem = {
  id: number;
  kind: string;
  old_value: string | null;
  new_value: string | null;
  created_at: string;
  task_id: string;
  task_no: number;
  task: string;
  /** "for_me": this task is given to you, so the update is about something changing on your work.
   *  "by_me": you gave this task to someone, so the update is about their progress on it. */
  direction: "for_me" | "by_me";
  assignee_name: string;
  giver_name: string;
  actor_name: string;
  unread: boolean;
};
