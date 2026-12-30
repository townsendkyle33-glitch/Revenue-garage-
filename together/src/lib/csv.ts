import { isISODate, type ISODate } from "./dates";
import { parseMoney } from "./money";

/** RFC 4180 parsing: quoted fields, doubled quotes, line breaks inside quotes, and a leading BOM. */
export function parseCsv(text: string): string[][] {
  const s = text.replace(/^\uFEFF/, ""), first = s.slice(0, s.indexOf("\n") + 1 || undefined), sep = (first.match(/;/g)?.length ?? 0) > (first.match(/,/g)?.length ?? 0) ? ";" : first.includes("\t") && !first.includes(",") ? "\t" : ",";
  const rows: string[][] = []; let row: string[] = [], cell = "", q = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (q) { if (c === '"') { if (s[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += c; }
    else if (c === '"') q = true; else if (c === sep) { row.push(cell); cell = ""; } else if (c === "\n") { row.push(cell); rows.push(row); row = []; cell = ""; } else if (c !== "\r") cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows.map((r) => r.map((x) => x.trim())).filter((r) => r.some(Boolean));
}
/** Quotes when needed, and disarms text a spreadsheet would run as a formula. Plain numbers are left alone. */
export function toCsv(rows: (string | number | null | undefined)[][]): string {
  return rows.map((r) => r.map((v) => { let s = v == null ? "" : String(v); if (/^[=+\-@\t\r]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s)) s = "'" + s; return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; }).join(",")).join("\r\n") + "\r\n";
}
export type Mapping = { date: number; merchant: number; amount: number; debit: number; credit: number; description: number };
export function guessMapping(header: string[]): Mapping {
  const find = (...rs: RegExp[]) => { for (const r of rs) { const i = header.findIndex((h) => r.test(h)); if (i >= 0) return i; } return -1; };
  return { date: find(/^(transaction |posted |posting )?date$/i, /date/i), merchant: find(/^(merchant|payee|name)$/i, /description|details|memo/i), amount: find(/^amount/i, /amount/i), debit: find(/debit|withdrawal|money out/i), credit: find(/credit|deposit|money in/i), description: find(/memo|note|details/i) };
}
export type DateOrder = "mdy" | "dmy";
export function parseDate(s: string, order: DateOrder): ISODate | null {
  let m = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/.exec(s), y: string, mo: string, d: string;
  if (m) [, y, mo, d] = m; else { m = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})/.exec(s); if (!m) { const t = Date.parse(`${s} UTC`); return /[a-z]{3}/i.test(s) && !Number.isNaN(t) ? new Date(t).toISOString().slice(0, 10) : null; } y = m[3].length === 2 ? "20" + m[3] : m[3]; [mo, d] = order === "mdy" ? [m[1], m[2]] : [m[2], m[1]]; }
  const iso = `${y}-${mo.padStart(2, "0")}-${d.padStart(2, "0")}`; return isISODate(iso) ? iso : null;
}
/** Day-first only when a value could not be a month. */
export const guessOrder = (values: string[]): DateOrder => (values.some((v) => { const m = /^(\d{1,2})[-/.](\d{1,2})[-/.]\d{2,4}/.exec(v); return m && +m[1] > 12; }) ? "dmy" : "mdy");
export type ImportRow = { date: ISODate; amount_cents: number; merchant: string; description: string | null; kind: string; income_type: string | null; import_hash: string };
/** Rows ready to import, plus the ones that couldn't be read. The hash covers repeats inside one file, so two identical coffees both survive. */
export async function toRows(body: string[][], m: Mapping, order: DateOrder, flip: boolean, accountId: string, isCard: boolean): Promise<{ rows: ImportRow[]; bad: number }> {
  const seen = new Map<string, number>(), rows: ImportRow[] = []; let bad = 0;
  for (const r of body) {
    const date = parseDate(r[m.date] ?? "", order), merchant = (r[m.merchant] || "Unknown").replace(/\s+/g, " ").slice(0, 200);
    let c = m.amount >= 0 ? parseMoney(r[m.amount] ?? "") : null;
    if (c === null && (m.debit >= 0 || m.credit >= 0)) { const out = m.debit >= 0 ? parseMoney(r[m.debit] || "0") : 0, inn = m.credit >= 0 ? parseMoney(r[m.credit] || "0") : 0; c = out === null || inn === null || (!out && !inn) ? null : Math.abs(inn) - Math.abs(out); } else if (c !== null && flip) c = -c;
    if (!date || !c) { bad++; continue; }
    const k = `${accountId}|${date}|${c}|${merchant.toLowerCase()}`, n = (seen.get(k) ?? 0) + 1; seen.set(k, n);
    const h = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`${k}|${n}`)), pay = /payment|thank you/i.test(merchant);
    rows.push({ date, amount_cents: c, merchant, description: m.description >= 0 && m.description !== m.merchant ? r[m.description] || null : null, kind: c < 0 ? "expense" : isCard ? (pay ? "card_payment" : "refund") : "income", income_type: c > 0 && !isCard ? "other" : null, import_hash: Array.from(new Uint8Array(h), (b) => b.toString(16).padStart(2, "0")).join("") });
  }
  return { rows, bad };
}
export function download(name: string, text: string, type = "text/csv") { const a = document.createElement("a"), u = URL.createObjectURL(new Blob([type === "text/csv" ? "\uFEFF" + text : text], { type: `${type};charset=utf-8` })); a.href = u; a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(u), 1000); }
