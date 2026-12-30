import "server-only";
import { diffDays, monthStart } from "../dates";
import { budgetsFor, buildReport, lastPeriod, netWorth, runway } from "../engine";
import { dueNotifications } from "../notifications";
import type { Preferences } from "../types";
import { env } from "./env";
import { loadHousehold, visibleTo } from "./load";
import { flushDeliveries } from "./push";
import { adminClient } from "./supabase";
import { syncConnection } from "./sync";

async function once(job: string, key: string, fn: () => Promise<unknown>) {
  const db = adminClient(), c = await db.rpc("svc_claim_job", { p_job: job, p_key: key });
  if (c.error) throw c.error;
  if (!c.data) return "already done";
  let status = "done", detail: unknown = null;
  try { detail = (await fn()) ?? null; } catch (e) { status = "failed"; detail = { error: e instanceof Error ? e.message : "database error" }; console.error(`[job ${job}]`, detail); }
  await db.from("scheduled_jobs").update({ status, detail, finished_at: new Date().toISOString() }).eq("job", job).eq("run_key", key);
  return status;
}
/** One scheduler tick. Safe to run at any interval, late, or twice at once. */
export async function tick(now = new Date()) {
  const db = adminClient(), result: Record<string, unknown> = {};
  const { data: households, error } = await db.from("households").select("id");
  if (error) throw error;
  for (const { id } of households) {
    if (env.plaid()) {
      const { data: conns } = await db.from("bank_connections").select("id, last_attempt_at, sync_every_hours, status").eq("household_id", id).in("status", ["active", "error"]);
      for (const c of conns ?? []) if (!c.last_attempt_at || now.getTime() - Date.parse(c.last_attempt_at) >= c.sync_every_hours * 3_600_000) result[`sync ${c.id}`] = (await syncConnection(c.id, "scheduled")).status;
    }
    const { data, today } = await loadHousehold(db, id), shared = visibleTo(data, null);
    result.snapshot = await once("net_worth_snapshot", `${id}:${today}`, async () => {
      const n = netWorth(shared);
      const { error } = await db.from("net_worth_snapshots").upsert({ household_id: id, snapshot_date: today, cash_cents: n.cash, savings_cents: n.savings, investments_cents: n.investments, other_assets_cents: n.otherAssets, liabilities_cents: n.liabilities, net_worth_cents: n.net, runway_days: runway(shared, today, { mode: "lifestyle" }).days }, { onConflict: "household_id,snapshot_date" });
      if (error) throw error;
    });
    const month = monthStart(today);
    if (!data.budget_periods.some((p) => p.month === month) && data.budget_periods.some((p) => p.month < month)) result.budget = await once("budget_rollover", `${id}:${month}`, async () => {
      const prev = data.budget_periods.map((p) => p.month).filter((m) => m < month).sort().at(-1)!;
      const p = await db.from("budget_periods").insert({ household_id: id, month }).select("id").single();
      if (p.error) throw p.error;
      const { error } = await db.from("budgets").insert(budgetsFor(data, prev).map((b) => ({ household_id: id, period_id: p.data.id, category_id: b.category_id, owner_id: b.owner_id, amount_cents: b.amount_cents, rollover: b.rollover })));
      if (error) throw error;
    });
    for (const kind of ["weekly", "monthly", "yearly"] as const) {
      const [s, e] = lastPeriod(kind, today);
      if (!data.transactions.some((t) => t.date >= s && t.date <= e) || diffDays(e, today) > 31) continue;
      // Saved reports are frozen: later edits to budgets or goals do not rewrite them.
      result[kind] = await once(`${kind}_report`, `${id}:${s}`, async () => { const { error } = await db.from("financial_reports").upsert({ household_id: id, kind, period_start: s, period_end: e, data: buildReport(shared, kind, s, e, today) }, { onConflict: "household_id,kind,period_start", ignoreDuplicates: true }); if (error) throw error; });
    }
    result.notifications = await evaluateNotifications(id, now, data);
  }
  result.push = await flushDeliveries();
  return result;
}
export async function evaluateNotifications(householdId: string, now = new Date(), loaded?: Awaited<ReturnType<typeof loadHousehold>>["data"]) {
  const db = adminClient(), data = loaded ?? (await loadHousehold(db, householdId)).data;
  const { data: prefs, error } = await db.from("user_preferences").select("*").in("user_id", data.household_members.map((m) => m.user_id));
  if (error) throw error;
  let created = 0;
  for (const p of prefs as Preferences[]) for (const n of dueNotifications(visibleTo(data, p.user_id), p, now)) {
    const r = await db.rpc("svc_notify", { p_user: p.user_id, p_category: n.category, p_title: n.title, p_body: n.body, p_private: n.private, p_link: n.link, p_key: n.key });
    if (r.error) throw r.error;
    if (r.data) created++;
  }
  return created;
}
