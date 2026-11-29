import { query } from "./db";
import { DEFAULT_ROLE_LABELS, ROLE_KEYS, type RoleKey } from "./master-kinds";

/** The names shown for the three roles (the admin can rename them; permissions never change). */
export async function getRoleLabels(): Promise<Record<RoleKey, string>> {
  const out = { ...DEFAULT_ROLE_LABELS };
  try {
    const rows = await query<{ k: string; v: string | null }>("SELECT k, v FROM dbo.settings WHERE k LIKE 'role_label_%'");
    for (const r of rows) {
      const key = r.k.replace("role_label_", "") as RoleKey;
      if ((ROLE_KEYS as readonly string[]).includes(key) && r.v) out[key] = r.v;
    }
  } catch {
    /* settings table missing: use the defaults */
  }
  return out;
}
