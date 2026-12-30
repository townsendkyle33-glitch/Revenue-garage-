import type { Theme } from "./types";
/** Presets pick two colours; everything else is derived, and text contrast is enforced whatever colours are chosen. */
export const PRESETS: Record<string, { name: string; accent: string; secondary: string }> = {
  midnight: { name: "Midnight", accent: "#4355b9", secondary: "#8e9bf0" }, ocean: { name: "Ocean blue", accent: "#1668d9", secondary: "#14a3a8" }, emerald: { name: "Emerald", accent: "#0b7a55", secondary: "#7fae3d" },
  rose: { name: "Rose", accent: "#c42a63", secondary: "#ee8668" }, lavender: { name: "Lavender", accent: "#7452c8", secondary: "#c07fd6" }, champagne: { name: "Champagne", accent: "#8c6a26", secondary: "#cfae72" }, mono: { name: "Minimal monochrome", accent: "#1f1f21", secondary: "#8b8b90" },
};
export const DEFAULT_THEME: Theme = { preset: "ocean", mode: "system", background: "plain", chart: "area" };
type RGB = [number, number, number];
const rgb = (h: string): RGB => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16)) as RGB;
const hex = (c: RGB) => "#" + c.map((x) => Math.round(Math.min(255, Math.max(0, x))).toString(16).padStart(2, "0")).join("");
export const isHex = (s: unknown): s is string => typeof s === "string" && /^#[0-9a-f]{6}$/i.test(s);
export const mix = (a: string, b: string, t: number) => { const x = rgb(a), y = rgb(b); return hex(x.map((v, i) => v + (y[i] - v) * t) as RGB); };
const lum = (h: string) => { const [r, g, b] = rgb(h).map((v) => { const s = v / 255; return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
export const contrast = (a: string, b: string) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
/** Nudges a colour toward black or white until it reads clearly on every given background. */
export function readable(c: string, bgs: string[], ratio: number) {
  const to = lum(bgs[0]) > 0.35 ? "#000000" : "#ffffff";
  for (let t = 0; t <= 1; t += 0.04) { const x = mix(c, to, t); if (bgs.every((b) => contrast(x, b) >= ratio)) return x; }
  return to;
}
export function themeVars(t: Theme, dark: boolean): Record<string, string> {
  const p = PRESETS[t.preset] ?? PRESETS.ocean, a = isHex(t.accent) ? t.accent : p.accent, s = isHex(t.secondary) ? t.secondary : p.secondary;
  const base = dark ? "#0c0c0e" : "#f5f5f3", card = dark ? "#18181b" : "#ffffff", tint = t.background === "plain" ? 0 : dark ? 0.09 : 0.07;
  const page = mix(base, a, tint), sunken = mix(dark ? "#242428" : "#eeeeec", a, tint), ink = dark ? "#f3f3f4" : "#17171a";
  const accent = readable(a, [card, page], 3), on = contrast("#ffffff", accent) >= 4.5 ? "#ffffff" : contrast("#101012", accent) >= 4.5 ? "#101012" : "#ffffff";
  const solid = on === "#ffffff" ? readable(accent, ["#ffffff"], 4.5) : accent, soft = mix(card, a, dark ? 0.24 : 0.11), hero = mix(dark ? "#202024" : "#121216", a, dark ? 0.16 : 0.12);
  return {
    "--page": page, "--page-bg": t.background === "gradient" ? `linear-gradient(180deg, ${mix(page, a, dark ? 0.22 : 0.16)} 0, ${mix(page, s, dark ? 0.08 : 0.08)} 22rem, ${page} 44rem)` : page,
    "--card": card, "--raise": dark ? "#404048" : "#ffffff", "--sunken": sunken, "--ink": ink, "--muted": readable(dark ? "#a2a2aa" : "#65656d", [card, page, sunken], 4.6), "--line": dark ? "#303036" : "#e4e4e0",
    "--accent": solid, "--on-accent": on, "--accent-ink": readable(a, [card, soft, page], 4.6), "--accent-soft": soft, "--accent-2": readable(s, [card], 2),
    "--hero": hero, "--hero-ink": "#ffffff", "--hero-muted": readable("#a9a9b4", [hero, mix(hero, "#ffffff", 0.1)], 4.6), "--hero-bar": readable(a, [hero], 3.4), "--hero-sunken": mix(hero, "#ffffff", 0.1),
    "--good": dark ? "#35c24a" : "#0f9d29", "--warn": "#f0a90e", "--bad": dark ? "#f0605f" : "#d23434",
    "--good-ink": dark ? "#62d06a" : "#006c10", "--warn-ink": dark ? "#f5c14c" : "#7d5200", "--bad-ink": dark ? "#ff9391" : "#b3201f", "--good-soft": dark ? "#17301b" : "#e4f5e6", "--warn-soft": dark ? "#362a10" : "#fdf1d5", "--bad-soft": dark ? "#3c1c1c" : "#fce6e5",
    "--grid": dark ? "#303030" : "#e7e7e7", ...Object.fromEntries((dark ? CHART.dark : CHART.light).map((c, i) => [`--c${i + 1}`, c])),
  };
}
/** Colour-blind-checked series colours. They stay fixed whatever theme is chosen, so a chart always reads the same. */
export const CHART = { light: ["#257de0", "#f47230", "#00b894", "#f2a600", "#ee7fac", "#008a17", "#6a4ce2", "#ec4647"], dark: ["#338ced", "#e76624", "#00a888", "#d28e05", "#e24d8b", "#0aac23", "#9887ef", "#eb6263"] };
