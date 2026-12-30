@AGENTS.md

# Together: working notes

Private finance app for a two-person household. Next.js (App Router) + Supabase. Read ARCHITECTURE.md before changing calculations, the database or sync.

## Rules that must hold
- Money is integer cents (`src/lib/money.ts`). Never use floats, `parseFloat` or `toFixed` on amounts.
- Never add anything that moves money. Plaid uses the `transactions` product only.
- Every figure comes from `src/lib/engine`. Screens, reports, alerts and the advisor call it; none of them do their own math. The AI may only quote it.
- Real accounts never get invented data. Demo data lives in `src/lib/store/demo-data.ts` and never touches the network.
- New table: `household_id`, row-level security, explicit grants, an audit trigger, and a case in `tests/integration/database.test.ts`.
- `SUPABASE_SECRET_KEY` is used only through `src/lib/server/supabase.ts`. Files in `src/lib/server` import `server-only`.
- An account shared by nobody is visible only to its owner. Server jobs bypass row-level security, so they must filter with `visibleTo()`.
- No personal names, real figures or keys in the repository, tests or docs.

## Where things are
- `src/screens` one file per area; `src/components/app-root.tsx` maps paths to screens.
- `src/lib/store` `LiveStore` (Supabase) and `DemoStore` (memory) share one interface. The demo accepts any field, so check new forms against the real database; the end-to-end test "every add form saves" exists for this.
- `src/lib/engine` pure calculations. `src/lib/server` Plaid, push, jobs. `supabase/migrations` schema.

## Before you finish
`npm run typecheck && npm run lint && npm test && npm run test:integration && npm run build && npm run test:e2e`. Look at changed screens at phone width in light and dark: passing tests don't show whether styles loaded.

## Conventions
- After release, never edit an applied migration. Add a new one.
- Interface copy: plain words, sentence case, no dashes as pauses.
- Colors come from theme variables, never fixed values. `src/lib/theme.ts` guarantees contrast.
