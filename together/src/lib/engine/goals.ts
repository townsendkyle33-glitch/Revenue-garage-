import { addDays, addMonths, diffDays, monthStart, type ISODate } from "../dates";
import { mulDiv, sum } from "../money";
import type { FinanceData, Goal } from "../types";

/** Per-contribution amount → monthly equivalent. */
export const planMonthly = (cents: number, f: Goal["contribution_frequency"]) => (f === "weekly" ? mulDiv(cents, 52, 12) : f === "biweekly" ? mulDiv(cents, 26, 12) : cents);

export type Projection = { months: number | null; date: ISODate | null };
/** Whole months of saving until the target is reached. null = never at this rate. */
export function projectCompletion(saved: number, target: number, monthly: number, today: ISODate): Projection {
  const left = target - saved;
  if (left <= 0) return { months: 0, date: today };
  if (monthly <= 0) return { months: null, date: null };
  const months = Math.ceil(left / monthly);
  return months > 1200 ? { months: null, date: null } : { months, date: addMonths(today, months) };
}
export type GoalPace = "complete" | "ahead" | "on_pace" | "behind" | "no_plan" | "no_deadline";
export type GoalView = { goal: Goal; saved: number; remaining: number; percent: number; plannedMonthly: number; plans: { userId: string; amount: number; monthly: number }[]; requiredMonthly: number | null; requiredWeekly: number | null; projection: Projection; basis: "plan" | "history" | "none"; pace: GoalPace; extraMonthly: number; daysLeft: number | null; milestones: number[] };

export function requiredRates(remaining: number, today: ISODate, target: ISODate | null) {
  if (!target) return { monthly: null, weekly: null };
  if (remaining <= 0) return { monthly: 0, weekly: 0 };
  const days = diffDays(today, target);
  if (days <= 0) return { monthly: remaining, weekly: remaining }; // due now: the whole gap
  let months = 0;
  while (addMonths(today, months + 1) <= target) months++;
  return { monthly: Math.ceil(remaining / Math.max(1, months)), weekly: Math.ceil(remaining / Math.max(1, Math.floor(days / 7))) };
}
export function goalView(data: FinanceData, goal: Goal, today: ISODate): GoalView {
  const ledger = data.goal_contributions.filter((c) => c.goal_id === goal.id);
  const saved = sum(ledger.map((c) => c.amount_cents)), remaining = Math.max(0, goal.target_cents - saved);
  const plans = data.goal_plans.filter((p) => p.goal_id === goal.id && p.amount_cents > 0).map((p) => ({ userId: p.user_id, amount: p.amount_cents, monthly: planMonthly(p.amount_cents, goal.contribution_frequency) }));
  const plannedMonthly = sum(plans.map((p) => p.monthly));
  const recent = Math.max(0, sum(ledger.filter((c) => c.contributed_on > addDays(today, -91)).map((c) => c.amount_cents)));
  const rate = plannedMonthly || Math.floor(recent / 3);
  const projection = projectCompletion(saved, goal.target_cents, rate, today);
  const req = requiredRates(remaining, today, goal.target_date);
  let pace: GoalPace;
  if (remaining === 0) pace = "complete";
  else if (!goal.target_date) pace = rate > 0 ? "no_deadline" : "no_plan";
  else if (!projection.date) pace = goal.target_date < today ? "behind" : "no_plan";
  else pace = projection.date > goal.target_date ? "behind" : diffDays(projection.date, goal.target_date) >= 30 ? "ahead" : "on_pace";
  return { goal, saved, remaining, percent: goal.target_cents > 0 ? Math.min(100, (saved / goal.target_cents) * 100) : 0, plannedMonthly, plans, requiredMonthly: req.monthly, requiredWeekly: req.weekly, projection, basis: plannedMonthly ? "plan" : rate ? "history" : "none", pace, extraMonthly: Math.max(0, (req.monthly ?? 0) - rate), daysLeft: goal.target_date ? diffDays(today, goal.target_date) : null, milestones: data.goal_milestones.filter((m) => m.goal_id === goal.id).map((m) => m.milestone).sort((a, b) => a - b) };
}
export const goalViews = (data: FinanceData, today: ISODate) =>
  data.financial_goals.map((g) => goalView(data, g, today)).sort((a, b) => a.goal.priority - b.goal.priority || a.goal.created_at.localeCompare(b.goal.created_at));

export type SimInput = { saved: number; target: number; oneTime: number; monthly: { id: string; amount: number }[]; targetDate: ISODate | null };
export function simulateGoal(i: SimInput, today: ISODate) {
  const monthly = sum(i.monthly.map((m) => m.amount)), start = i.saved + i.oneTime;
  const projection = projectCompletion(start, i.target, monthly, today);
  const horizon = Math.min(120, Math.max(6, projection.months ?? 24));
  const points = Array.from({ length: horizon + 1 }, (_, n) => ({ date: addMonths(today, n), value: Math.min(i.target, start + monthly * n) }));
  const req = requiredRates(Math.max(0, i.target - start), today, i.targetDate);
  return { projection, monthly, points, requiredMonthly: req.monthly, onTime: i.targetDate && projection.date ? projection.date <= i.targetDate : null };
}
/**
 * Planned goal money for (today, end] that has not been contributed yet. This month's plan is reduced by what each
 * person has already put in; each later month that starts inside the window adds its full plan.
 */
export function unfundedSavings(data: FinanceData, today: ISODate, end: ISODate): number {
  const ms = monthStart(today);
  let extraMonths = 0;
  while (addMonths(ms, extraMonths + 1) <= end) extraMonths++;
  return sum(data.financial_goals.filter((g) => g.status === "active").flatMap((g) => {
    const v = goalView(data, g, today);
    const due = sum(v.plans.map((p) => {
      const done = sum(data.goal_contributions.filter((c) => c.goal_id === g.id && c.user_id === p.userId && c.contributed_on >= ms).map((c) => c.amount_cents));
      return Math.max(0, p.monthly - Math.max(0, done)) + p.monthly * extraMonths;
    }));
    return [Math.min(due, v.remaining)];
  }));
}
