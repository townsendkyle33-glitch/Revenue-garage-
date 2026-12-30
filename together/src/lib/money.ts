/** Money is always integer cents. These are the only places cents and text meet. */
export type Cents = number;

const whole = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });
const exact = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });

/** "$1,234" when even, "$1,234.56" otherwise. */
export function money(c: Cents): string {
  const v = Object.is(c, -0) ? 0 : c;
  return v % 100 === 0 ? whole.format(v / 100) : exact.format(v / 100);
}
/** Rounded to whole dollars, for headline figures. */
export const moneyRound = (c: Cents) => whole.format(Math.round(c / 100) || 0);
export const moneyExact = (c: Cents) => exact.format((c || 0) / 100);
export const moneySigned = (c: Cents) => (c > 0 ? "+" : "") + money(c);

/** Parses user or CSV text to cents using string arithmetic. Returns null when it is not a money value. */
export function parseMoney(input: string): Cents | null {
  let s = input.trim().replace(/[$,\s]/g, "").replace(/\u2212/g, "-");
  let neg = false;
  if (/^\(.*\)$/.test(s)) { neg = true; s = s.slice(1, -1); }
  if (s.startsWith("-")) { neg = !neg; s = s.slice(1); } else if (s.startsWith("+")) s = s.slice(1);
  const m = /^(\d{0,12})(?:\.(\d{0,2})0*)?$/.exec(s);
  if (!m || (!m[1] && !m[2])) return null;
  const c = Number(m[1] || "0") * 100 + Number((m[2] ?? "").padEnd(2, "0"));
  return neg && c !== 0 ? -c : c;
}
export const centsToInput = (c: Cents | null | undefined) =>
  c == null ? "" : `${c < 0 ? "-" : ""}${Math.floor(Math.abs(c) / 100)}${Math.abs(c) % 100 ? "." + String(Math.abs(c) % 100).padStart(2, "0") : ""}`;

/** Converts a bank API's decimal dollars to cents without accumulating float error. */
export const dollarsToCents = (d: number): Cents => { const c = Math.round(Number((d * 100).toFixed(4))); return c === 0 ? 0 : c; };

/** cents * num / den, rounded half away from zero, exact for any safe-integer inputs. */
export function mulDiv(c: Cents, num: number, den: number): Cents {
  const n = BigInt(c) * BigInt(num), d = BigInt(den);
  const neg = n < 0n !== d < 0n;
  const a = n < 0n ? -n : n, b = d < 0n ? -d : d;
  const q = (a * 2n + b) / (b * 2n);
  return Number(neg ? -q : q);
}
/** Splits an amount by basis points so the parts always add back up to the whole (largest remainder). */
export function splitByBp(total: Cents, bps: number[]): Cents[] {
  const sumBp = bps.reduce((a, b) => a + b, 0);
  const target = mulDiv(total, sumBp, 10000);
  const parts = bps.map((bp) => Math.floor((total * bp) / 10000));
  let left = target - sum(parts);
  const order = bps.map((bp, i) => ({ i, r: (total * bp) % 10000 })).sort((a, b) => b.r - a.r);
  for (const { i } of order) { if (left <= 0) break; parts[i]++; left--; }
  return parts;
}
export const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
export const pct = (part: number, wholeAmt: number) => (wholeAmt > 0 ? (part / wholeAmt) * 100 : 0);
