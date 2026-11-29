// Shared (browser + server): the kinds of master lists the admin can manage.
export const MASTER_KINDS = [
  { kind: "unit", label: "Units", one: "unit" },
  { kind: "department", label: "Departments", one: "department" },
  { kind: "designation", label: "Designations", one: "designation" },
  { kind: "it_category", label: "IT categories", one: "IT category" },
  { kind: "erp_category", label: "ERP categories", one: "ERP category" },
  { kind: "erp_module", label: "ERP modules", one: "ERP module" },
  { kind: "task_source", label: "Task sources", one: "task source" },
  { kind: "task_status", label: "Task statuses", one: "task status" },
  { kind: "priority", label: "Ticket priorities", one: "priority" },
  { kind: "mobile_type", label: "Mobile types", one: "mobile type" },
  { kind: "laptop_type", label: "Laptop / PC types", one: "laptop / PC type" },
] as const;
export type MasterKind = (typeof MASTER_KINDS)[number]["kind"];
export type MasterLists = Record<MasterKind, string[]>;
export type MasterRow = { id: string; kind: MasterKind; value: string; sort_order: number; active: boolean };

/** Values the app's own logic depends on (urgent counts, Done / Not mine handling). They cannot be renamed, switched off or deleted. */
export const PROTECTED_VALUES: Partial<Record<MasterKind, string[]>> = {
  priority: ["Low", "Medium", "High", "Critical"],
  task_status: ["Open", "In Progress", "Stuck - Need Help", "Done", "Not mine"],
};
export const isProtected = (kind: MasterKind, value: string) => !!PROTECTED_VALUES[kind]?.includes(value);

/** The three fixed roles. Their permissions are built in; only the names shown on screen can be changed. */
export const ROLE_KEYS = ["user", "agent", "admin"] as const;
export type RoleKey = (typeof ROLE_KEYS)[number];
export const DEFAULT_ROLE_LABELS: Record<RoleKey, string> = { user: "User", agent: "IT team", admin: "Admin" };
