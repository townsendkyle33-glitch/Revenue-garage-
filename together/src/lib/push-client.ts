import { api } from "./api";
import { StoreError } from "./store/types";
type OneSignalSdk = {
  init(o: object): Promise<void>; login(id: string, jwt?: string): Promise<void>; logout(): Promise<void>;
  Notifications: { permission: boolean; requestPermission(): Promise<void> };
  User: { PushSubscription: { id?: string | null; optedIn?: boolean; optIn(): Promise<void>; optOut(): Promise<void> } };
};
declare global { interface Window { OneSignalDeferred?: ((s: OneSignalSdk) => void)[] } }
const APP = process.env.NEXT_PUBLIC_ONESIGNAL_APP_ID;
let sdk: Promise<OneSignalSdk> | undefined;
/** Loaded only when someone turns push on, never on first paint. */
function load() {
  return (sdk ??= new Promise<OneSignalSdk>((res, rej) => {
    const t = setTimeout(() => rej(new StoreError("The notification service didn't respond. Check your connection or content blocker and try again.")), 15_000);
    (window.OneSignalDeferred ??= []).push((s) => { void s.init({ appId: APP, serviceWorkerPath: "push/onesignal/OneSignalSDKWorker.js", serviceWorkerParam: { scope: "/push/onesignal/" }, allowLocalhostAsSecureOrigin: true, autoResubscribe: true, notifyButton: { enable: false } }).then(() => { clearTimeout(t); res(s); }, rej); });
    const el = document.createElement("script"); el.src = "https://cdn.onesignal.com/sdks/web/v16/OneSignalSDK.page.js"; el.onerror = () => rej(new StoreError("The notification service couldn't be loaded. A content blocker may be stopping it.")); document.head.append(el);
  }).catch((e) => { sdk = undefined; throw e; }));
}
export const isIos = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
export const isInstalled = () => matchMedia("(display-mode: standalone)").matches || (navigator as { standalone?: boolean }).standalone === true;
export function pushSupport(): "ok" | "install_first" | "blocked" | "unsupported" {
  if (isIos() && !isInstalled()) return "install_first";
  if (!("Notification" in window) || !("serviceWorker" in navigator) || !("PushManager" in window)) return "unsupported";
  return Notification.permission === "denied" ? "blocked" : "ok";
}
export const deviceLabel = () => { const u = navigator.userAgent; const d = /iphone/i.test(u) ? "iPhone" : isIos() ? "iPad" : /android/i.test(u) ? "Android phone" : /mac/i.test(u) ? "Mac" : /windows/i.test(u) ? "Windows PC" : "Computer"; return `${d}${isInstalled() ? ", installed app" : ""}`; };
/** Must be called from a tap: iPhones only allow the permission prompt then. Returns this device's subscription id. */
export async function enablePush(): Promise<string> {
  const s = await load(); await s.Notifications.requestPermission();
  if (Notification.permission !== "granted") throw new StoreError("Notifications weren't allowed. You can change this in your device's settings.");
  const who = await api<{ externalId: string; token: string | null }>("/api/push/identity");
  await s.login(who.externalId, who.token ?? undefined); await s.User.PushSubscription.optIn();
  for (let i = 0; i < 40; i++) { const id = s.User.PushSubscription.id; if (id && !id.startsWith("local-")) return id; await new Promise((r) => setTimeout(r, 250)); }
  throw new StoreError("This device didn't finish registering. Try again in a moment.");
}
/** Detaches this device from the signed-in person, so a shared device stops getting their alerts. */
export async function disablePush() { if (!APP || !("Notification" in window) || Notification.permission !== "granted") return; const s = await load(); await s.User.PushSubscription.optOut(); await s.logout(); }
