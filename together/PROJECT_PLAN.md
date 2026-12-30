# Project plan and status

As of December 30, 2026. "Built" means it works in the app with a real local database. It has not been put online.

## Phases

| Phase | Status | Left to do |
|---|---|---|
| 1. Foundation | Built and tested | |
| 2. Everyday finances | Built and tested | |
| 3. Forecasts, net worth, debt, reports | Built and tested | |
| 4. Bank connections | Built, **tested only against a stand-in for Plaid** | Try real Plaid Sandbox. Production waits for your approval |
| 5. Alerts and phone install | Built, **tested only against a stand-in for OneSignal** | Real alerts, and installing on both iPhones |
| 6. Advisor | Built-in answers tested. **AI answers never run against the live service** | Needs a key, if you want it |
| 7. Testing and deployment | Tests done | Deployment, which needs your accounts |

## Acceptance criteria

| # | Criterion | Status |
|---|---|---|
| 1 | Both can sign in independently | Demonstrated |
| 2 | Both reach the same household | Demonstrated |
| 3 | Both create and edit goals | Demonstrated |
| 4 | Personal goals visible to both | Demonstrated |
| 5 | One's contribution updates the other's open screen | Demonstrated |
| 6 | Themes don't affect each other | Demonstrated |
| 7 | Budgets and bills survive signing out | Demonstrated |
| 8 | Calculations pass automated tests | Demonstrated |
| 9 | Transfers don't inflate income or expenses | Demonstrated |
| 10 | Business balances stay out of spending money | Demonstrated |
| 11 | Plaid Sandbox connects and syncs | **Not yet.** Works against a stand-in only |
| 12 | Duplicate transactions prevented | Demonstrated, with stand-in bank data |
| 13 | Alerts reach both people | **Not yet on real phones.** Works against a stand-in only |
| 14 | Installs on an iPhone | **Not yet.** Everything needed is in place, but no iPhone was available |
| 15 | Outsiders can't reach household data | Demonstrated |
| 16 | Works without paid AI | Demonstrated |
| 17 | Unfinished integrations labeled | Demonstrated in the app and here |
| 18 | Demo data isolated | Demonstrated |
| 19 | Financial data can be exported | Demonstrated |
| 20 | Setup and maintenance docs | Written. The hosted steps haven't been walked through on real accounts |

## Next
1. Follow [SETUP.md](SETUP.md) steps 1 to 5, and use manual accounts for a week or two.
2. Install on both iPhones and check criterion 14.
3. Connect Plaid Sandbox and check criterion 11.
4. Turn on alerts and check criterion 13.
5. Decide on real bank connections.

## Known limits
- One household per installation, two members.
- US dollars, and dates in US order.
- Runway and debt forecasts stop at a fixed horizon and say so when they reach it.
- Bank connections don't bring in loan rates or investment holdings. Enter those by hand.
- The app shows no figures offline, on purpose.
- Not reviewed by an independent security specialist.

## Not planned
Moving money in any form, full business accounting, and public sign-up.
