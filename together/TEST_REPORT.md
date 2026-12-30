# Test report

Run December 30, 2026, on Linux with Node 22, a local Supabase and Chromium. Every check below passed on the final code.

| Suite | Result | Covers |
|---|---|---|
| Unit | 50 of 50 | Calculations, dates, money, themes, CSV |
| Integration | 34 of 34 | Database permissions, bank sync, alerts, jobs |
| End to end | 27 of 27 | Two people in two browsers against a production build |
| Types, lint, `npm audit` | Clean | |

## What the end-to-end tests show
- Sign-up is impossible without the setup key or an invitation, and an invitation works once.
- A contribution appears on the partner's open screen without reloading. Editing the same field at once asks instead of overwriting.
- Every "add" form saves to the real database, and entries survive signing out.
- A connected account stays private until shared. Repeated syncs and webhooks add nothing twice, and a forged webhook is refused.
- With two-step sign-in on, a password alone reads no rows from the database.
- Alerts go to both people's devices, and running the scheduler again sends none twice.
- Disconnecting a bank revokes it and can erase its data. Deleting the household leaves nothing behind.
- All demo screens, light and dark: no automatic accessibility violations (axe, WCAG A and AA), no sideways scrolling at iPhone width, no browser errors.

## Also checked by hand
- **Scheduler:** the SQL in SETUP.md, run on the local database, reached the app and returned 200.
- **Backup:** the steps in SECURITY.md restored identical data, and sign-in worked. Local only.
- **Speed:** on a slowed connection and processor, the sign-in page showed in 0.6 seconds and the full dashboard in 1.3, downloading about 260 KB.

## Stand-ins, not the real thing
Plaid and OneSignal were replaced by small local servers in `tests/mocks`, written from their documentation. They show that this app behaves correctly *if* the real services behave as documented.

## Not tested
- Real Plaid Sandbox or production, or any real bank.
- Real OneSignal delivery.
- An actual iPhone or iPad, or Safari. Screens were checked in Chromium at iPhone size.
- Hosting on Vercel with a hosted Supabase project.
- AI answers from the live service.
- Screen readers used by a person. Automatic checks catch only some problems.
- Security testing by an independent specialist.

## Problems the tests found, now fixed
- Styles weren't compiled into the production build.
- Adding a goal or expected income failed on the real database while working in the demo.
- A card payment between linked accounts was labeled as a plain transfer. Totals were right.
- The onboarding summary counted three months of budgets as one.
- The guided setup didn't carry the demo label.
- Budget cards ran a few pixels past the margin on a phone.
- The first backup instructions couldn't be restored.
