"use client";
import { useState, type ReactNode } from "react";
import { centsToInput, parseMoney } from "@/lib/money";
import type { TableName, Tables } from "@/lib/types";
import { StoreError, toStoreError, type Patch } from "@/lib/store/types";
import { useApp } from "./app-context";
import { Button, cx, field, Field, MoneyInput, Sheet, Toggle } from "./ui";

export type Values = Record<string, unknown>;
export type FieldDef = { k: string; label: string; type?: "text" | "money" | "date" | "select" | "toggle" | "number" | "textarea" | "percent" | "icon" | "tags" | "days"; options?: [string, string][]; none?: string; hint?: ReactNode; when?: (v: Values) => boolean; required?: boolean; half?: boolean; placeholder?: string; signed?: boolean; min?: number; max?: number };
const ICONS = "🏠🛒⚡🚗✈️🏖️🎓💍👶🐾💻📷🎸🏋️🩺🎁🛟🏡🛋️🚲💼📈🍽️☕🎬🛍️💡🔧🌱✨💰🎯".match(/\p{Extended_Pictographic}\uFE0F?/gu)!;

const toText = (d: FieldDef, v: unknown) => (d.type === "money" || d.type === "percent" ? centsToInput(v as number | null) : d.type === "tags" || d.type === "days" ? ((v as unknown[]) ?? []).join(", ") : d.type === "toggle" ? !!v : v == null ? "" : String(v));
/** Text to stored value. Returns an error message when the text isn't usable. */
function parse(d: FieldDef, raw: unknown): { v?: unknown; e?: string } {
  if (d.type === "toggle") return { v: raw };
  const s = String(raw ?? "").trim();
  if (!s) return d.required ? { e: d.type === "select" ? "Choose one." : `Enter ${/^[aeiou]/i.test(d.label) ? "an" : "a"} ${d.label.toLowerCase()}.` } : { v: d.type === "tags" ? [] : null };
  switch (d.type) {
    case "money": case "percent": { const c = parseMoney(s.replace("%", "")); return c === null ? { e: d.type === "money" ? "Enter an amount like 120 or 120.50." : "Enter a percentage like 5.49." } : c < 0 && !d.signed ? { e: "Enter a positive amount." } : d.required && c === 0 && !d.signed && d.min !== 0 ? { e: "Enter an amount above zero." } : { v: c }; }
    case "number": { const n = Number(s); return !Number.isInteger(n) || n < (d.min ?? 0) || n > (d.max ?? 1e6) ? { e: `Enter a whole number${d.max ? ` from ${d.min ?? 0} to ${d.max}` : ""}.` } : { v: n }; }
    case "tags": return { v: [...new Set(s.split(",").map((x) => x.trim()).filter(Boolean))].slice(0, 12) };
    case "days": { const n = s.split(",").map((x) => Number(x.trim())); return n.some((x) => !Number.isInteger(x) || x < 0 || x > 60) ? { e: "Use numbers from 0 to 60, like 7, 3, 1." } : { v: [...new Set(n)].sort((a, b) => b - a) }; }
    default: return { v: s };
  }
}
export function useForm(defs: FieldDef[], start: Values) {
  const [v, setV] = useState<Values>(() => Object.fromEntries(defs.map((d) => [d.k, toText(d, start[d.k])]))), [errors, setErrors] = useState<Record<string, string>>({});
  const typed = Object.fromEntries(defs.map((d) => [d.k, parse(d, v[d.k]).v]));
  const set = (k: string, x: unknown) => { setV((o) => ({ ...o, [k]: x })); setErrors((e) => { const { [k]: _, ...r } = e; void _; return r; }); };
  const submit = () => { const e: Record<string, string> = {}, out: Values = {}; for (const d of defs) { if (d.when && !d.when(typed)) continue; const r = parse(d, v[d.k]); if (r.e) e[d.k] = r.e; else out[d.k] = r.v; } setErrors(e); return Object.keys(e).length ? null : out; };
  const ui = <div className="grid grid-cols-2 gap-x-3 gap-y-4">{defs.filter((d) => !d.when || d.when(typed)).map((d) => <div key={d.k} className={d.half ? "col-span-1 min-w-0" : "col-span-2 min-w-0"}>
    {d.type === "toggle" ? <Toggle label={d.label} hint={d.hint} checked={!!v[d.k]} onChange={(x) => set(d.k, x)} /> : <Field label={d.label} hint={d.hint} error={errors[d.k]}>{(p) =>
      d.type === "money" ? <MoneyInput {...p} value={v[d.k] as string} onChange={(x) => set(d.k, x)} placeholder={d.placeholder} />
      : d.type === "select" ? <select {...p} className={cx(field, "appearance-none")} value={v[d.k] as string} onChange={(e) => set(d.k, e.target.value)}>{d.none !== undefined ? <option value="">{d.none}</option> : !v[d.k] && <option value="" disabled>Choose…</option>}{d.options!.map(([a, b]) => <option key={a} value={a}>{b}</option>)}</select>
      : d.type === "textarea" ? <textarea {...p} rows={3} maxLength={4000} className={field} value={v[d.k] as string} placeholder={d.placeholder} onChange={(e) => set(d.k, e.target.value)} />
      : d.type === "icon" ? <div {...p} role="radiogroup" className="no-bar -mx-5 flex gap-1.5 overflow-x-auto px-5 py-1">{[...new Set([v[d.k] as string, ...ICONS])].filter(Boolean).map((i) => <button key={i} type="button" role="radio" aria-checked={v[d.k] === i} aria-label={`Icon ${i}`} onClick={() => set(d.k, i)} className={cx("grid size-12 shrink-0 place-items-center rounded-2xl text-2xl", v[d.k] === i ? "bg-accent-soft ring-2 ring-accent-ink" : "bg-sunken")}>{i}</button>)}</div>
      : <input {...p} className={cx(field, "num")} type={d.type === "date" ? "date" : "text"} inputMode={d.type === "number" ? "numeric" : d.type === "percent" ? "decimal" : undefined} maxLength={d.type === "date" ? undefined : 200} autoComplete="off" value={v[d.k] as string} placeholder={d.placeholder} onChange={(e) => set(d.k, e.target.value)} />}</Field>}
  </div>)}</div>;
  return { ui, submit, typed, raw: v, set };
}
type Props<T extends TableName> = {
  table: T; row?: Tables[T] | null; title: string; fields: FieldDef[]; defaults?: Values; onClose: () => void; children?: ReactNode; top?: ReactNode;
  /** Last word on what is written. Throw a StoreError to show a message. */
  finish?: (v: Values) => Values; saved?: (row: Tables[T]) => Promise<unknown> | void; deleteName?: string; deleteBody?: string; saveLabel?: string;
};
/** One editor for every record type: opens with a copy, saves only what changed, and never overwrites a newer edit. */
export function EntityForm<T extends TableName>({ table, row, title, fields, defaults = {}, onClose, children, top, finish = (v) => v, saved, deleteName, deleteBody, saveLabel }: Props<T>) {
  const { store, save, remove, toast } = useApp(), [opened] = useState(row), start = { ...defaults, ...(opened as Values | undefined) }, f = useForm(fields, start), [busy, setBusy] = useState(false), [err, setErr] = useState("");
  const go = async () => {
    const got = f.submit(); if (!got) return;
    setBusy(true); setErr("");
    try {
      const v = finish(opened ? got : { ...defaults, ...got }); let r: Tables[T];
      if (opened) {
        const patch = Object.fromEntries(Object.entries(v).filter(([k, x]) => JSON.stringify(x ?? null) !== JSON.stringify((opened as Values)[k] ?? null))) as Patch<T>;
        if (Object.keys(patch).length && !(await save(table, opened, patch))) return onClose();
        r = { ...opened, ...patch };
      } else r = await store.insert(table, v as Patch<T>);
      await saved?.(r);
      toast(opened ? "Saved" : "Added"); onClose();
    } catch (e) { setErr(e instanceof StoreError ? e.message : toStoreError(e).message); } finally { setBusy(false); }
  };
  return <Sheet title={title} onClose={onClose} footer={<div className="flex items-center gap-3">{opened && deleteName && <Button variant="danger" onClick={async () => { if (await remove(table, opened, deleteName, deleteBody)) onClose(); }}>Delete</Button>}<Button className="flex-1" busy={busy} onClick={go}>{saveLabel ?? (opened ? "Save changes" : "Add")}</Button></div>}>
    <form onSubmit={(e) => { e.preventDefault(); void go(); }}>{top}{f.ui}{children}{err && <p role="alert" className="mt-4 rounded-2xl bg-bad-soft px-4 py-3 text-sm text-bad-ink">{err}</p>}<button type="submit" className="hidden" aria-hidden tabIndex={-1} /></form>
  </Sheet>;
}
/** Choices shared by most forms. */
export function useOptions() {
  const { people, data } = useApp();
  return {
    owners: people.map((p) => [p.user_id, p.display_name] as [string, string]),
    categories: [...data.categories].sort((a, b) => a.sort - b.sort || a.name.localeCompare(b.name)).map((c) => [c.id, `${c.icon} ${c.name}`] as [string, string]),
    accounts: (...types: string[]) => data.accounts.filter((a) => !types.length || types.includes(a.type)).map((a) => [a.id, `${a.nickname ?? a.name}${a.mask ? ` ••${a.mask}` : ""}`] as [string, string]),
  };
}
