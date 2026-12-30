import { describe, expect, it } from "vitest";
import { dollarsToCents, money, mulDiv, parseMoney, splitByBp, sum } from "@/lib/money";
import { addMonths, diffDays, isISODate, todayIn } from "@/lib/dates";
import { annualCents, datesBetween, monthlyCents, nextDate } from "@/lib/engine";
import type { Schedule } from "@/lib/types";

describe("money", () => {
  it("parses text without floating point", () => {
    expect(parseMoney("$1,234.56")).toBe(123456); expect(parseMoney("0.1")).toBe(10); expect(parseMoney("(45.10)")).toBe(-4510);
    expect(parseMoney("-3")).toBe(-300); expect(parseMoney(".5")).toBe(50); expect(parseMoney("1.10000")).toBe(110);
    for (const bad of ["", "abc", "1.234", "1.2.3", "--5", ".", "1e5"]) expect(parseMoney(bad), bad).toBeNull();
  });
  it("converts bank decimals that floats mangle", () => { expect(dollarsToCents(1.005)).toBe(101); expect(dollarsToCents(4.35)).toBe(435); expect(dollarsToCents(1.1 + 2.2)).toBe(330); expect(dollarsToCents(-89.4)).toBe(-8940); });
  it("rounds half away from zero on both sides", () => { expect(mulDiv(5, 1, 2)).toBe(3); expect(mulDiv(-5, 1, 2)).toBe(-3); expect(mulDiv(9_000_000_000_00, 649, 120000)).toBe(4867500000); });
  it("splits without losing a cent", () => { const p = splitByBp(10001, [3333, 3333, 3334]); expect(sum(p)).toBe(10001); expect(sum(splitByBp(99999, [2500, 1500]))).toBe(40000); });
  it("formats", () => { expect(money(214100)).toBe("$2,141"); expect(money(2499)).toBe("$24.99"); expect(money(-500)).toBe("-$5"); expect(money(-0)).toBe("$0"); });
});
const s = (o: Partial<Schedule>): Schedule => ({ frequency: "monthly", interval_count: 1, interval_unit: "month", anchor_date: "2027-01-31", end_date: null, ...o });
describe("dates and schedules", () => {
  it("clamps month ends and returns to the anchor day", () => {
    expect(datesBetween(s({}), "2027-01-01", "2027-05-31")).toEqual(["2027-01-31", "2027-02-28", "2027-03-31", "2027-04-30", "2027-05-31"]);
    expect(addMonths("2028-01-31", 1)).toBe("2028-02-29");
  });
  it("is unaffected by daylight saving", () => { expect(diffDays("2027-03-13", "2027-03-15")).toBe(2); expect(datesBetween(s({ frequency: "biweekly", anchor_date: "2027-03-05" }), "2027-03-01", "2027-04-10")).toEqual(["2027-03-05", "2027-03-19", "2027-04-02"]); });
  it("covers every frequency", () => {
    expect(datesBetween(s({ frequency: "once", anchor_date: "2027-02-10" }), "2027-01-01", "2027-12-31")).toEqual(["2027-02-10"]);
    expect(datesBetween(s({ frequency: "quarterly", anchor_date: "2026-11-15" }), "2027-01-01", "2027-06-30")).toEqual(["2027-02-15", "2027-05-15"]);
    expect(datesBetween(s({ frequency: "annual", anchor_date: "2024-02-29" }), "2027-01-01", "2028-12-31")).toEqual(["2027-02-28", "2028-02-29"]);
    expect(datesBetween(s({ frequency: "custom", interval_count: 10, interval_unit: "day", anchor_date: "2027-01-01" }), "2027-01-05", "2027-02-01")).toEqual(["2027-01-11", "2027-01-21", "2027-01-31"]);
    expect(datesBetween(s({ frequency: "weekly", anchor_date: "2027-01-01", end_date: "2027-01-15" }), "2027-01-01", "2027-03-01")).toHaveLength(3);
  });
  it("never starts before the anchor", () => { expect(datesBetween(s({ anchor_date: "2027-06-01" }), "2027-01-01", "2027-05-31")).toEqual([]); expect(nextDate(s({ anchor_date: "2028-06-01" }), "2027-01-01")).toBe("2028-06-01"); });
  it("annualizes", () => { expect(annualCents(214100, s({}))).toBe(2569200); expect(annualCents(1000, s({ frequency: "weekly" }))).toBe(52000); expect(monthlyCents(12000, s({ frequency: "annual" }))).toBe(1000); expect(monthlyCents(5000, s({ frequency: "once" }))).toBe(0); });
  it("uses the household's day, not UTC's", () => { const t = new Date("2027-01-01T03:00:00Z"); expect(todayIn("America/New_York", t)).toBe("2026-12-31"); expect(todayIn("UTC", t)).toBe("2027-01-01"); });
  it("validates dates", () => { expect(isISODate("2027-02-30")).toBe(false); expect(isISODate("2027-02-28")).toBe(true); });
});
