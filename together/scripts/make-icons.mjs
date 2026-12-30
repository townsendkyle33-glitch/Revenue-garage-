// Draws the icon set and iPhone/iPad launch screens from the colours in src/config.ts. Run after changing the brand: npm run icons
import { chromium } from "@playwright/test";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
const cfg = readFileSync("src/config.ts", "utf8"), get = (k) => cfg.match(new RegExp(`${k}: "(#[0-9a-fA-F]{6})"`))[1], [left, right, bg] = ["left", "right", "background"].map(get);
const mark = `<circle cx="19" cy="24" r="10.5" fill="${left}"/><circle cx="29" cy="24" r="10.5" fill="${right}"/><path d="M24 14.77a10.5 10.5 0 0 1 0 18.46 10.5 10.5 0 0 1 0-18.46Z" fill="#fff"/>`;
const svg = (rx, scale = 1) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48"><rect width="48" height="48" rx="${rx}" fill="${bg}"/><g transform="translate(${24 - 24 * scale} ${24 - 24 * scale}) scale(${scale})">${mark}</g></svg>`;
for (const d of ["public/icons", "public/splash", "src/generated"]) mkdirSync(d, { recursive: true });
writeFileSync("public/icons/icon.svg", svg(12));
const b = await chromium.launch(), p = await b.newPage();
const shot = async (w, h, html, path) => { await p.setViewportSize({ width: w, height: h }); await p.setContent(`<style>*{margin:0}html,body{height:100%;background:transparent}svg{display:block}</style>${html}`); await p.screenshot({ path, omitBackground: true }); };
const full = (s, body) => body.replace("<svg ", `<svg width="${s}" height="${s}" `);
await shot(192, 192, full(192, svg(10)), "public/icons/icon-192.png"); await shot(512, 512, full(512, svg(10)), "public/icons/icon-512.png");
await shot(512, 512, full(512, svg(0, 0.82)), "public/icons/maskable-512.png"); await shot(180, 180, full(180, svg(0)), "public/icons/apple-touch-icon.png");
// [css width, css height, pixel ratio]
const SIZES = [[375, 667, 2], [375, 812, 3], [390, 844, 3], [393, 852, 3], [402, 874, 3], [420, 912, 3], [428, 926, 3], [430, 932, 3], [440, 956, 3], [414, 896, 2], [414, 896, 3], [744, 1133, 2], [820, 1180, 2], [834, 1194, 2], [834, 1210, 2], [1024, 1366, 2], [1032, 1376, 2]], out = [];
for (const [w, h, r] of SIZES) { const url = `/splash/${w}x${h}@${r}.png`; await shot(w * r, h * r, `<div style="height:100%;background:#f5f5f3;display:grid;place-items:center">${full(96 * r, svg(12))}</div>`, `public${url}`); out.push({ url, media: `(device-width: ${w}px) and (device-height: ${h}px) and (-webkit-device-pixel-ratio: ${r}) and (orientation: portrait)` }); }
writeFileSync("src/generated/splash.json", JSON.stringify(out, null, 1) + "\n");
await b.close(); console.log(`${out.length} launch screens and 5 icons written`);
