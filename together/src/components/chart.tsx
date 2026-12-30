"use client";
import dynamic from "next/dynamic";
/** The chart library is the heaviest thing in the app, so it loads only when a chart is on screen. */
export const Chart = dynamic(() => import("./charts"), { ssr: false, loading: () => <div className="h-[250px] rounded-2xl bg-sunken [animation:shimmer_1.4s_infinite]" /> });
