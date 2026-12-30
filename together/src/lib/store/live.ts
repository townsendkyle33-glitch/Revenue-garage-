import type { RealtimeChannel, SupabaseClient } from "@supabase/supabase-js";
import { todayIn } from "../dates";
import { browserClient } from "../supabase/client";
import { fetchTable, SOFT } from "../tables";
import { emptyData, keyOf, PRIMARY_KEYS, TABLES, type FinanceData, type TableName, type Tables } from "../types";
import { AFFECTS, clashes, StoreError, toStoreError, type Patch, type Rpc, type Snapshot, type Store, type UpdateResult } from "./types";

type AnyRow = Record<string, unknown>;
export class LiveStore implements Store {
  readonly mode = "live" as const;
  userId = "";
  private db: SupabaseClient = browserClient();
  private snap: Snapshot = { status: "loading", data: emptyData(), today: todayIn("UTC"), online: true, connected: false, loadedAt: null };
  private subs = new Set<() => void>();
  private channel?: RealtimeChannel; private cleanup: (() => void)[] = []; private stopped = false;
  private reload?: ReturnType<typeof setTimeout>; private flush?: ReturnType<typeof setTimeout>; private loading?: Promise<void>; private again = false;
  private urls = new Map<string, { url: string; until: number }>();

  snapshot = () => this.snap;
  subscribe = (fn: () => void) => { this.subs.add(fn); return () => { this.subs.delete(fn); }; };
  private set(p: Partial<Snapshot>) { this.snap = { ...this.snap, ...p }; this.subs.forEach((f) => f()); }

  async start() {
    this.stopped = false;
    const { data: { user } } = await this.db.auth.getUser();
    if (this.stopped) return;
    if (!user) return this.set(navigator.onLine ? { status: "signed_out" } : { status: "error", online: false, message: "You're offline. Connect to see current figures." });
    this.userId = user.id;
    const { data: aal } = await this.db.auth.mfa.getAuthenticatorAssuranceLevel();
    if (aal?.nextLevel === "aal2" && aal.currentLevel !== "aal2") return this.set({ status: "needs_mfa" });
    this.listen();
    await this.refresh();
  }
  stop() { this.stopped = true; this.cleanup.forEach((f) => f()); this.cleanup = []; clearTimeout(this.reload); clearTimeout(this.flush); if (this.channel) void this.db.removeChannel(this.channel); this.channel = undefined; }

  private listen() {
    const on = (t: EventTarget, e: string, f: () => void) => { t.addEventListener(e, f); this.cleanup.push(() => t.removeEventListener(e, f)); };
    this.set({ online: navigator.onLine });
    on(window, "online", () => { this.set({ online: true }); void this.refresh(); });
    on(window, "offline", () => this.set({ online: false, connected: false }));
    // Phones suspend sockets in the background, so coming back always re-reads.
    let hidden = 0;
    on(document, "visibilitychange", () => { if (document.hidden) hidden = Date.now(); else if (Date.now() - hidden > 20_000) void this.refresh(); });
    const { data } = this.db.auth.onAuthStateChange((e) => { if (e === "SIGNED_OUT") this.set({ status: "signed_out", data: emptyData() }); });
    this.cleanup.push(() => data.subscription.unsubscribe());
    let joined = false;
    this.channel = this.db.channel(`household:${this.userId}`).on("postgres_changes", { event: "*", schema: "public" }, (p) => {
      const t = p.table as TableName;
      if (!TABLES.includes(t)) return;
      if (p.eventType === "DELETE") this.drop(t, p.old as AnyRow); else this.apply(t, p.new as AnyRow);
      // Sharing an account changes which other rows we may see, which no single event can carry.
      if (t === "households" || t === "household_members") this.soon();
    }).subscribe((s) => {
      this.set({ connected: s === "SUBSCRIBED" });
      if (s === "SUBSCRIBED") { if (joined) void this.refresh(); joined = true; }
    });
  }
  private soon() { clearTimeout(this.reload); this.reload = setTimeout(() => void this.refresh(), 400); }

  async refresh() {
    if (this.loading) { this.again = true; return this.loading; }
    this.loading = this.read().finally(() => { this.loading = undefined; if (this.again) { this.again = false; void this.refresh(); } });
    return this.loading;
  }
  private async read() {
    try {
      const hh = await this.db.from("households").select("*").maybeSingle();
      if (hh.error) throw hh.error;
      if (!hh.data) return this.set({ status: "no_household" });
      const today = todayIn(hh.data.timezone), data = emptyData();
      data.households = [hh.data];
      await Promise.all(TABLES.filter((t) => t !== "households").map(async (t) => { (data[t] as unknown[]) = await fetchTable(this.db, t, today); }));
      if (!this.stopped) this.set({ status: "ready", data, today, loadedAt: Date.now(), online: true, message: undefined });
    } catch (e) {
      const m = toStoreError(e).message, offline = !navigator.onLine;
      this.set(this.snap.status === "ready" ? { online: !offline } : { status: "error", online: !offline, message: offline ? "You're offline. Connect to see current figures." : /offline/.test(m) ? "We can't reach the server right now." : "Your household couldn't be loaded. Try again." });
    }
  }
  private apply(t: TableName, row: AnyRow) {
    if (SOFT.has(t) && row.deleted_at) return this.drop(t, row);
    const list = this.snap.data[t] as unknown as AnyRow[], k = keyOf(t, row), i = list.findIndex((r) => keyOf(t, r) === k);
    if (i >= 0 && typeof row.version === "number" && (list[i].version as number) > row.version) return; // an older echo
    const newest = t === "notifications" || t === "audit_logs";
    this.replace(t, i >= 0 ? list.with(i, row) : newest ? [row, ...list] : [...list, row]);
  }
  private drop(t: TableName, row: AnyRow) { const k = keyOf(t, row), list = this.snap.data[t] as unknown as AnyRow[]; if (list.some((r) => keyOf(t, r) === k)) this.replace(t, list.filter((r) => keyOf(t, r) !== k)); }
  private replace(t: TableName, rows: unknown[]) { this.set({ data: { ...this.snap.data, [t]: rows } as FinanceData, loadedAt: Date.now() }); }

