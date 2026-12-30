import { expect, it } from "vitest";
import { contrast, PRESETS, themeVars } from "@/lib/theme";
const odd = ["#ffff00", "#ffffff", "#000000", "#ff00ff", "#00ff88", "#777777", "#0000ff"];
it("keeps text readable for every preset, mode, background and even hostile custom colours", () => {
  for (const dark of [true, false]) for (const background of ["plain", "tint", "gradient"] as const) for (const c of [...Object.keys(PRESETS), ...odd]) {
    const v = themeVars({ preset: c.startsWith("#") ? "custom" : c, ...(c.startsWith("#") ? { accent: c, secondary: c } : {}), mode: "light", background, chart: "area" }, dark), id = `${c} ${dark} ${background}`;
    expect(contrast(v["--hero-muted"], v["--hero-sunken"]), id).toBeGreaterThanOrEqual(4.5); expect(contrast(v["--ink"], v["--raise"]), id).toBeGreaterThan(7);
    for (const bg of ["--card", "--page", "--sunken"]) { expect(contrast(v["--ink"], v[bg]), id).toBeGreaterThan(7); expect(contrast(v["--muted"], v[bg]), id).toBeGreaterThanOrEqual(4.5); }
    expect(contrast(v["--on-accent"], v["--accent"]), id).toBeGreaterThanOrEqual(4.5); expect(contrast(v["--accent-ink"], v["--accent-soft"]), id).toBeGreaterThanOrEqual(4.5); expect(contrast(v["--accent-ink"], v["--card"]), id).toBeGreaterThanOrEqual(4.5);
    expect(contrast(v["--hero-ink"], v["--hero"]), id).toBeGreaterThan(7); expect(contrast(v["--hero-muted"], v["--hero"]), id).toBeGreaterThanOrEqual(4.5); expect(contrast(v["--hero-bar"], v["--hero"]), id).toBeGreaterThanOrEqual(3);
    for (const s of ["good", "warn", "bad"]) { expect(contrast(v[`--${s}-ink`], v[`--${s}-soft`]), `${id} ${s}`).toBeGreaterThanOrEqual(4.5); expect(contrast(v[`--${s}-ink`], v["--card"]), id).toBeGreaterThanOrEqual(4.5); }
  }
});
