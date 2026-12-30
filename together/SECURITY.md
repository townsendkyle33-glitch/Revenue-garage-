# Security

This app has **not** been independently audited. It isn't certified against any standard, and nothing here claims otherwise. This page says what is built and tested, and what you're responsible for.

## What protects your data

| Risk | Protection |
|---|---|
| A stranger signs up | Public sign-up is off. The first account needs `SETUP_TOKEN` and works only while no household exists. The second needs an invitation link you share, which works once, expires in 7 days and is stored only as a hash |
| Someone guesses a record ID | Row-level security on every table checks household membership. Links between records must belong to the same household |
| A stolen password | Optional two-step sign-in. Once on, the *database* returns nothing to a session without the code, not only the screen |
| A leaked database copy | Bank access tokens are encrypted with a key kept outside the database. Bank sign-ins are never collected |
| A partner sees an account too early | Connected accounts start private. Their transactions, history entries and alerts stay hidden until shared |
| Forged bank messages | Plaid's signature, body hash and age are checked on each webhook |
| Attacks through the page | A strict content security policy with a new code on every request, no framing, and origin checks on every change |
| Guessing and flooding | Rate limits on setup, invitations, deletion, bank and advisor routes. Supabase limits sign-in attempts |
| A lost or borrowed phone | No financial data is stored on the device. Lock-screen alerts hide amounts unless you change that. "Sign out everywhere else" is in Settings |
| Uploads | Private storage, 5 MB, images and PDF only, opened through short-lived links |
| The AI provider | Off until a key is set and the household turns it on. It gets your question and calculated totals, plus names of goals, bills, categories and merchants. It never gets bank logins, tokens, account numbers or email addresses. It can only suggest changes, which you confirm |

Money can't be moved: no payment or transfer product is requested from Plaid, and no code calls one.

## Know before you rely on it
- **Both of you have equal power.** Either can edit, export or delete everything shared. That's by design.
- **The secret key opens everything.** Anyone with `SUPABASE_SECRET_KEY`, your Supabase login or your Vercel login can read your data. Turn on two-step sign-in for both services, and for GitHub.
- **Hosts can see data.** Supabase stores it encrypted at rest but not end-to-end. OneSignal sees alert text.
- **Unsharing isn't unseeing.** Hiding an account later doesn't undo what your partner already saw or exported.
- Exports are plain files. Store them somewhere private.

## Backups and recovery
Supabase's free plan has **no automatic backups**. Either use the Pro plan (daily, kept 7 days) or make your own:

```bash
npx supabase link --project-ref <your project>      # once
npx supabase db dump --linked --data-only --use-copy -x storage.buckets -x storage.objects -f backup.sql
```

Run it monthly and before any change. The file contains everything, including password hashes, so store it encrypted. Keep `TOKEN_ENCRYPTION_KEY` in a password manager, separately.

To restore into a new, empty project:

```bash
npx supabase link --project-ref <new project>
npx supabase db push                                 # builds the tables
psql "<new connection string>" --single-transaction -v ON_ERROR_STOP=1 -f backup.sql
```

Then point the environment variables at the new project and redo the scheduler step in SETUP.md. This was rehearsed on a local database on December 30, 2026: the data matched and sign-in worked. It has not been rehearsed on a hosted project, so **try it once** before you rely on it. Profile pictures and receipts aren't in the backup. Settings > Your data > Export gives a readable copy, not a restorable one.

## If something goes wrong
1. **Lost phone:** sign in elsewhere, Settings > Security > "Sign out everywhere else", then change your password.
2. **Leaked secret key:** Supabase > API keys, create a new secret key, update Vercel, redeploy, delete the old one.
3. **Leaked `TOKEN_ENCRYPTION_KEY`:** disconnect every bank in the app, replace the key, reconnect.
4. **Suspicious bank connection:** Disconnect in Accounts, which revokes access at Plaid. Also revoke it from your bank's website.
5. **Lost authenticator:** Supabase > Authentication > Users, open the person and remove their factor.

## Leaving
Settings > Your data exports everything, or deletes the household: banks are disconnected, then records, files and both sign-ins are erased. Supabase backups may keep a copy until they expire.

## For maintainers
`npm audit` reported no known vulnerabilities on December 30, 2026. Repeat it monthly. Never commit `.env*` files other than `.env.example`.
