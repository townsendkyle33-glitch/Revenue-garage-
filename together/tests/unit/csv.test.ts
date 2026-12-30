import { describe, expect, it } from "vitest";
import { guessMapping, guessOrder, parseCsv, parseDate, toCsv, toRows } from "@/lib/csv";
describe("csv", () => {
  it("reads quoted fields, embedded newlines and semicolons", () => { expect(parseCsv('\uFEFFa,b\r\n"x, ""y""","line\n2"\n')).toEqual([["a", "b"], ['x, "y"', "line\n2"]]); expect(parseCsv("a;b\n1;2")).toEqual([["a", "b"], ["1", "2"]]); });
  it("disarms formulas on export but keeps numbers", () => { expect(toCsv([["=HYPERLINK(1)", "-12.50", "+cmd", 'say "hi"']])).toBe(`'=HYPERLINK(1),-12.50,'+cmd,"say ""hi"""\r\n`); });
  it("reads common date styles and rejects impossible ones", () => { expect(parseDate("1/5/2027", "mdy")).toBe("2027-01-05"); expect(parseDate("25/01/27", "dmy")).toBe("2027-01-25"); expect(parseDate("2027-01-05T10:00", "mdy")).toBe("2027-01-05"); expect(parseDate("Jan 5, 2027", "mdy")).toBe("2027-01-05"); expect(parseDate("2/30/2027", "mdy")).toBeNull(); expect(guessOrder(["01/02/2027", "25/02/2027"])).toBe("dmy"); });
  it("handles debit and credit columns, repeats, and unreadable rows", async () => {
    const [h, ...b] = parseCsv("Date,Description,Debit,Credit\n1/5/2027,Cafe,4.50,\n1/5/2027,Cafe,4.50,\n1/6/2027,Payroll,,\"1,000.00\"\nTotal,,,\n"); const r = await toRows(b, guessMapping(h), "mdy", false, "acct", false);
    expect(r.bad).toBe(1); expect(r.rows.map((x) => x.amount_cents)).toEqual([-450, -450, 100000]); expect(new Set(r.rows.map((x) => x.import_hash)).size).toBe(3); expect(r.rows[2].kind).toBe("income");
    expect((await toRows(b, guessMapping(h), "mdy", false, "acct", false)).rows[1].import_hash).toBe(r.rows[1].import_hash);
  });
  it("treats money into a card as a payment or refund, never income", async () => { const r = await toRows([["1/5/2027", "PAYMENT THANK YOU", "50"], ["1/5/2027", "Store", "9"]], { date: 0, merchant: 1, amount: 2, debit: -1, credit: -1, description: -1 }, "mdy", false, "c", true); expect(r.rows.map((x) => x.kind)).toEqual(["card_payment", "refund"]); });
});
