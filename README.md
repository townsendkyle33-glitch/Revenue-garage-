# Revenue Garage

Command center for the Revenue Garage businesses. One goal: **$100,000 a month in real, collected cash.**

## What's here

`index.html` is the dashboard: one page with no build step. `server/` is the TikTok bot backend (see below).

- **Goal bar**: verified cash this month vs. the monthly goal, sales closed, average per sale, and how much is needed per day for the rest of the month.
- **The bays**: one card per business, each with a status (Live / Pilot / Off) and one next action.
  - The Pipeline: water filtration sales & lead gen
  - The Craftsman: Etsy
  - The Trendsetter: TikTok / social commerce
  - The Quant: trading research, **paper only**. It never counts toward real cash.
- **The Pipeline funnel**: leads → contacted → appointments set → sat → sales → cash collected, with conversion rates.
- **Road to the goal**: how many sales, appointments and leads the goal takes, worked out from your own conversion rates once you've logged enough. Until then it uses labeled assumptions.
- **Activity log**: every entry, by month. Tap × twice to delete.

## Rules the numbers follow

- Only **cash collected** counts as verified cash. Sales, appointments and leads are counted, but they aren't money.
- Paper trading is never added to real cash.
- No number is invented. Everything on the page comes from something you logged.

## Where data is saved

- **Live page on claude.ai**: entries are saved to your account and sync across devices. Only you (and anyone you make an Editor) can see or change them.
- **Opened as a plain file / other hosting**: entries are saved in that browser only.

## The bots (`server/`)

A Node server with a password-protected control room. Grok is the engine; no packages to install.

| Bot | What it does | Waits for you? |
| --- | --- | --- |
| Research | Grok searches the web and X for products influencers already sell (or early risers), and saves its sources and video links. Links that weren't in its search results are marked unconfirmed | No |
| Creative | Writes an original script, optionally from a reference video (six still frames, no sound) or transcript | No |
| Video | Renders one vertical clip, 5 to 15 seconds, starting from your photo of the real product if you added one | You approve the script and click Render |
| Publishing | Sends the video to a TikTok account through Buffer, labeled AI-generated | You approve the video and click |
| Revenue | Profit per product from money you log, plus Grok costs; calls scale, test or cut by fixed rules | You log the money |

### Run it

Needs Node 22.13 or newer.

1. Copy `.env.example` to `.env` and fill in `ADMIN_TOKEN` and `XAI_API_KEY`. Add `BUFFER_API_KEY` for publishing.
2. `npm start`, then open http://127.0.0.1:8787 and sign in with your `ADMIN_TOKEN`.
3. `npm test` runs the tests. They never call Grok or Buffer.

To run it 24/7, deploy the `Dockerfile` to any host that gives you https and a persistent disk mounted at `/data`. Set the same variables as secrets there, and set `PUBLIC_URL` to the site's address.

### Safety rules

- Keys live only in the server's environment, never in a page or in git.
- `DAILY_SPEND_CAP_USD` stops Grok calls for the day (UTC). Money is set aside before each call. If xAI doesn't report a video's cost, the set-aside amount (`VIDEO_RESERVE_USD`) is counted, so set it at or above the real price.
- `AUTOPILOT=1` researches and drafts two scripts a day. It never renders or publishes.
- Finished videos are reachable by anyone who has their long random link, because Buffer has to download them.

## Not built yet

- The Pipeline agents (lead finding, follow-up, booking).
- Automatic sales import from TikTok Shop, and a link from the bots' ledger to the dashboard. Log money in each for now.
- Multi-clip editing. Each video is a single clip.
- Buffer stops accepting video links on April 14, 2027; `server/buffer.js` must switch to asset uploads before then.
- The 3D garage and 2D "Revenue World" concepts from the earlier build live on the desktop and haven't been brought over.
