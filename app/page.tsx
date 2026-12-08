"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import AppShell, { useProfile } from "@/components/AppShell";
import { api } from "@/lib/api";
import { fmtDate, fmtDay } from "@/lib/constants";
import type { Task, UpdateItem } from "@/lib/tasks";

type C = { stuck: number; open_n: number; overdue: number; due_today: number; no_target: number; not_mine: number; done_n: number };
type Ov = { mine: C; given: C; team: Omit<C, "no_target"> | null; members: (C & { id: string; name: string })[] };

/** Bulk-imported tasks stamp the "created" event's value with a note, not a date — only format real dates. */
function isDateStr(v: string | null): v is string {
  return !!v && /^\d{4}-\d{2}-\d{2}/.test(v);
}

/** The action line for an Updates-board item — the task itself is shown separately, above this. */
function describeUpdate(it: UpdateItem): string {
  const who = it.actor_name;
  switch (it.kind) {
    case "created":
      return `${who} gave you this task${isDateStr(it.new_value) ? `, target ${fmtDay(it.new_value)}` : ""}`;
    case "status":
      return `${who} changed the status: ${it.old_value} → ${it.new_value}`;
    case "target":
      return `${who} moved the target date: ${isDateStr(it.old_value) ? fmtDay(it.old_value) : "none"} → ${isDateStr(it.new_value) ? fmtDay(it.new_value) : "none"}`;
    case "remark":
      return `${who} added a remark: ${it.new_value || "(cleared)"}`;
    case "edited":
      return it.old_value === "reassigned" ? `${who} reassigned this to ${it.new_value}` : `${who} edited the task`;
    default:
      return `${who} updated this`;
  }
}

/** One board of the Updates pad: either "Given to you" or "Given by you". Every unread item is always
 *  shown (up to a sane cap) — a busy day never hides a new update behind an older, already-seen one. */
function UpdateBoard({ title, items, viewHref }: { title: string; items: UpdateItem[]; viewHref: string }) {
  const CAP = 30;
  const MIN_SHOWN = 10;
  const unreadItems = items.filter((it) => it.unread);
  const readItems = items.filter((it) => !it.unread);
  const showCount = Math.min(CAP, Math.max(MIN_SHOWN, unreadItems.length));
  const shown = [...unreadItems, ...readItems].slice(0, showCount);
  const hidden = items.length - shown.length;
  return (
    <div className="card tw">
      <div style={{ padding: "12px 16px", borderBottom: "1px solid var(--line)", display: "flex", alignItems: "center", gap: 8 }}>
        <b>{title}</b>
        {unreadItems.length > 0 && <span className="pill info">{unreadItems.length} new</span>}
      </div>
      {items.length === 0 ? (
        <p className="meta" style={{ padding: "14px 16px", margin: 0 }}>Nothing yet.</p>
      ) : (
        <ul style={{ margin: 0, padding: 0, listStyle: "none" }}>
          {shown.map((it) => (
            <li key={it.id} style={{ borderTop: "1px solid var(--line)" }}>
              <Link
                href={viewHref}
                style={{
                  display: "flex", gap: 10, alignItems: "flex-start", padding: "10px 16px 10px 13px", color: "inherit", textDecoration: "none",
                  background: it.unread ? "var(--accent-soft)" : "transparent",
                  borderLeft: it.unread ? "3px solid var(--accent)" : "3px solid transparent",
                }}
              >
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontWeight: 600, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>#{it.task_no} · {it.task}</div>
                  <div className="meta" style={{ marginTop: 2 }}>{describeUpdate(it)} · {fmtDate(it.created_at)}</div>
                </div>
                {it.unread && <span className="pill info" style={{ flexShrink: 0 }}>New</span>}
              </Link>
            </li>
          ))}
        </ul>
      )}
      {hidden > 0 && (
        <Link href={viewHref} style={{ display: "block", padding: "8px 16px", borderTop: "1px solid var(--line)", fontSize: 13, color: "var(--accent)", textDecoration: "none" }}>
          +{hidden} more — see all in Tasks
        </Link>
      )}
    </div>
  );
}

