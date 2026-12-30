"use client";
import { useState } from "react";
import { Area, AreaChart, Bar, BarChart, CartesianGrid, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { fmtDayYear, fmtMonth, fmtMonthShort } from "@/lib/dates";
import { money, moneyRound } from "@/lib/money";

export type Series = { key: string; name: string; color: string; dashed?: boolean };
type Point = { date: string } & Record<string, number | string | null>;
const compact = (c: number) => { const d = c / 100, a = Math.abs(d), s = d < 0 ? "-" : ""; return a >= 1e6 ? `${s}$${+(a / 1e6).toFixed(1)}M` : a >= 1000 ? `${s}$${+(a / 1000).toFixed(a < 10000 ? 1 : 0)}k` : `${s}$${Math.round(a)}`; };
function Tip({ active, payload, label, series, month }: { active?: boolean; payload?: readonly { payload: Point }[]; label?: string | number; series: Series[]; month?: boolean }) {
  if (!active || !payload?.length) return null;
  const p = payload[0].payload;
  return <div className="rounded-2xl border border-line bg-card px-3.5 py-2.5 text-sm shadow-lg"><p className="mb-1 text-muted">{month ? fmtMonth(String(label)) : fmtDayYear(String(label))}</p>{series.map((s) => p[s.key] != null && <p key={s.key} className="flex items-center gap-2"><span className="size-2.5 rounded-full" style={{ background: s.color }} /><span className="flex-1 pr-4">{s.name}</span><b className="num">{money(p[s.key] as number)}</b></p>)}</div>;
}
/** One chart component for the app: legend for two or more series, tooltip on touch or hover, and the same numbers as a table. */
export default function Chart({ data, series, kind = "area", height = 210, month, floor, target, label }: { data: Point[]; series: Series[]; kind?: "area" | "line" | "bar"; height?: number; month?: boolean; floor?: number; target?: number; label: string }) {
  const [table, setTable] = useState(false);
  const ticks = data.filter((d, i) => !i || d.date.slice(0, 7) !== data[i - 1].date.slice(0, 7)).map((d) => d.date);
  const axis = <><CartesianGrid vertical={false} stroke="var(--grid)" /><XAxis dataKey="date" ticks={ticks} tickFormatter={(d) => fmtMonthShort(d)} interval="preserveStartEnd" minTickGap={28} tickLine={false} axisLine={false} tick={{ fill: "var(--muted)", fontSize: 12 }} dy={6} /><YAxis width={48} tickFormatter={compact} tickLine={false} axisLine={false} tick={{ fill: "var(--muted)", fontSize: 12 }} tickCount={4} /><Tooltip cursor={kind === "bar" ? { fill: "var(--sunken)" } : { stroke: "var(--muted)", strokeWidth: 1 }} content={(p) => <Tip {...(p as object)} series={series} month={month} />} />{floor ? <ReferenceLine y={floor} stroke="var(--muted)" strokeDasharray="4 4" /> : null}{target ? <ReferenceLine y={target} stroke="var(--muted)" strokeDasharray="4 4" label={{ value: `Target ${moneyRound(target)}`, position: "insideTopLeft", fill: "var(--muted)", fontSize: 12 }} /> : null}</>;
  const m = { top: 8, right: 8, bottom: 4, left: 0 }, first = series[0];
  // An area fill only makes sense for a single measure; overlapping fills hide each other.
  const k = kind === "area" && series.length > 1 ? "line" : kind;
  return <figure>
    <div className="mb-2 flex min-h-8 flex-wrap items-center gap-x-4 gap-y-1 text-sm">{series.length > 1 && series.map((s) => <span key={s.key} className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-full" style={{ background: s.color }} aria-hidden />{s.name}</span>)}<button type="button" className="no-print ml-auto min-h-8 font-semibold text-accent-ink" onClick={() => setTable(!table)}>{table ? "Show chart" : "Show as table"}</button></div>
    {table ? <div className="max-h-72 overflow-auto"><table className="num w-full text-sm"><caption className="sr-only">{label}</caption><thead><tr className="text-left text-muted"><th className="py-1.5 font-medium">{month ? "Month" : "Date"}</th>{series.map((s) => <th key={s.key} className="py-1.5 text-right font-medium">{s.name}</th>)}</tr></thead><tbody>{data.map((d) => <tr key={d.date} className="border-t border-line"><td className="py-1.5">{month ? fmtMonth(d.date) : fmtDayYear(d.date)}</td>{series.map((s) => <td key={s.key} className="py-1.5 text-right">{d[s.key] == null ? "–" : money(d[s.key] as number)}</td>)}</tr>)}</tbody></table></div>
    : <div role="img" aria-label={`${label}. Use “Show as table” for the numbers.`} style={{ height }}><ResponsiveContainer width="100%" height="100%" initialDimension={{ width: 320, height }}>
      {k === "bar" ? <BarChart data={data} margin={m} barGap={2} barCategoryGap="24%">{axis}{series.map((s) => <Bar key={s.key} dataKey={s.key} name={s.name} fill={s.color} maxBarSize={24} radius={[4, 4, 0, 0]} isAnimationActive={false} />)}</BarChart>
      : k === "line" ? <LineChart data={data} margin={m}>{axis}{series.map((s) => <Line key={s.key} dataKey={s.key} name={s.name} stroke={s.color} strokeWidth={2} strokeDasharray={s.dashed ? "5 4" : undefined} dot={data.length < 9 ? { r: 4, fill: s.color, stroke: "var(--card)", strokeWidth: 2 } : false} activeDot={{ r: 5, stroke: "var(--card)", strokeWidth: 2 }} type="monotone" isAnimationActive={false} />)}</LineChart>
      : <AreaChart data={data} margin={m}>{axis}<Area dataKey={first.key} name={first.name} stroke={first.color} strokeWidth={2} fill={first.color} fillOpacity={0.1} dot={false} activeDot={{ r: 5, stroke: "var(--card)", strokeWidth: 2 }} type="monotone" isAnimationActive={false} /></AreaChart>}
    </ResponsiveContainer></div>}
  </figure>;
}
