"use client";
import { AlertTriangle, Check, CheckCircle2, ChevronRight, CircleAlert, Info, Loader2, X, type LucideIcon } from "lucide-react";
import { useEffect, useId, useRef, useState, type ButtonHTMLAttributes, type ComponentProps, type ReactNode } from "react";
import type { Tone } from "@/lib/engine";
import { money } from "@/lib/money";

export const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(" ");
type Variant = "primary" | "soft" | "ghost" | "danger";
const V: Record<Variant, string> = { primary: "bg-accent text-on-accent", soft: "bg-sunken text-ink", ghost: "text-accent-ink", danger: "bg-bad-soft text-bad-ink" };
export function Button({ variant = "primary", busy, icon: I, children, className, small, ...p }: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; busy?: boolean; icon?: LucideIcon; small?: boolean }) {
  return <button type="button" {...p} disabled={p.disabled || busy} className={cx("inline-flex items-center justify-center gap-2 rounded-full font-semibold transition active:scale-[.98] disabled:opacity-50", small ? "min-h-9 px-3.5 text-sm" : "min-h-12 px-5 text-base", V[variant], className)}>{busy ? <Loader2 className="size-4 animate-spin" aria-hidden /> : I && <I className="size-4 shrink-0" aria-hidden />}{children}</button>;
}
export function IconButton({ icon: I, label, className, ...p }: ButtonHTMLAttributes<HTMLButtonElement> & { icon: LucideIcon; label: string }) {
  return <button type="button" aria-label={label} title={label} {...p} className={cx("tap grid shrink-0 place-items-center rounded-full bg-card transition active:scale-95 disabled:opacity-40", className)}><I className="size-5" aria-hidden /></button>;
}
export const Card = ({ className, ...p }: ComponentProps<"section">) => <section {...p} className={cx("card rounded-card bg-card p-5", className)} />;
export const Hero = ({ className, ...p }: ComponentProps<"section">) => <section {...p} className={cx("card print-plain rounded-card bg-hero p-5 text-hero-ink", className)} />;
export function CardTitle({ children, action, sub }: { children: ReactNode; action?: ReactNode; sub?: ReactNode }) {
  return <div className="mb-3 flex items-start justify-between gap-3"><div><h2 className="text-base font-semibold">{children}</h2>{sub && <p className="mt-0.5 text-sm text-muted">{sub}</p>}</div>{action}</div>;
}
const TONE: Record<Tone, [LucideIcon, string, string]> = { good: [CheckCircle2, "text-good-ink", "bg-good-soft text-good-ink"], warn: [AlertTriangle, "text-warn-ink", "bg-warn-soft text-warn-ink"], bad: [CircleAlert, "text-bad-ink", "bg-bad-soft text-bad-ink"], info: [Info, "text-muted", "bg-sunken text-muted"] };
export const ToneIcon = ({ tone, className }: { tone: Tone; className?: string }) => { const [I, c] = TONE[tone]; return <I className={cx("size-5 shrink-0", c, className)} aria-hidden />; };
export const Badge = ({ tone = "info", children }: { tone?: Tone; children: ReactNode }) => { const [I, , c] = TONE[tone]; return <span className={cx("inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-semibold", c)}>{tone !== "info" && <I className="size-3.5" aria-hidden />}{children}</span>; };
export const Notice = ({ tone = "info", children, action }: { tone?: Tone; children: ReactNode; action?: ReactNode }) => <div className={cx("flex items-start gap-3 rounded-2xl px-4 py-3 text-sm", TONE[tone][2])}><ToneIcon tone={tone} className="mt-px" /><div className="min-w-0 flex-1">{children}</div>{action}</div>;
export function Bar({ value, tone, label, onHero, segments, mark }: { value: number; tone?: Tone; label: string; onHero?: boolean; segments?: { value: number; color: string }[]; mark?: number }) {
  const c = tone === "bad" ? "var(--bad)" : tone === "warn" ? "var(--warn)" : tone === "good" ? "var(--good)" : onHero ? "var(--hero-bar)" : "var(--accent)", clamp = (n: number) => Math.max(0, Math.min(100, n));
  return <div role="progressbar" aria-label={label} aria-valuenow={Math.round(clamp(value))} aria-valuemin={0} aria-valuemax={100} className={cx("relative h-2.5 w-full overflow-hidden rounded-full", onHero ? "bg-hero-sunken" : "bg-sunken")}>
    {segments ? <div className="flex h-full gap-0.5">{segments.filter((s) => s.value > 0).map((s, i) => <div key={i} className="h-full rounded-full transition-[width] duration-700" style={{ width: `${clamp(s.value)}%`, background: s.color }} />)}</div> : <div className="h-full rounded-full transition-[width] duration-700 ease-out" style={{ width: `${clamp(value)}%`, background: c }} />}
    {mark !== undefined && <span className="absolute inset-y-0 w-0.5 bg-ink/45" style={{ left: `${clamp(mark)}%` }} aria-hidden />}
  </div>;
}
export function Segmented<T extends string>({ value, onChange, options, label }: { value: T; onChange: (v: T) => void; options: [T, string][]; label: string }) {
  return <div role="group" aria-label={label} className="no-bar flex gap-1 overflow-x-auto rounded-full bg-sunken p-1">{options.map(([v, l]) => <button key={v} type="button" aria-pressed={v === value} onClick={() => onChange(v)} className={cx("min-h-10 flex-1 whitespace-nowrap rounded-full px-2.5 text-sm font-semibold transition", v === value ? "bg-raise text-ink shadow-sm" : "text-muted")}>{l}</button>)}</div>;
}
export const Chip = ({ on, children, ...p }: ButtonHTMLAttributes<HTMLButtonElement> & { on?: boolean }) => <button type="button" aria-pressed={on} {...p} className={cx("inline-flex min-h-10 items-center gap-1.5 whitespace-nowrap rounded-full px-4 text-sm font-semibold transition", on ? "bg-accent text-on-accent" : "bg-card text-ink")}>{children}</button>;
export const field = "w-full min-w-0 min-h-12 rounded-field bg-sunken px-4 py-2.5 text-ink placeholder:text-muted outline-none focus:ring-2 focus:ring-accent-ink disabled:opacity-60";
export function Field({ label, hint, error, children, className }: { label: string; hint?: ReactNode; error?: string | null; children: (p: { id: string; "aria-describedby"?: string; "aria-invalid"?: boolean }) => ReactNode; className?: string }) {
  const id = useId(), d = hint || error ? `${id}-d` : undefined;
  return <div className={cx("min-w-0", className)}><label htmlFor={id} className="mb-1.5 block text-sm font-medium">{label}</label>{children({ id, "aria-describedby": d, "aria-invalid": error ? true : undefined })}{(error || hint) && <p id={d} className={cx("mt-1.5 text-sm", error ? "text-bad-ink" : "text-muted")}>{error || hint}</p>}</div>;
}
export const MoneyInput = ({ value, onChange, ...p }: Omit<ComponentProps<"input">, "onChange" | "value"> & { value: string; onChange: (v: string) => void }) => <div className="relative"><span className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-muted" aria-hidden>$</span><input {...p} inputMode="decimal" autoComplete="off" value={value} onChange={(e) => onChange(e.target.value)} className={cx(field, "num pl-8")} placeholder={p.placeholder ?? "0"} /></div>;
export function Toggle({ checked, onChange, label, hint, disabled }: { checked: boolean; onChange: (v: boolean) => void; label: ReactNode; hint?: ReactNode; disabled?: boolean }) {
  return <label className={cx("flex min-h-12 items-center justify-between gap-4 py-1.5", disabled && "opacity-55")}><span className="min-w-0"><span className="block font-medium">{label}</span>{hint && <span className="block text-sm text-muted">{hint}</span>}</span><input type="checkbox" role="switch" className="peer sr-only" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} /><span aria-hidden className="relative h-[30px] w-[50px] shrink-0 rounded-full bg-muted/45 transition after:absolute after:left-[3px] after:top-[3px] after:size-6 after:rounded-full after:bg-white after:shadow after:transition peer-checked:bg-accent peer-checked:after:translate-x-5 peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-accent-ink" /></label>;
}
/** A native dialog: focus is trapped, Escape closes it, and it rises from the bottom on a phone. */
export function Sheet({ title, onClose, children, footer }: { title: string; onClose: () => void; children: ReactNode; footer?: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null), id = useId();
  useEffect(() => { const d = ref.current!; if (!d.open) d.showModal(); const o = document.body.style.overflow; document.body.style.overflow = "hidden"; return () => { document.body.style.overflow = o; }; }, []);
  return <dialog ref={ref} className="sheet no-print" aria-labelledby={id} onCancel={(e) => { e.preventDefault(); onClose(); }} onClick={(e) => { if (e.target === ref.current) onClose(); }}>
    <div className="flex shrink-0 items-center justify-between gap-3 px-5 pb-2 pt-4"><h2 id={id} className="text-xl font-bold tracking-tight">{title}</h2><IconButton icon={X} label="Close" className="bg-sunken" onClick={onClose} /></div>
    <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 pb-6 pt-1">{children}</div>
    {footer && <div className="shrink-0 border-t border-line px-5 pt-3 pb-[calc(.75rem+env(safe-area-inset-bottom))]">{footer}</div>}
  </dialog>;
}
export const Empty = ({ title, children, action, icon }: { title: string; children?: ReactNode; action?: ReactNode; icon?: string }) => <Card className="flex flex-col items-center gap-2 py-10 text-center">{icon && <span className="text-3xl" aria-hidden>{icon}</span>}<h2 className="text-lg font-semibold">{title}</h2>{children && <p className="max-w-sm text-muted">{children}</p>}{action && <div className="mt-3">{action}</div>}</Card>;
export const Skeleton = ({ className }: { className?: string }) => <div aria-hidden className={cx("rounded-card bg-card [animation:shimmer_1.4s_ease-in-out_infinite]", className)} />;
export const Tile = ({ icon, className }: { icon: ReactNode; className?: string }) => <span aria-hidden className={cx("grid size-11 shrink-0 place-items-center rounded-2xl bg-sunken text-xl", className)}>{icon}</span>;
export function Row({ lead, title, sub, right, rightSub, onClick, muted, label }: { lead?: ReactNode; title: ReactNode; sub?: ReactNode; right?: ReactNode; rightSub?: ReactNode; onClick?: () => void; muted?: boolean; label?: string }) {
  const c = <>{lead}<span className="min-w-0 flex-1 text-left"><span className={cx("block truncate font-medium", muted && "text-muted")}>{title}</span>{sub && <span className="block truncate text-sm text-muted">{sub}</span>}</span>{(right || rightSub) && <span className="shrink-0 text-right"><span className="num block font-semibold">{right}</span>{rightSub && <span className="block text-sm text-muted">{rightSub}</span>}</span>}</>;
  return onClick ? <button type="button" aria-label={label} onClick={onClick} className="flex min-h-15 w-full items-center gap-3 py-2">{c}</button> : <div className="flex min-h-15 items-center gap-3 py-2">{c}</div>;
}
export const List = ({ children, className }: { children: ReactNode; className?: string }) => <div className={cx("divide-y divide-line", className)}>{children}</div>;
export const Stat = ({ label, value, sub, onHero }: { label: string; value: ReactNode; sub?: ReactNode; onHero?: boolean }) => <div className={cx("min-w-0 rounded-2xl px-4 py-3", onHero ? "bg-hero-sunken" : "bg-sunken")}><p className={cx("text-sm", onHero ? "text-hero-muted" : "text-muted")}>{label}</p><p className="fig truncate text-xl">{value}</p>{sub && <p className={cx("text-xs", onHero ? "text-hero-muted" : "text-muted")}>{sub}</p>}</div>;
export function Breakdown({ lines, total, totalLabel }: { lines: { label: string; amount: number; note?: string }[]; total?: number; totalLabel?: string }) {
  return <dl className="space-y-2.5">{lines.map((l) => <div key={l.label} className="flex justify-between gap-4"><dt>{l.label}{l.note && <span className="block text-sm text-muted">{l.note}</span>}</dt><dd className="num shrink-0">{money(l.amount)}</dd></div>)}{total !== undefined && <div className="flex justify-between gap-4 border-t border-line pt-2.5 font-semibold"><dt>{totalLabel}</dt><dd className="num">{money(total)}</dd></div>}</dl>;
}
export const Delta = ({ value, good = "up", format = money, suffix = "" }: { value: number; good?: "up" | "down"; format?: (n: number) => string; suffix?: string }) => { const nice = value === 0 ? "info" : (value > 0) === (good === "up") ? "good" : "warn"; return <span className={cx("num text-sm font-semibold", nice === "info" ? "text-muted" : nice === "good" ? "text-good-ink" : "text-warn-ink")}>{value > 0 ? "▲" : value < 0 ? "▼" : ""} {format(Math.abs(value))}{suffix}</span>; };
export function Disclosure({ title, children }: { title: string; children: ReactNode }) { const [o, set] = useState(false); return <div><button type="button" aria-expanded={o} onClick={() => set(!o)} className="flex min-h-11 w-full items-center gap-1 text-left font-semibold text-accent-ink">{title}<ChevronRight className={cx("size-4 transition", o && "rotate-90")} aria-hidden /></button>{o && <div className="pt-2">{children}</div>}</div>; }
export const Checkmark = ({ on }: { on: boolean }) => <span aria-hidden className={cx("grid size-7 place-items-center rounded-full border-2 transition", on ? "border-transparent bg-good text-card" : "border-muted/50")}>{on && <Check className="size-4" strokeWidth={3} />}</span>;
