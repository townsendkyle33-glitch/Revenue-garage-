import { loadConfig } from './config.js';
import { openDb } from './db.js';
import { createGrok } from './grok.js';
import { createBuffer } from './buffer.js';
import { createBots } from './bots.js';
import { createApp } from './app.js';

let cfg;
try { cfg = loadConfig(); } catch (e) { console.error(e.message); process.exit(1); }

const db = openDb(cfg.dataDir);
const grok = createGrok({ key: cfg.xaiKey, textModel: cfg.textModel, videoModel: cfg.videoModel });
const buffer = createBuffer({ key: cfg.bufferKey });
const bots = createBots({ cfg, db, grok, buffer });

bots.resume();
const tick = () => bots.autopilotTick().catch((e) => console.error('Autopilot:', e.message));
tick();
setInterval(tick, 10 * 60_000);

const app = createApp({ cfg, bots, buffer });
app.listen(cfg.port, cfg.host, () => console.log(`Control room: http://${cfg.host}:${cfg.port}`));
for (const s of ['SIGINT', 'SIGTERM']) process.on(s, () => process.exit(0));
