/** Branding lives here. Change the name, tagline or mark once and it changes everywhere, including the installed icon. */
export const brand = {
  name: process.env.NEXT_PUBLIC_APP_NAME || "Together",
  tagline: "Our money, on the same page.",
  description: "A private financial home for two.",
  /** Two overlapping circles, drawn by <Logo/> and scripts/make-icons.mjs. */
  colors: { left: "#2563eb", right: "#db2777", background: "#0b0b0d" },
} as const;