  private online() { if (!navigator.onLine) throw new StoreError("You're offline, so this wasn't saved. Try again when you're connected.", "offline"); }
  /** Re-reads what the database changed on its own, then lets the server tell the other partner. */
  private async settle(key: TableName | Rpc) {
    await Promise.all((AFFECTS[key] ?? []).map(async (t) => { try { this.replace(t, await fetchTable(this.db, t, this.snap.today)); } catch { this.soon(); } }));
    clearTimeout(this.flush);
    this.flush = setTimeout(() => { void fetch("/api/push/flush", { method: "POST", body: "{}" }).catch(() => {}); }, 2500);
  }
  async insert<T extends TableName>(t: T, row: Patch<T>): Promise<Tables[T]> {
    this.online();
    const r = await this.db.from(t).insert(row as never).select().single();
    if (r.error) throw toStoreError(r.error);
    this.apply(t, r.data); await this.settle(t);
    return r.data as Tables[T];
  }
  async update<T extends TableName>(t: T, row: Tables[T], patch: Patch<T>): Promise<UpdateResult<T>> {
    this.online();
    let base = row as AnyRow;
    for (let i = 0; i < 4; i++) {
      let q = this.db.from(t).update(patch as never);
      for (const k of PRIMARY_KEYS[t] ?? ["id"]) q = q.eq(k, base[k] as string);
      if (typeof base.version === "number") q = q.eq("version", base.version);
      const r = await q.select();
      if (r.error) throw toStoreError(r.error);
      if (r.data.length) { this.apply(t, r.data[0]); await this.settle(t); return { row: r.data[0] as Tables[T] }; }
      let g = this.db.from(t).select("*");
      for (const k of PRIMARY_KEYS[t] ?? ["id"]) g = g.eq(k, base[k] as string);
      const cur = await g.maybeSingle();
      if (cur.error) throw toStoreError(cur.error);
      if (!cur.data || cur.data.deleted_at) { this.drop(t, base); throw new StoreError("This was removed on another device.", "removed"); }
      this.apply(t, cur.data);
      if (clashes(row, cur.data, patch).length) return { conflict: cur.data as Tables[T] };
      base = cur.data;
    }
    throw new StoreError("This is being edited on another device. Try again in a moment.", "busy");
  }
  async upsert<T extends TableName>(t: T, row: Patch<T>) {
    this.online();
    const r = await this.db.from(t).upsert(row as never, { onConflict: (PRIMARY_KEYS[t] ?? ["id"]).join(",") }).select().single();
    if (r.error) throw toStoreError(r.error);
    this.apply(t, r.data);
  }
  private async mark<T extends TableName>(t: T, row: Tables[T], deleted_at: string | null) {
    this.online();
    const r = await this.db.from(t).update({ deleted_at }).eq("id", (row as { id: string }).id).select().single();
    if (r.error) throw toStoreError(r.error);
    this.apply(t, r.data); await this.settle(t);
  }
  remove = <T extends TableName>(t: T, row: Tables[T]) => this.mark(t, row, new Date().toISOString());
  restore = <T extends TableName>(t: T, row: Tables[T]) => this.mark(t, row, null);
  async erase(t: "goal_plans" | "income_allocations", match: Record<string, string>) {
    this.online();
    const r = await this.db.from(t).delete().match(match).select();
    if (r.error) throw toStoreError(r.error);
    r.data.forEach((x) => this.drop(t, x));
  }
  async rpc<R>(name: Rpc, args: Record<string, unknown>): Promise<R> {
    this.online();
    const r = await this.db.rpc(name, args);
    if (r.error) throw toStoreError(r.error);
    await this.settle(name);
    return r.data as R;
  }
  async upload(dir: "avatars" | "goals" | "receipts", file: File) {
    this.online();
    const ext = ({ "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "application/pdf": "pdf" } as Record<string, string>)[file.type];
    if (!ext || (ext === "pdf" && dir !== "receipts")) throw new StoreError("Use a JPG, PNG or WebP image.", "type");
    if (file.size > 5 * 1024 * 1024) throw new StoreError("That file is over 5 MB. Choose a smaller one.", "size");
    const path = `${this.snap.data.households[0].id}/${dir}/${crypto.randomUUID()}.${ext}`;
    const r = await this.db.storage.from("household-files").upload(path, file, { contentType: file.type, cacheControl: "3600" });
    if (r.error) throw new StoreError("The file didn't upload. Try again.", "upload");
    return path;
  }
  async fileUrl(path: string) {
    const hit = this.urls.get(path);
    if (hit && hit.until > Date.now()) return hit.url;
    const r = await this.db.storage.from("household-files").createSignedUrl(path, 3600);
    if (r.error) return null;
    this.urls.set(path, { url: r.data.signedUrl, until: Date.now() + 50 * 60_000 });
    return r.data.signedUrl;
  }
}
