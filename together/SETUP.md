# Putting it online

Everything here is done by you, in your own accounts. Steps 1 to 5 give you a working app at no cost. Steps 6 to 8 are optional and can wait.

Never paste keys or bank details into a chat, an email or the repository.

## Costs
Checked December 30, 2026. Confirm on each site before paying for anything.

| Service | Needed for | Cost |
|---|---|---|
| Supabase | Database and sign-in | Free to start. The free plan pauses after a week without use and has no automatic backups. **Pro is $25 a month** and adds daily backups. [Pricing](https://supabase.com/pricing). Recommended once your real figures are in it |
| Vercel | Hosting | Hobby plan, free for personal use |
| Plaid | Bank connections (optional) | Sandbox is free. The Trial plan covers 10 real bank connections; removing one doesn't free its place. After that you pay for use, at rates shown only in your Plaid Dashboard. [Billing](https://plaid.com/docs/account/billing/), [Trial plan](https://support.plaid.com/hc/en-us/articles/39994173227159-What-is-the-Plaid-Trial-plan) |
| OneSignal | Phone alerts (optional) | Has a free plan. Check that its limits suit you |
| Anthropic | AI answers (optional) | Pay per use: $4 per million tokens in and $20 per million out for the default model |

## 1. Make the repository private
GitHub > the repository > Settings > General > Danger Zone > Change visibility. The code holds no financial data or keys, but there's no reason to show strangers how your finances app is built.

## 2. Create the database
1. At [supabase.com](https://supabase.com), create a project. Save the database password in a password manager.
2. On your computer, in this folder:
   ```bash
   npm install
   npx supabase login
   npx supabase link --project-ref <the ID in your project's address>
   npx supabase db push
   ```
3. In **Authentication > Sign In / Providers**, turn **off** "Allow new users to sign up", and leave Email on. This matters: it's what keeps strangers out. Set the minimum password length to 12.
4. In **Authentication > URL Configuration**, set the Site URL to your app's address (from step 3) and add `https://<your address>/auth/callback` under Redirect URLs.
5. In **Authentication > Emails**, paste the contents of `supabase/templates/code.html` into both the **Magic link** and **Reset password** templates. Without this, emails contain a link instead of the 6-digit code the app asks for.
6. Supabase's built-in email is meant for testing and allows only a few messages an hour. That's enough for two people who mostly use passwords. For reliability, add your own SMTP service on the same page.

## 3. Put the app online
1. At [vercel.com](https://vercel.com), import the repository. Set **Root Directory** to `together`.
2. Add the required variables from [.env.example](.env.example). For `APP_URL`, use the address Vercel gives you.
3. Deploy. If the address changes later, update `APP_URL` and Supabase's URL settings.

Setting environment variables only for *Production* keeps preview deployments away from your real data. Recommended.

## 4. Turn on the scheduler
Bills, alerts, reports, net worth history and bank updates depend on this. In Supabase, open **SQL Editor** and run the following with your two values filled in:

```sql
create extension if not exists pg_cron;
create extension if not exists pg_net;
select vault.create_secret('https://<your address>/api/cron/tick', 'together_tick_url');
select vault.create_secret('<your CRON_SECRET>', 'together_cron_secret');
select cron.schedule('together-tick', '*/5 * * * *', $$
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'together_tick_url'),
    headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization',
      'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'together_cron_secret')),
    body := '{}'::jsonb, timeout_milliseconds := 60000);
$$);
```

After five minutes, check it with `select status_code, content from net._http_response order by id desc limit 3;`. You want 200. A 401 means the secret doesn't match Vercel's.

## 5. Create your two accounts
1. Open `https://<your address>/setup`, enter `SETUP_TOKEN`, and create the household and the first person. The page then stops working.
2. During the guided setup, or later in Settings > Household, invite your partner by email address. The app shows a link; send it to them yourself. It works once and expires in 7 days.
3. Both of you: turn on two-step sign-in under Settings > Security.
4. Remove `SETUP_TOKEN` from Vercel.

### On each iPhone or iPad
1. Open the address in **Safari**, tap Share, then **Add to Home Screen**.
2. Open the app from its new icon and sign in there. The installed app has its own sign-in.
3. Alerts need step 7 and iOS 16.4 or later. In the installed app, go to Settings > Notifications and turn them on.

The app works fully from here with manual accounts and CSV files from your bank.

## 6. Bank connections (optional)
**Start with Plaid's test banks.** This app has been tested only against a stand-in for Plaid, so this is the first check with the real service.
1. Create a free account at [dashboard.plaid.com](https://dashboard.plaid.com). Under Developers > Keys, copy the client ID and **Sandbox** secret into Vercel's variables. Set `PLAID_ENV=sandbox` and redeploy.
2. Under Developers > API, add `https://<your address>/app/accounts` as an allowed redirect URI, and set `PLAID_REDIRECT_URI` to the same value.
3. In Accounts, choose "Connect a bank". Sign in with Plaid's test user `user_good`, password `pass_good`. The app marks these connections "(test)".
4. Disconnect with "Also delete its accounts and transactions" when you're done, so invented figures don't mix with yours.

**Then real banks, only when you decide to.** Before switching:
- [ ] Sandbox worked, including a second sync.
- [ ] You've requested production access or the Trial plan in the Plaid Dashboard and read what it costs. Plaid asks for your details, how you'll use the data, and answers about security. Answer for yourselves as a private, two-person app.
- [ ] You've checked that your banks are supported. Search for them in the Plaid Dashboard. Some large banks need extra registration before they work in production, and that can take time.
- [ ] You need no more than the plan's number of connections. Each sign-in at each bank counts as one.
- [ ] You're on a Supabase plan with backups, or you make your own.

Then set `PLAID_ENV=production`, the **Production** secret, and `PLAID_PRODUCTION_APPROVED=true`, and redeploy. Production stays off without that last value. Leave `PLAID_ENABLE_REFRESH` empty unless your plan includes it.

## 7. Phone alerts (optional)
This app has been tested only against a stand-in for OneSignal.
1. At [onesignal.com](https://onesignal.com), create an app and add the **Web** platform, using a custom code integration. Enter your address.
2. For the service worker, set the path to `/push/onesignal/`, the filename to `OneSignalSDKWorker.js` and the scope to `/push/onesignal/`.
3. Under Settings > Keys & IDs, copy the App ID and create an App API key.
4. Turn on [Identity Verification](https://documentation.onesignal.com/docs/en/identity-verification), create a key and put its private key in `ONESIGNAL_IDENTITY_PRIVATE_KEY`. Without it, someone who learned your user ID could register for your alerts.
5. Add the three variables, redeploy, then in the installed app open Settings > Notifications, turn alerts on and tap Send a test.

## 8. AI answers (optional)
The Advisor already answers common questions with no AI. To add conversational answers, create a key at [platform.claude.com](https://platform.claude.com), set `ANTHROPIC_API_KEY`, redeploy, and turn on "Let AI answer questions in Advisor" in Settings > Household. The default model requires Anthropic to keep requests for 30 days. If a request is declined by its safety checks, it can be retried on another Claude model automatically. This has not been run against the live service.

## Keeping it running
| When | Do |
|---|---|
| Weekly | Glance at Accounts for a bank that needs signing in again |
| Monthly | Make a backup. Run `npm audit` |
| Every few months | Update packages, run every test (see README), then deploy |
| Before any database change | Back up, then `npx supabase db push` |

## When something's wrong
| You see | Try |
|---|---|
| "Set SETUP_TOKEN…" | The value is missing or under 20 characters. Redeploy after adding it |
| An email with a link, not a code | Step 2.5 |
| No new reports, alerts or bank updates | Step 4's check. A paused Supabase project also stops them |
| "Connect a bank" is missing | A Plaid value or `TOKEN_ENCRYPTION_KEY` is missing, or production isn't approved |
| No alerts on an iPhone | It must be opened from the home screen icon. Check quiet hours |
| Buttons fail with "not allowed" | `APP_URL` doesn't match the address you're using |
