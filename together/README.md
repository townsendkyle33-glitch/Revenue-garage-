# Together

A private financial app for a two-person household: balances, bills, envelope budgets, goals, forecasts, net worth and reports, shared live between two phones. It has no public sign-up, and it can't move money.

**Try it without an account:** run it and open `/demo`. The demo uses invented people, is labeled on every screen, runs only in the browser and never contacts the database.

| Want to | Read |
|---|---|
| Put it online for the two of you | [SETUP.md](SETUP.md) |
| Know what's finished and what isn't | [PROJECT_PLAN.md](PROJECT_PLAN.md) |
| Understand how figures and data flow | [ARCHITECTURE.md](ARCHITECTURE.md) |
| Know how data is protected | [SECURITY.md](SECURITY.md) |
| See what was tested, and what wasn't | [TEST_REPORT.md](TEST_REPORT.md) |

## Run it on a computer

Needs Node 22 or later and Docker.

```bash
npm install
npm run db:start                        # local Supabase; first run downloads it
node scripts/local-env.mjs --mocks      # writes .env.local with throwaway keys
node tests/mocks/run.mjs &              # stand-ins for Plaid and OneSignal
npm run dev                             # http://localhost:3000
```

Go to `/setup` and use the `SETUP_TOKEN` from `.env.local`. To look only at the demo, `npm install && npm run dev` is enough.

## Commands

| Command | Does |
|---|---|
| `npm test` | Calculations, themes and CSV parsing. No database needed |
| `npm run test:integration` | Permissions, bank sync, alerts and jobs, against the local database |
| `npm run build && npm run test:e2e` | Two people in two browsers, plus accessibility on every screen. **Erases the local database first** |
| `npm run lint`, `npm run typecheck` | Static checks |
| `npm run icons` | Redraws app icons and launch screens after a brand change |

The integration and end-to-end suites refuse to run against anything but a local database.

## Change the name or logo

Set `NEXT_PUBLIC_APP_NAME`. The tagline and colors are in `src/config.ts`, the logo's shape is in `src/components/logo.tsx` and `scripts/make-icons.mjs`. Then run `npm run icons`.
