# Architecture

```
Phone or computer                      Vercel                         Supabase
┌───────────────────────┐   pages      ┌──────────────────────┐      ┌─────────────────────┐
│ Screens               │◄─────────────│ Next.js              │      │ Auth                │
│   └ Calculation engine│              │  /api/plaid/*        │─────►│ Postgres + row-level│
│       └ LiveStore ────┼──────────────┼──── signed in as you ┼─────►│   security          │
│         (or DemoStore)│◄─────────────┼──── live changes ────┼──────│ Realtime, Storage   │
└───────────────────────┘              │  /api/cron/tick      │◄─────│ Cron, every 5 min   │
                                       └───┬───────┬──────┬───┘      └─────────────────────┘
                                         Plaid  OneSignal  Anthropic (each optional)
```

## Choices worth knowing
- **The browser talks to the database directly, as the signed-in person.** Postgres decides what each row's reader may see, so a guessed record ID returns nothing. Server routes exist only for work that needs a secret.
- **One calculation engine** (`src/lib/engine`): pure functions of data and today's date. The same code produces dashboard figures, reports, alerts and advisor answers, so they can't disagree. It has no web dependency, so a native app could reuse it.
- **Two stores, one interface.** `LiveStore` syncs with Supabase; `DemoStore` keeps invented data in memory. A native client would add a third.
- **Pages are shells.** Financial data loads after sign-in and stays in memory. It isn't written to browser storage or cached by the service worker, so the app shows no figures offline.

## Shared editing
Each record has a `version`. A save names the version it started from. If your partner changed a different field meanwhile, both changes are kept. If you both changed the same field, you're shown both values and choose. Database triggers write the activity history, so no screen can skip it.

Deleting hides a record (`deleted_at`) and can be undone. Goal contributions are a ledger: entries are never edited, and an undo adds a reversal.

## How the main figures work
All are integer cents. Splits use exact integer math with rounding carried forward.

**Income and expenses.** Business accounts, transfers and card payments are excluded. A purchase counts once, on the day of purchase; paying the card is not a second expense. Refunds and reimbursements reduce spending. Business money becomes household income only when recorded as a distribution into a personal account.

**Runway.** Start with checking, cash and unrestricted savings, less card balances owed. Each day subtract bills due plus average everyday spending until the minimum reserve is reached. Transactions that paid a bill are left out of the everyday average, so nothing counts twice. With less than a full history it falls back to the budget and says so. "Essentials" keeps only essential bills and categories.

**Safe to spend.** Checking and cash, less card balances, unpaid bills in the period, the part of the emergency and minimum reserves that savings doesn't already cover, goal money sitting in checking, and planned savings not yet set aside; divided by days left. Expected income is never included. "Payday" always looks at least a week ahead, so rent due the day after payday isn't missed.

**Goals.** Saved is the sum of the ledger. The finish date uses planned contributions, or the recent pace when there's no plan. Money in an account can be set aside for only one goal; the database rejects more than the balance. Goals marked "just for tracking" are exempt.

**Debt.** Month-by-month amortization. Snowball pays the smallest balance first, avalanche the highest rate; freed-up payments roll to the next debt.

## Banks
1. The server creates a link token; Plaid's own window collects the bank sign-in.
2. The server exchanges the result for an access token, encrypts it (AES-256-GCM, tied to that connection) and stores it in a table no browser role can read.
3. Accounts arrive unshared. The person who connected them chooses which to share.
4. `/transactions/sync` runs with a saved cursor. The page of changes and the cursor commit in one database transaction, so an interrupted sync repeats safely. Pending charges become posted ones without duplicates, keeping your category and notes.
5. Webhooks are accepted only with a valid Plaid signature. The scheduler also syncs on each connection's interval.

## Scheduler
`/api/cron/tick` runs every five minutes: recurring dates, bank sync, net worth snapshots, reports, alert checks, then push delivery. Each job records a key such as `net_worth_snapshot:<household>:<date>`, so running twice does nothing twice. Alerts use the same idea, and are retried with growing delays.

## Tables
**People:** households, profiles, household_members, household_invitations, user_preferences, notification_preferences
**Banks:** financial_institutions, bank_connections, bank_connection_secrets, accounts, sync_logs
**Money in and out:** transactions, transaction_splits, transaction_rules, categories, income_sources, expected_income, income_allocation_rules, income_allocations
**Plans:** budget_periods, budgets, bills, bill_occurrences, bill_payments, subscriptions
**Goals:** financial_goals, goal_plans, goal_contributions, goal_allocations, goal_milestones, goal_adjustments
**Wealth:** assets, asset_valuations, liabilities, net_worth_snapshots
**Everything else:** financial_reports, household_meeting_notes, notifications, notification_deliveries, push_subscriptions, scheduled_jobs, audit_logs, rate_limits
