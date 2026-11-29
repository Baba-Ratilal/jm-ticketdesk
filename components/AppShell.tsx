"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { signOut } from "next-auth/react";
import { createContext, useContext, useEffect, useState } from "react";
import { api } from "@/lib/api";
import { useRoleLabels } from "@/lib/useRoleLabels";
import type { Profile } from "@/lib/constants";
import Icon, { Logo } from "./Icon";
import ThemeToggle from "./ThemeToggle";

const Ctx = createContext<{ profile: Profile | null }>({ profile: null });
export const useProfile = () => useContext(Ctx).profile;

export default function AppShell({
  children,
  adminOnly = false,
  staffOnly = false,
}: {
  children: React.ReactNode;
  adminOnly?: boolean;
  staffOnly?: boolean;
}) {
  const router = useRouter();
  const path = usePathname();
  const [profile, setProfile] = useState<Profile | null>(null);
  const roleLabels = useRoleLabels();

  useEffect(() => {
    api<Profile>("/api/me")
      .then((p) => {
        if (p.must_change_password) return router.replace("/change-password");
        if (adminOnly && p.role !== "admin") return router.replace("/");
        if (staffOnly && p.role === "user") return router.replace("/");
        setProfile(p);
      })
      .catch(() => router.replace("/login"));
  }, [router, adminOnly, staffOnly]);

  if (!profile) {
    return (
      <div style={{ minHeight: "100vh", display: "grid", placeItems: "center", color: "var(--fg-3)" }}>Loading…</div>
    );
  }

  const isAdmin = profile.role === "admin";
  const isStaff = profile.role !== "user";
  // the Support area (ticketing) has its own menu; everything else is the task manager
  const inSupport =
    path === "/admin" || ["/support", "/tickets", "/issues", "/device-requests", "/work", "/mom"].some((p) => path === p || path.startsWith(p + "/"));
  const items = inSupport
    ? [
        { href: "/", label: "← Tasks", icon: "check" },
        { href: "/support", label: "My tickets", icon: "tickets" },
        { href: "/tickets/new", label: "New ticket", icon: "plus" },
        ...(isStaff ? [{ href: "/admin", label: "Overview", icon: "chart" }] : []),
        ...(isStaff ? [{ href: "/tickets", label: "Tickets", icon: "tickets" }] : []),
        ...(isStaff ? [{ href: "/work", label: "My work", icon: "check" }] : []),
        ...(isStaff ? [{ href: "/issues", label: "Issues", icon: "issues" }] : []),
        ...(isStaff ? [{ href: "/mom", label: "MOM", icon: "mom" }] : []),
        { href: "/device-requests", label: "Device requests", icon: "device" },
      ]
    : [
        { href: "/", label: "Overview", icon: "chart" },
        { href: "/tasks", label: "Tasks", icon: "check" },
        { href: "/support", label: "Support", icon: "tickets" },
        ...(isAdmin ? [{ href: "/admin/masters", label: "Masters", icon: "masters" }] : []),
        ...(isAdmin ? [{ href: "/admin/users", label: "Users", icon: "users" }] : []),
      ];
  const isOn = (href: string) =>
    href === "/" ? path === "/"
    : href === "/support" ? path === href
    : href === "/tickets/new" ? path === href
    : href === "/tickets" ? path === href || (path.startsWith("/tickets/") && path !== "/tickets/new")
    : href === "/admin" ? path === href
    : path === href || path.startsWith(href + "/");
  const initials = (profile.full_name || profile.login_id || profile.email || "?")
    .split(/\s+/)
    .map((w) => w[0])
    .slice(0, 2)
    .join("")
    .toUpperCase();

  return (
    <Ctx.Provider value={{ profile }}>
      <div className="app">
        <aside className="side">
          <Link href="/" className="brand">
            <Logo size={34} />
            <div>
              <div className="bn">JM To-Do Manager</div>
              <div className="bs">Tasks &amp; support</div>
            </div>
          </Link>

          <nav className="sn">
            {items.map((i) => (
              <Link key={i.href} href={i.href} className={`ni ${isOn(i.href) ? "on" : ""}`}>
                <Icon name={i.icon} />
                {i.label}
              </Link>
            ))}
          </nav>

          <div className="sf">
            <div className="who">
              <b>{profile.full_name || profile.login_id || profile.email}</b>
              <span>
                {isAdmin ? roleLabels.admin : isStaff ? roleLabels.agent : roleLabels.user} · {profile.login_id || profile.email}
              </span>
            </div>
            <div className="row2">
              <ThemeToggle />
              <Link href="/change-password" className="ni" title="Change password">
                <Icon name="key" size={16} />
              </Link>
              <button className="ni" onClick={() => signOut({ redirect: false }).then(() => { window.location.href = "/login"; })}>
                <Icon name="logout" size={16} />
                Logout
              </button>
            </div>
          </div>
        </aside>

        <div className="mainwrap">
          <div className="mtop">
            <div className="mb">
              <Logo size={28} />
              <span>JM To-Do Manager</span>
            </div>
            <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
              <span className="av" title={profile.login_id || profile.email || ""}>
                {initials}
              </span>
              <ThemeToggle className="icon-top" />
              <button className="icon-top" onClick={() => signOut({ redirect: false }).then(() => { window.location.href = "/login"; })} aria-label="Logout">
                <Icon name="logout" size={18} />
              </button>
            </div>
          </div>
          <main className="main">{children}</main>
        </div>

        <nav className="tabbar" style={{ gridTemplateColumns: `repeat(${items.length}, minmax(0, 1fr))` }}>
          {items.map((i) => (
            <Link key={i.href} href={i.href} className={`tb ${isOn(i.href) ? "on" : ""}`}>
              <Icon name={i.icon} size={20} />
              {i.label.replace("My tickets", "Mine").replace("← Tasks", "Tasks")}
            </Link>
          ))}
        </nav>
      </div>
    </Ctx.Provider>
  );
}
