import { toCsv } from "./csv";
import type { FinanceData, TableName } from "./types";
import { PRIMARY_KEYS } from "./types";
const SKIP: TableName[] = ["household_invitations"];
/** Everything this person may see, including history too old to be loaded in the app. */
export async function allData(mode: "live" | "demo", loaded: FinanceData): Promise<Partial<FinanceData>> {
  if (mode === "demo") return loaded;
  const { browserClient } = await import("./supabase/client"), db = browserClient(), out: Record<string, unknown[]> = {};
  for (const t of Object.keys(loaded) as TableName[]) {
    if (SKIP.includes(t)) continue;
    const rows: unknown[] = [];
    for (let from = 0; ; from += 1000) { let q = db.from(t).select("*"); for (const k of PRIMARY_KEYS[t] ?? ["id"]) q = q.order(k); const r = await q.range(from, from + 999); if (r.error) throw r.error; rows.push(...r.data); if (r.data.length < 1000) break; }
    out[t] = rows;
  }
  return out as Partial<FinanceData>;
}
export function tableCsv(rows: object[]) {
  const cols = [...new Set(rows.flatMap((r) => Object.keys(r)))];
  return toCsv([cols.map((c) => c.replace(/_cents$/, "")), ...rows.map((r) => cols.map((c) => { const v = (r as Record<string, unknown>)[c]; return v == null ? "" : typeof v === "object" ? JSON.stringify(v) : /_cents$/.test(c) ? (Number(v) / 100).toFixed(2) : String(v); }))]);
}
