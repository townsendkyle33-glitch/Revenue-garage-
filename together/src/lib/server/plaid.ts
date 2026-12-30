import "server-only";
import { PlaidClient, PlaidError, type Plaid } from "plaid";
import { decodeProtectedHeader, importJWK, jwtVerify, type JWK } from "jose";
import { dollarsToCents } from "../money";
import type { AccountType, IncomeType, TxnKind } from "../types";
import { sha256, safeEqual } from "./crypto";
import { env } from "./env";
import { fail } from "./route";

export function plaid() {
  const c = env.plaid();
  if (!c) throw fail(503, "plaid_not_configured", "Bank connections aren't set up yet. Manual accounts and CSV import work without them.");
  // The SDK's logger is off so that no token or balance can reach the host's logs.
  const api = new PlaidClient({ baseUrl: c.baseUrl, clientId: c.clientId, secret: c.secret, timeoutInSeconds: 30, maxRetries: 2, logging: { silent: true } });
  return { api, ...c };
}
/** Read-only by construction: Transactions is the only product ever requested. */
export const LINK_PRODUCTS = ["transactions"] satisfies Plaid.Products[];
export const LINK_COUNTRIES = ["US"] satisfies Plaid.CountryCode[];
/** Plaid's own error code, or null when the failure was not a Plaid response. */
export function plaidErrorCode(e: unknown): string | null {
  if (!(e instanceof PlaidError)) return null;
  return (e.body as { error_code?: string } | undefined)?.error_code ?? "BANK_UNREACHABLE";
}

export function mapAccount(a: Plaid.AccountBase) {
  const t = String(a.type), s = String(a.subtype ?? "");
  const type: AccountType = t === "depository" ? (s === "checking" || s === "prepaid" || s === "paypal" ? "checking" : "savings") : t === "credit" ? "credit" : t === "loan" ? "loan" : t === "investment" || t === "brokerage" ? "investment" : "other";
  return {
    provider_account_id: a.account_id, name: (a.name || a.official_name || "Account").slice(0, 80), mask: a.mask?.slice(-4) ?? null, type,
    current_balance_cents: a.balances.current == null ? (a.balances.available == null ? null : dollarsToCents(a.balances.available)) : dollarsToCents(a.balances.current),
    // For credit, "available" is unused credit, not money.
    available_balance_cents: type === "credit" || type === "loan" || a.balances.available == null ? null : dollarsToCents(a.balances.available),
    balance_as_of: a.balances.last_updated_datetime ?? new Date().toISOString(),
  };
}
const HINTS: [RegExp, string][] = [
  [/^RENT_AND_UTILITIES_RENT|^LOAN_PAYMENTS_MORTGAGE/, "Housing"], [/^RENT_AND_UTILITIES/, "Utilities"], [/^FOOD_AND_DRINK_GROCERIES/, "Groceries"], [/^FOOD_AND_DRINK/, "Restaurants"],
  [/^TRANSPORTATION_GAS/, "Fuel and charging"], [/^TRANSPORTATION/, "Transportation"], [/^LOAN_PAYMENTS_CAR/, "Car payments"], [/INSURANCE/, "Insurance"], [/^ENTERTAINMENT/, "Entertainment"],
  [/PET_SUPPLIES|VETERINARY/, "Pets"], [/^GENERAL_MERCHANDISE|^HOME_IMPROVEMENT/, "Shopping"], [/^PERSONAL_CARE_GYMS|^MEDICAL/, "Health and fitness"], [/^PERSONAL_CARE/, "Personal spending"], [/^TRAVEL/, "Travel"],
];
/** Plaid reports money out as positive; we store money in as positive. */
export function mapTransaction(t: Plaid.Transaction, accountType: AccountType) {
  const amount = -dollarsToCents(t.amount), p = t.personal_finance_category?.primary ?? "", d = t.personal_finance_category?.detailed ?? "";
  let kind: TxnKind = amount > 0 ? "refund" : "expense", income: IncomeType | null = null;
  if (/^LOAN_PAYMENTS_CREDIT_CARD/.test(d)) kind = "card_payment";
  else if (/^TRANSFER_(IN|OUT)_(ACCOUNT_TRANSFER|SAVINGS|INVESTMENT)/.test(d)) kind = "transfer";
  else if (amount > 0 && accountType !== "credit" && accountType !== "loan" && (p === "INCOME" || p === "TRANSFER_IN")) { kind = "income"; income = /WAGES|SALARY/.test(d) ? "salary" : /RENTAL/.test(d) ? "rental" : "other"; }
  else if (amount > 0 && (accountType === "credit" || accountType === "loan") && /payment/i.test(t.name)) kind = "card_payment";
  return {
    provider_transaction_id: t.transaction_id, provider_pending_id: t.pending_transaction_id, provider_account_id: t.account_id, date: t.date, status: t.pending ? "pending" : "posted", amount_cents: amount,
    merchant: (t.merchant_name || t.name || "Unknown").slice(0, 200), description: t.name?.slice(0, 500) ?? null, category_hint: kind === "expense" || kind === "refund" ? HINTS.find(([r]) => r.test(d))?.[1] ?? null : null, kind, income_type: income,
  };
}

const keyCache = new Map<string, { jwk: JWK; until: number }>();
/** Plaid-Verification: an ES256 JWT, under 5 minutes old, whose claim is the SHA-256 of the exact body bytes. */
export async function verifyWebhook(body: string, header: string | null, fetchKey?: (kid: string) => Promise<JWK & { expired_at?: number | null }>) {
  if (!header) return false;
  try {
    const h = decodeProtectedHeader(header);
    if (h.alg !== "ES256" || !h.kid) return false;
    let k = keyCache.get(h.kid);
    if (!k || k.until < Date.now()) {
      const get = fetchKey ?? (async (kid: string) => (await plaid().api.webhook.getVerificationKey({ key_id: kid })).key as unknown as JWK & { expired_at?: number | null });
      const jwk = await get(h.kid);
      if (jwk.expired_at) return false;
      k = { jwk: { kty: jwk.kty, crv: jwk.crv, x: jwk.x, y: jwk.y }, until: Date.now() + 3_600_000 };
      keyCache.set(h.kid, k);
    }
    const { payload } = await jwtVerify(header, await importJWK(k.jwk, "ES256"), { algorithms: ["ES256"], maxTokenAge: "5 min" });
    return typeof payload.request_body_sha256 === "string" && safeEqual(payload.request_body_sha256, sha256(body));
  } catch { return false; }
}
