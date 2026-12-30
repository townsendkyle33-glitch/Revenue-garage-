// MOCK of the Plaid endpoints this app calls. It follows the request/response shapes in the official SDK types.
// It is not Plaid Sandbox: passing against this proves our code, not our Plaid account.
import { createServer } from "node:http";
import { createHash, generateKeyPairSync, createSign, randomUUID } from "node:crypto";

export function startPlaidMock(port = 0) {
  const { publicKey, privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const jwk = { ...publicKey.export({ format: "jwk" }), alg: "ES256", kid: "mock-key-" + randomUUID(), use: "sig", created_at: 0, expired_at: null };
  const state = { items: new Map(), calls: [], failNext: null };
  const acct = (id, name, type, subtype, current, available, mask) => ({ account_id: id, name, official_name: name, mask, type, subtype, balances: { current, available, limit: null, iso_currency_code: "USD", unofficial_currency_code: null } });
  const txn = (o) => ({ iso_currency_code: "USD", pending: false, pending_transaction_id: null, merchant_name: null, authorized_date: null, personal_finance_category: null, ...o });
  const pfc = (detailed, primary = detailed.split("_").slice(0, 1)[0]) => ({ primary, detailed, confidence_level: "HIGH" });
  function newItem() {
    const n = state.items.size + 1, p = `${jwk.kid.slice(-6)}-${n}`, day = (k) => new Date(Date.now() - k * 86400000).toISOString().slice(0, 10);
    const item = {
      id: `item-${p}`, token: `access-sandbox-${p}`, error: null, removed: false,
      accounts: [acct(`chk-${p}`, "Plaid Checking", "depository", "checking", 2110.55, 2010.55, "0000"), acct(`sav-${p}`, "Plaid Saving", "depository", "savings", 8200, 8200, "1111"), acct(`cc-${p}`, "Plaid Credit Card", "credit", "credit card", 410, 2000, "3333")],
      updates: [{ added: [
        txn({ transaction_id: `t1-${p}`, account_id: `chk-${p}`, amount: -3200, date: day(6), name: "ACME PAYROLL", personal_finance_category: pfc("INCOME_WAGES", "INCOME") }),
        txn({ transaction_id: `t2-${p}`, account_id: `cc-${p}`, amount: 89.4, date: day(5), name: "WHOLE FOODS 1023", merchant_name: "Whole Foods", personal_finance_category: pfc("FOOD_AND_DRINK_GROCERIES", "FOOD_AND_DRINK") }),
        txn({ transaction_id: `t3-${p}`, account_id: `chk-${p}`, amount: 410, date: day(3), name: "CREDIT CARD PAYMENT", personal_finance_category: pfc("LOAN_PAYMENTS_CREDIT_CARD_PAYMENT", "LOAN_PAYMENTS") }),
        txn({ transaction_id: `t4-${p}`, account_id: `cc-${p}`, amount: -410, date: day(2), name: "PAYMENT THANK YOU" }),
        txn({ transaction_id: `t5-${p}`, account_id: `chk-${p}`, amount: 500, date: day(4), name: "Online Transfer to Savings", personal_finance_category: pfc("TRANSFER_OUT_ACCOUNT_TRANSFER", "TRANSFER_OUT") }),
        txn({ transaction_id: `t6-${p}`, account_id: `sav-${p}`, amount: -500, date: day(4), name: "Online Transfer from Checking", personal_finance_category: pfc("TRANSFER_IN_ACCOUNT_TRANSFER", "TRANSFER_IN") }),
        txn({ transaction_id: `p1-${p}`, account_id: `cc-${p}`, amount: 40, date: day(1), name: "BISTRO", merchant_name: "Bistro", pending: true, personal_finance_category: pfc("FOOD_AND_DRINK_RESTAURANT", "FOOD_AND_DRINK") }),
      ], modified: [], removed: [] }],
    };
    state.items.set(item.token, item);
    return item;
  }
  const server = createServer(async (req, res) => {
    let raw = ""; for await (const c of req) raw += c;
    const b = raw ? JSON.parse(raw) : {}, path = req.url;
    state.calls.push({ path, body: b, clientId: req.headers["plaid-client-id"], secret: req.headers["plaid-secret"] });
    const send = (o, s = 200) => { res.writeHead(s, { "Content-Type": "application/json" }); res.end(JSON.stringify({ request_id: randomUUID().slice(0, 15), ...o })); };
    const err = (code, type = "ITEM_ERROR", s = 400) => send({ error_type: type, error_code: code, error_message: code, display_message: null }, s);
    if (!req.headers["plaid-client-id"] || !req.headers["plaid-secret"]) return err("INVALID_API_KEYS", "INVALID_INPUT");
    if (path === "/link/token/create") return send({ link_token: "link-sandbox-" + randomUUID(), expiration: new Date(Date.now() + 14400000).toISOString() });
    if (path === "/item/public_token/exchange") { const i = newItem(); return send({ access_token: i.token, item_id: i.id }); }
    if (path === "/webhook_verification_key/get") return send({ key: jwk });
    const item = state.items.get(b.access_token);
    if (!item || item.removed) return err("INVALID_ACCESS_TOKEN", "INVALID_INPUT");
    if (path === "/item/remove") { item.removed = true; return send({}); }
    if (item.error) return err(item.error);
    if (path === "/accounts/get") return send({ accounts: item.accounts, item: { item_id: item.id } });
    if (path === "/transactions/sync") {
      if (state.failNext) { const c = state.failNext; state.failNext = null; return err(c, "TRANSACTIONS_ERROR"); }
      const at = b.cursor ? Number(b.cursor.split(":")[1]) : 0, u = item.updates[at];
      return send({ accounts: item.accounts, added: u?.added ?? [], modified: u?.modified ?? [], removed: u?.removed ?? [], next_cursor: `cur:${u ? at + 1 : at}`, has_more: at + 1 < item.updates.length, transactions_update_status: "HISTORICAL_UPDATE_COMPLETE" });
    }
    return err("UNKNOWN_FIELDS", "INVALID_REQUEST", 404);
  });
  const b64 = (o) => Buffer.from(typeof o === "string" ? o : JSON.stringify(o)).toString("base64url");
  function signWebhook(body, { iat = Math.floor(Date.now() / 1000), alg = "ES256" } = {}) {
    const input = `${b64({ alg, kid: jwk.kid, typ: "JWT" })}.${b64({ iat, request_body_sha256: createHash("sha256").update(body).digest("hex") })}`;
    return `${input}.${createSign("SHA256").update(input).sign({ key: privateKey, dsaEncoding: "ieee-p1363" }).toString("base64url")}`;
  }
  return new Promise((ok) => server.listen(port, "127.0.0.1", () => ok({ url: `http://127.0.0.1:${server.address().port}`, state, txn, pfc, signWebhook, close: () => server.close() })));
}
if (process.argv[1] === import.meta.filename) startPlaidMock(Number(process.argv[2] ?? 8555)).then((m) => console.log("MOCK Plaid on", m.url));
