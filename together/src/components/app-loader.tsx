"use client";
import dynamic from "next/dynamic";
/** The app runs in the browser only, so no page of figures is ever rendered or cached on a server. */
export const AppLoader = dynamic(() => import("./app-root"), { ssr: false, loading: () => <div role="status" aria-label="Loading" className="min-h-dvh" /> });