function Tile({ label, value, note, href, bad }: { label: string; value: number; note: string; href: string; bad?: boolean }) {
  return (
    <Link href={href} className="kpi" style={{ textDecoration: "none", color: "inherit" }}>
      <span className="kl">{label}</span>
      <span className="kv" style={bad && value > 0 ? { color: "var(--bad)" } : undefined}>{value}</span>
      <span className="kd">{note}</span>
    </Link>
  );
}

function Overview() {
  const me = useProfile()!;
  const [o, setO] = useState<Ov | null>(null);
  const [person, setPerson] = useState("");
  const [theirs, setTheirs] = useState<Task[]>([]);
  const [upd, setUpd] = useState<{ items: UpdateItem[] } | null>(null);
  const [marking, setMarking] = useState(false);

  useEffect(() => {
    let live = true;
    const load = () => api<Ov>("/api/tasks/overview").then((x) => live && setO(x)).catch(() => {});
    load();
    const t = setInterval(load, 120000);
    return () => { live = false; clearInterval(t); };
  }, []);
  useEffect(() => {
    if (!person) return setTheirs([]);
    api<{ items: Task[] }>(`/api/tasks?view=team&person=${person}`).then((d) => setTheirs(d.items.filter((t) => t.status !== "Done"))).catch(() => setTheirs([]));
  }, [person]);
  useEffect(() => {
    let live = true;
    const load = () => api<{ items: UpdateItem[] }>("/api/updates").then((x) => live && setUpd(x)).catch(() => {});
    load();
    const t = setInterval(load, 60000);
    return () => { live = false; clearInterval(t); };
  }, []);

  async function markRead() {
    setMarking(true);
    try {
      await api("/api/updates/seen", { method: "POST" });
      setUpd((u) => (u ? { items: u.items.map((it) => ({ ...it, unread: false })) } : u));
    } catch {
      // best-effort — a failed mark-as-read isn't worth bothering the person about
    } finally {
      setMarking(false);
    }
  }

  if (!o) return <p className="sub">Loading…</p>;
  const member = o.members.find((m) => m.id === person);
  const unreadCount = upd?.items.filter((it) => it.unread).length ?? 0;

  return (
    <>
      <div className="ph">
        <div>
          <h1>Hello, {me.full_name?.split(" ")[0] || "there"}</h1>
          <p className="sub">Your tasks{o.team ? " and your team's" : ""} at a glance. Click a number to see the tasks.</p>
        </div>
        <Link href="/tasks" className="btn pri">Open all tasks</Link>
      </div>

      <div className="sec-h" style={{ margin: "4px 2px 10px" }}>Assigned to me</div>
      <div className="kpis" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))" }}>
        <Tile label="Open" value={o.mine.open_n} note="to do or in progress" href="/tasks?view=mine&status=active" />
        <Tile label="Overdue" value={o.mine.overdue} note="past target date" href="/tasks?view=mine&status=overdue" bad />
        <Tile label="Stuck" value={o.mine.stuck} note="waiting for help" href="/tasks?view=mine&status=Stuck%20-%20Need%20Help" bad />
        <Tile label="Due today" value={o.mine.due_today} note={o.mine.no_target ? `${o.mine.no_target} without a date` : "on track"} href="/tasks?view=mine&status=today" />
        <Tile label="Done" value={o.mine.done_n} note="completed" href="/tasks?view=mine&status=Done" />
      </div>

      <div className="sec-h" style={{ margin: "18px 2px 10px" }}>Given by me</div>
      <div className="kpis" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))" }}>
        <Tile label="Open" value={o.given.open_n} note="waiting on others" href="/tasks?view=given&status=active" />
        <Tile label="Overdue" value={o.given.overdue} note="past target date" href="/tasks?view=given&status=overdue" bad />
        <Tile label="Stuck" value={o.given.stuck} note="need help" href="/tasks?view=given&status=Stuck%20-%20Need%20Help" bad />
        <Tile label="Not mine" value={o.given.not_mine} note="people flagged these" href="/tasks?view=given&status=Not%20mine" bad />
        <Tile label="Done" value={o.given.done_n} note="completed" href="/tasks?view=given&status=Done" />
      </div>

      {o.team && (
        <>
          <div className="sec-h" style={{ margin: "18px 2px 10px" }}>My team</div>
          <div className="kpis" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))" }}>
            <Tile label="Team open" value={o.team.open_n} note="to do or in progress" href="/tasks?view=team&status=active" />
            <Tile label="Overdue" value={o.team.overdue} note="past target date" href="/tasks?view=team&status=overdue" bad />
            <Tile label="Stuck - need help" value={o.team.stuck} note="your team is blocked" href="/tasks?view=team&status=Stuck%20-%20Need%20Help" bad />
            <Tile label="Not mine" value={o.team.not_mine} note="flagged by the team" href="/tasks?view=team&status=Not%20mine" bad />
            <Tile label="Done" value={o.team.done_n} note="completed" href="/tasks?view=team&status=Done" />
          </div>

          <div className="card tw" style={{ marginBottom: 14 }}>
            <div style={{ padding: "12px 16px", display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
              <b>Team member</b>
              <select className="in sel" aria-label="Team member" value={person} onChange={(e) => setPerson(e.target.value)}>
                <option value="">Choose a person…</option>
                {o.members.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
              </select>
              {member && <span className="meta">{member.open_n} open · {member.overdue} overdue · {member.stuck} stuck · {member.not_mine} not mine · {member.done_n} done</span>}
            </div>
            {person ? (
              theirs.length === 0 ? <p className="meta" style={{ padding: "0 16px 14px" }}>Nothing open.</p> : (
                <table className="tbl stack">
                  <thead><tr><th>#</th><th>Task</th><th>Target</th><th>Status</th><th>Remark</th></tr></thead>
                  <tbody>
                    {theirs.map((t) => (
                      <tr key={t.id}>
                        <td className="mono meta" data-l="#">{t.task_no}</td>
                        <td className="first" style={{ whiteSpace: "pre-wrap" }}>{t.task}</td>
                        <td data-l="Target">{t.target_on ? fmtDay(t.target_on) : "—"}</td>
                        <td data-l="Status">{t.status}</td>
                        <td data-l="Remark">{t.remark || "—"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )
            ) : (
              <table className="tbl stack">
                <thead><tr><th>Person</th><th>Open</th><th>Overdue</th><th>Stuck</th><th>Not mine</th><th>Done</th></tr></thead>
                <tbody>
                  {o.members.map((m) => (
                    <tr key={m.id} style={{ cursor: "pointer" }} onClick={() => setPerson(m.id)}>
                      <td className="first"><b>{m.name}</b></td>
                      <td data-l="Open">{m.open_n}</td>
                      <td data-l="Overdue" style={m.overdue ? { color: "var(--bad)", fontWeight: 600 } : undefined}>{m.overdue}</td>
                      <td data-l="Stuck" style={m.stuck ? { color: "var(--bad)", fontWeight: 600 } : undefined}>{m.stuck}</td>
                      <td data-l="Not mine">{m.not_mine}</td>
                      <td data-l="Done">{m.done_n}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </>
      )}

      {upd && upd.items.length > 0 && (
        <>
          <div className="sec-h" style={{ margin: "18px 2px 10px", display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
            <span>Updates{unreadCount > 0 ? ` (${unreadCount} new)` : ""}</span>
            {unreadCount > 0 && <button type="button" className="btn sm" disabled={marking} onClick={markRead}>{marking ? "Marking…" : "Mark all as read"}</button>}
          </div>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(320px, 1fr))", gap: 14 }}>
            <UpdateBoard title="Given to you" items={upd.items.filter((it) => it.direction === "for_me")} viewHref="/tasks?view=mine" />
            <UpdateBoard title="Given by you" items={upd.items.filter((it) => it.direction === "by_me")} viewHref="/tasks?view=given" />
          </div>
        </>
      )}
    </>
  );
}

export default function Home() {
  return (
    <AppShell>
      <Overview />
    </AppShell>
  );
}
