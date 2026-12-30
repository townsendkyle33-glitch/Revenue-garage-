"use client";
import { useEffect, useSyncExternalStore } from "react";
import { themeVars } from "@/lib/theme";
import type { Theme } from "@/lib/types";
const KEY = "theme", dark = () => matchMedia("(prefers-color-scheme: dark)");
/** Paints a theme on the page. Only colours are remembered on the device, never anything financial. */
export function applyTheme(t: Theme, isDark: boolean) {
  const r = document.documentElement, v = themeVars(t, isDark);
  r.dataset.mode = isDark ? "dark" : "light";
  for (const [k, x] of Object.entries(v)) r.style.setProperty(k, x);
  document.querySelector("meta[name=theme-color]")?.setAttribute("content", v["--page"]);
  return v;
}
export function ThemePainter({ theme, remember }: { theme: Theme; remember: boolean }) {
  const sys = useSyncExternalStore((f) => { const m = dark(); m.addEventListener("change", f); return () => m.removeEventListener("change", f); }, () => dark().matches, () => false), on = theme.mode === "dark" || (theme.mode === "system" && sys);
  useEffect(() => {
    const v = applyTheme(theme, on);
    if (remember) try { const both = { mode: theme.mode, light: themeVars(theme, false), dark: themeVars(theme, true) }; localStorage.setItem(KEY, JSON.stringify(both)); } catch { /* private browsing */ }
    void v;
  }, [theme, on, remember]);
  return null;
}
/** Runs before first paint so the page never flashes the wrong colours. */
export const themeBoot = `try{var t=JSON.parse(localStorage.getItem("${KEY}")||"null"),d=t?t.mode==="dark"||t.mode==="system"&&matchMedia("(prefers-color-scheme: dark)").matches:0;if(t&&location.pathname.indexOf("/demo")!==0){var r=document.documentElement,v=t[d?"dark":"light"];r.dataset.mode=d?"dark":"light";for(var k in v)r.style.setProperty(k,v[k])}}catch(e){}`;
