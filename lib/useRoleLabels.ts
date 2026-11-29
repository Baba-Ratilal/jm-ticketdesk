"use client";

import { useEffect, useState } from "react";
import { api } from "./api";
import { DEFAULT_ROLE_LABELS, type RoleKey } from "./master-kinds";

/** The admin-set names of the three roles (User / IT team / Admin by default). */
export function useRoleLabels(): Record<RoleKey, string> {
  const [labels, setLabels] = useState<Record<RoleKey, string>>(DEFAULT_ROLE_LABELS);
  useEffect(() => {
    api<{ labels: Record<RoleKey, string> }>("/api/settings/roles").then((d) => setLabels(d.labels)).catch(() => {});
  }, []);
  return labels;
}
