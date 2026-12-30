"use client";
import dynamic from "next/dynamic";
import { useEffect, useState, useSyncExternalStore, type ComponentType } from "react";
import { api } from "@/lib/api";
import { leave } from "@/lib/leave";
import { DemoStore } from "@/lib/store/demo";
import { LiveStore } from "@/lib/store/live";
import type { Store } from "@/lib/store/types";
import { AppProvider, useApp, type Services } from "./app-context";
import { MfaForm } from "./auth";
import { Logo } from "./logo";
import { DemoBanner, Page, Shell } from "./shell";
import { ThemePainter } from "./theme";
import { Button, Card, Empty, Skeleton } from "./ui";

const Wait = () => <div className="mx-auto max-w-3xl space-y-4 px-4 pt-[calc(1rem+env(safe-area-inset-top))] sm:px-6 lg:pt-8" role="status" aria-label="Loading"><Skeleton className="h-9 w-40 !rounded-xl" /><Skeleton className="h-28" /><Skeleton className="h-52" /><Skeleton className="h-40" /></div>;
const screen = (f: () => Promise<{ default: ComponentType }>) => dynamic(f, { loading: Wait });
const SCREENS: Record<string, ComponentType> = {
  "": screen(() => import("@/screens/home")), budget: screen(() => import("@/screens/budget")), bills: screen(() => import("@/screens/bills")), goals: screen(() => import("@/screens/goals")), advisor: screen(() => import("@/screens/advisor")),
  transactions: screen(() => import("@/screens/transactions")), accounts: screen(() => import("@/screens/accounts")), income: screen(() => import("@/screens/income")), business: screen(() => import("@/screens/business")), runway: screen(() => import("@/screens/runway")),
  "net-worth": screen(() => import("@/screens/wealth")), debt: screen(() => import("@/screens/wealth").then((m) => ({ default: m.Debt }))), reports: screen(() => import("@/screens/reports")), settings: screen(() => import("@/screens/settings")),
  notifications: screen(() => import("@/screens/activity").then((m) => ({ default: m.Notifications }))), activity: screen(() => import("@/screens/activity").then((m) => ({ default: m.Activity }))), more: screen(() => import("@/screens/activity").then((m) => ({ default: m.More }))),
};
const Onboarding = screen(() => import("@/screens/onboarding"));

function Routes() {
  const { path, prefs, go, demo } = useApp(), key = path.split("/")[1] ?? "", S = SCREENS[key];
  const first = !demo && !prefs.onboarding_completed_at;
  if (path === "/welcome" || (first && path === "/")) return <><ThemePainter theme={prefs.theme} remember={!demo} /><DemoBanner /><Onboarding /></>;
  return <><ThemePainter theme={prefs.theme} remember={!demo} /><Shell>{S ? <S key={key} /> : <Page title="Not found"><Empty title="There's nothing at this address" action={<Button onClick={() => go("/")}>Go home</Button>} /></Page>}</Shell></>;
}
const Center = ({ children }: { children: React.ReactNode }) => <main className="mx-auto flex min-h-dvh max-w-md flex-col justify-center gap-6 px-5 py-10"><div className="flex justify-center"><Logo size={52} /></div><Card className="p-6">{children}</Card></main>;
export default function AppRoot({ mode }: { mode: "live" | "demo" }) {
  const [store] = useState<Store>(() => (mode === "demo" ? new DemoStore() : new LiveStore())), snap = useSyncExternalStore(store.subscribe, store.snapshot, store.snapshot), [services, setServices] = useState<Services | null>(null);
  useEffect(() => { void store.start(); return () => store.stop(); }, [store]);
  useEffect(() => { if (mode === "live" && snap.status === "ready" && !services) api<Services>("/api/status").then(setServices, () => {}); }, [mode, snap.status, services]);
  useEffect(() => { if (snap.status === "signed_out") window.location.replace("/login"); }, [snap.status]);
  switch (snap.status) {
    case "ready": return <AppProvider store={store} base={mode === "demo" ? "/demo" : "/app"} services={services}><Routes /></AppProvider>;
    case "needs_mfa": return <Center><MfaForm onDone={() => window.location.reload()} /></Center>;
    case "no_household": return <Center><h1 className="text-2xl font-bold tracking-tight">You&apos;re not in a household</h1><p className="mt-2 text-muted">Ask your partner for an invitation link, or finish setup if you&apos;re starting fresh.</p><Button className="mt-5 w-full" onClick={async () => { const { browserClient } = await import("@/lib/supabase/client"); await browserClient().auth.signOut({ scope: "local" }); leave("/login"); }}>Sign out</Button></Center>;
    case "error": return <Center><h1 className="text-2xl font-bold tracking-tight">{snap.online ? "We couldn't load your money" : "You're offline"}</h1><p className="mt-2 text-muted">{snap.message}</p><Button className="mt-5 w-full" onClick={() => window.location.reload()}>Try again</Button></Center>;
    default: return <Wait />;
  }
}
