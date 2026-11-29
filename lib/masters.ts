import { CATEGORIES, DEPARTMENTS, ERP_MODULES, PRIORITIES, UNITS } from "./constants";
import { query } from "./db";
import { TASK_STATUSES } from "./tasks";
import type { MasterKind, MasterLists, MasterRow } from "./master-kinds";

/** The lists that were built into the app: used until the masters table exists. */
export const DEFAULT_LISTS: MasterLists = {
  unit: [...UNITS],
  department: [...DEPARTMENTS],
  designation: [],
  it_category: [...CATEGORIES.IT],
  erp_category: [...CATEGORIES.ERP],
  erp_module: [...ERP_MODULES],
  task_source: ["JM To Do List", "QBR", "MBR", "Annual Business Review", "Weekly Review", "Daily Review (LHS)", "Production Meeting", "Quality Meeting", "Management Meeting", "Customer Complaint", "Customer Visit", "Director Instruction", "Safety Committee", "Budget Review", "Audit", "Other"],
  task_status: [...TASK_STATUSES],
  priority: [...PRIORITIES],
  mobile_type: ["Android", "Non-Android"],
  laptop_type: ["Laptop", "Desktop PC", "Workstation"],
};

/** Active values of every list, in the admin's order. Falls back to the built-in lists if the table is missing. */
export async function getMasterLists(): Promise<MasterLists> {
  try {
    const rows = await query<MasterRow>("SELECT kind, value FROM dbo.masters WHERE active=1 ORDER BY kind, sort_order, value");
    const out: MasterLists = { unit: [], department: [], designation: [], it_category: [], erp_category: [], erp_module: [], task_source: [], task_status: [], priority: [], mobile_type: [], laptop_type: [] };
    for (const r of rows) out[r.kind]?.push(r.value);
    for (const k of ["task_status", "priority"] as const) if (!out[k].length) out[k] = DEFAULT_LISTS[k];
    return out;
  } catch {
    return DEFAULT_LISTS;
  }
}

export async function getMasterList(kind: MasterKind): Promise<string[]> {
  return (await getMasterLists())[kind];
}
