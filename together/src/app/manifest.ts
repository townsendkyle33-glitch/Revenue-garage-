import type { MetadataRoute } from "next";
import { brand } from "@/config";
export default function manifest(): MetadataRoute.Manifest {
  return {
    id: "/app", name: brand.name, short_name: brand.name, description: brand.description, start_url: "/app", scope: "/", display: "standalone", orientation: "any", background_color: "#f5f5f3", theme_color: "#f5f5f3", categories: ["finance"],
    icons: [{ src: "/icons/icon-192.png", sizes: "192x192", type: "image/png" }, { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png" }, { src: "/icons/maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" }],
    shortcuts: [{ name: "Add a transaction", url: "/app/transactions" }, { name: "Bills", url: "/app/bills" }, { name: "Goals", url: "/app/goals" }],
  };
}
