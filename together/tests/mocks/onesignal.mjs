// MOCK of OneSignal's "create message" endpoint. Passing against this proves our requests and retries, not real delivery to a phone.
import { createServer } from "node:http";
export function startOneSignalMock(port = 0) {
  const state = { requests: [], delivered: new Map(), next: [], unsubscribed: new Set() };
  const server = createServer(async (req, res) => {
    let raw = ""; for await (const c of req) raw += c;
    const send = (o, s = 200, h = {}) => { res.writeHead(s, { "Content-Type": "application/json", ...h }); res.end(JSON.stringify(o)); };
    if (req.method !== "POST" || req.url !== "/notifications") return send({ errors: ["not found"] }, 404);
    if (!/^Key .+/.test(req.headers.authorization ?? "")) return send({ errors: ["bad key"] }, 401);
    const b = JSON.parse(raw); state.requests.push(b);
    const n = state.next.shift();
    if (n === "drop") { if (!state.delivered.has(b.idempotency_key)) state.delivered.set(b.idempotency_key, b); return res.destroy(); } // sent, but the reply is lost
    if (n) return send({ errors: ["mock"] }, n);
    if (state.unsubscribed.has(b.include_aliases.external_id[0])) return send({ id: "", errors: ["All included players are not subscribed"] });
    if (!state.delivered.has(b.idempotency_key)) state.delivered.set(b.idempotency_key, b);
    send({ id: "msg-" + b.idempotency_key });
  });
  return new Promise((ok) => server.listen(port, "127.0.0.1", () => ok({ url: `http://127.0.0.1:${server.address().port}`, state, close: () => server.close() })));
}
if (process.argv[1] === import.meta.filename) startOneSignalMock(Number(process.argv[2] ?? 8556)).then((m) => console.log("MOCK OneSignal on", m.url));
