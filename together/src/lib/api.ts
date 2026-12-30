import { StoreError } from "./store/types";
/** Calls one of our own server routes and turns its error into a message fit to show. */
export async function api<T = unknown>(path: string, body: object = {}, method = "POST"): Promise<T> {
  let r: Response;
  try { r = await fetch(path, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }); } catch { throw new StoreError("We couldn't reach the server. Check your connection and try again.", "offline"); }
  const j = (await r.json().catch(() => null)) as { error?: { code: string; message: string } } | null;
  if (!r.ok) throw new StoreError(j?.error?.message ?? "Something went wrong. Try again in a moment.", j?.error?.code ?? "error");
  return j as T;
}
