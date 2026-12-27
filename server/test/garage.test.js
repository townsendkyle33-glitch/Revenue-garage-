import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { loadConfig } from '../config.js';
import { openDb } from '../db.js';
import { createGrok } from '../grok.js';
import { createBuffer } from '../buffer.js';
import { createBots, verdict } from '../bots.js';
import { createApp } from '../app.js';

const TOKEN = 'test-password-1234567890';
const reply = (body, status = 200) => new Response(JSON.stringify(body), { status });
const answer = (data, extra = []) => reply({
  status: 'completed', usage: { cost_in_usd_ticks: 1e8 },
  output: [...extra, { type: 'message', content: [{ type: 'output_text', text: JSON.stringify(data) }] }],
});
const SCRIPT = { title: 'T', hook: 'H', voiceover: 'V', caption: 'C', shots: ['a'], reference_notes: 'n', claims_to_check: [], video_prompt: 'P' };

// A garage wired to a fake internet. `routes` maps "METHOD url" prefixes to handlers.
async function garage(t, routes = {}, env = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'garage-'));
  const cfg = { ...loadConfig({ ADMIN_TOKEN: TOKEN, XAI_API_KEY: 'k', BUFFER_API_KEY: 'b', DATA_DIR: dir, ...env }), pollMs: 1 };
  const calls = [];
  const fetchFn = async (url, o = {}) => {
    const key = `${o.method || 'GET'} ${url}`, body = o.body && JSON.parse(o.body);
    calls.push({ key, body });
    const hit = Object.keys(routes).find((r) => key.startsWith(r));
    if (!hit) throw new Error(`unexpected call: ${key}`);
    return routes[hit](body);
  };
  const db = openDb(dir), grok = createGrok({ key: 'k', textModel: 'm', videoModel: 'v', fetchFn }), buffer = createBuffer({ key: cfg.bufferKey, fetchFn });
  const bots = createBots({ cfg, db, grok, buffer, fetchFn, log() {} });
  t.after(() => { db.close(); fs.rmSync(dir, { recursive: true }); });
  return { cfg, db, bots, buffer, calls, dir };
}
const bufferFake = (result) => ({ 'POST https://api.buffer.com': (b) => {
  if (b.query.includes('organizations')) return reply({ data: { account: { organizations: [{ id: 'o' }] } } });
  if (b.query.includes('channels')) return reply({ data: { channels: [{ id: 'c1', name: 'acct', service: 'tiktok' }, { id: 'x', name: 'tw', service: 'twitter' }] } });
  return result();
} });
const approvedVideo = (g) => {
  const p = g.bots.addProduct({ name: 'Mug' }).id;
  const s = g.db.insert('scripts', { product_id: p, caption: 'C', video_prompt: 'P', status: 'approved' });
  return g.db.insert('videos', { script_id: s, status: 'approved', remote_url: 'https://v/x.mp4' });
};

test('refuses to start without a strong password or a key', () => {
  assert.throws(() => loadConfig({ ADMIN_TOKEN: 'short', XAI_API_KEY: 'k' }), /ADMIN_TOKEN/);
  assert.throws(() => loadConfig({ ADMIN_TOKEN: TOKEN }), /XAI_API_KEY/);
});

test('research saves products, records real cost and flags links Grok never retrieved', async (t) => {
  const g = await garage(t, { 'POST https://api.x.ai/v1/responses': () => answer(
    { products: [{ name: 'Lamp', category: 'home', price: 'not found', why: 'w', angle: 'a', sources: ['https://real/1', 'https://made-up/2', 'javascript:alert(1)'] }] },
    [{ type: 'web_search_call', action: { sources: [{ url: 'https://real/1' }] } }]) });
  g.bots.research({}); await g.bots.idle();
  const s = g.bots.state();
  assert.deepEqual(s.products[0].sources, [{ url: 'https://real/1', confirmed: true }, { url: 'https://made-up/2', confirmed: false }]);
  assert.equal(s.spend.today, 0.01);
});

test('daily cap blocks a call before any money is spent, even with parallel runs', async (t) => {
  const g = await garage(t, { 'POST https://api.x.ai/v1/responses': () => answer({ products: [] }) }, { DAILY_SPEND_CAP_USD: '0.6' });
  g.bots.research({});
  assert.throws(() => g.bots.research({}), /Daily cap/);
  await g.bots.idle();
  assert.equal(g.calls.length, 1);
});

test('a rejected call costs nothing; a lost connection keeps the money set aside', async (t) => {
  let mode = 'reject';
  const g = await garage(t, { 'POST https://api.x.ai/v1/responses': () => { if (mode === 'reject') return reply({ error: 'bad' }, 400); throw new Error('reset'); } });
  g.bots.research({}); await g.bots.idle(); assert.equal(g.bots.state().spend.today, 0);
  mode = 'drop'; g.bots.research({}); await g.bots.idle(); assert.equal(g.bots.state().spend.today, 0.5);
});

test('script to video: needs approval, renders, downloads the file', async (t) => {
  let polls = 0;
  const g = await garage(t, {
    'POST https://api.x.ai/v1/responses': () => answer(SCRIPT),
    'POST https://api.x.ai/v1/videos/generations': () => reply({ request_id: 'r1' }),
    'GET https://api.x.ai/v1/videos/r1': () => { polls++; if (polls === 1) throw new Error('blip'); if (polls === 2) return reply({ error: 'slow down' }, 429); return reply(polls < 4 ? { status: 'pending' } : { status: 'done', video: { url: 'https://v/x.mp4' } }); },
    'GET https://v/x.mp4': () => new Response('mp4data'),
  });
  g.bots.script({ product_id: g.bots.addProduct({ name: 'Mug' }).id }); await g.bots.idle();
  assert.throws(() => g.bots.video({ script_id: 1 }), /Approve the script/);
  g.bots.setStatus({ type: 'scripts', id: 1, status: 'approved' });
  g.bots.video({ script_id: 1 });
  assert.throws(() => g.bots.video({ script_id: 1 }), /already rendering/);
  await g.bots.idle();
  const v = g.bots.state().videos[0];
  assert.equal(v.status, 'ready');
  assert.equal(fs.readFileSync(path.join(g.dir, 'media', v.file), 'utf8'), 'mp4data');
  assert.equal(g.bots.state().runs[0].estimated, 1); // xAI reported no cost, so the amount set aside stays
});

test('publishing defaults to a draft, always carries the AI label, and never sends twice', async (t) => {
  const g = await garage(t, bufferFake(() => reply({ data: { createPost: { __typename: 'PostActionSuccess', post: { id: 'p', status: 'draft' } } } })));
  const video_id = approvedVideo(g);
  await assert.rejects(g.bots.publish({ video_id, channel_id: 'c1' }), /promotes/);
  await assert.rejects(g.bots.publish({ video_id, channel_id: 'x', promotes: 'own' }), /not connected/);
  await g.bots.publish({ video_id, channel_id: 'c1', promotes: 'own' });
  const { input } = g.calls.at(-1).body.variables;
  assert.equal(input.saveToDraft, true);
  assert.deepEqual(input.metadata.tiktok, { isAiGenerated: true, isBrandOrganic: true, isBrandedContent: false });
  await assert.rejects(g.bots.publish({ video_id, channel_id: 'c1', promotes: 'own' }), /Already sent/);
});

test('a refused post can be retried; a lost connection cannot', async (t) => {
  let result = () => reply({ data: { createPost: { __typename: 'InvalidInputError', message: 'nope' } } });
  const g = await garage(t, bufferFake(() => result()));
  const args = { video_id: approvedVideo(g), channel_id: 'c1', promotes: 'none' };
  await assert.rejects(g.bots.publish(args), /nope/);
  result = () => { throw new Error('reset'); };
  await assert.rejects(g.bots.publish(args), /check Buffer/);
  await assert.rejects(g.bots.publish(args), /Already sent/);
});

test('profit counts logged money and Grok cost', async (t) => {
  const g = await garage(t);
  const product_id = g.bots.addProduct({ name: 'Mug' }).id;
  g.bots.addMoney({ product_id, kind: 'revenue', amount: '200', date: '2026-12-01' });
  g.bots.addMoney({ product_id, kind: 'cost', amount: '50.10', date: '2026-12-01' });
  g.db.insert('runs', { bot: 'video', product_id, cost: 2 });
  const [r] = g.bots.report();
  assert.equal(r.profit.toFixed(2), '147.90'); assert.equal(r.verdict, 'scale');
  assert.equal(verdict(10, 40), 'cut'); assert.equal(verdict(5, 1), 'test');
  assert.throws(() => g.bots.addMoney({ product_id, kind: 'revenue', amount: '-5', date: '2026-12-01' }), /above zero/);
});

test('autopilot runs once a day and only drafts', async (t) => {
  const g = await garage(t, { 'POST https://api.x.ai/v1/responses': (b) => (b.tools ? answer({ products: [1, 2, 3].map((n) => ({ name: 'P' + n, category: '', price: '', why: '', angle: '', sources: [] })) }) : answer(SCRIPT)) }, { AUTOPILOT: '1' });
  assert.equal(await g.bots.autopilotTick(new Date('2026-12-27T12:00:00Z')), false);
  assert.equal(await g.bots.autopilotTick(new Date('2026-12-27T13:00:00Z')), true);
  assert.equal(await g.bots.autopilotTick(new Date('2026-12-27T14:00:00Z')), false);
  const s = g.bots.state();
  assert.deepEqual([s.scripts.length, s.scripts[0].status, s.videos.length, s.posts.length], [2, 'draft', 0, 0]);
});

test('restart keeps rendering videos and never re-sends an unfinished post', async (t) => {
  const g = await garage(t);
  const v = approvedVideo(g), run = g.db.insert('runs', { bot: 'video', cost: 2 });
  g.db.run("UPDATE videos SET status='rendering', request_id='r', run_id=? WHERE id=?", run, v);
  g.db.insert('posts', { video_id: v, channel_id: 'c1', status: 'sending' });
  const db2 = openDb(g.dir); t.after(() => db2.close());
  assert.equal(db2.get('SELECT status FROM videos').status, 'rendering');
  assert.equal(db2.get('SELECT status FROM runs').status, 'running');
  assert.equal(db2.get('SELECT status FROM posts').status, 'unknown');
});

test('HTTP: the API needs the password, and media serves ranges only for real files', async (t) => {
  const g = await garage(t);
  const app = createApp({ cfg: g.cfg, bots: g.bots, buffer: g.buffer }).listen(0, '127.0.0.1');
  await new Promise((r) => app.once('listening', r)); t.after(() => app.close());
  const base = `http://127.0.0.1:${app.address().port}`, auth = { authorization: `Bearer ${TOKEN}` };
  assert.equal((await fetch(base + '/api/state')).status, 401);
  assert.equal((await fetch(base + '/api/state', { headers: { authorization: 'Bearer nope' } })).status, 401);
  const ok = await fetch(base + '/api/state', { headers: auth });
  assert.equal(ok.status, 200); assert.ok(!(await ok.text()).includes(TOKEN));
  assert.equal((await fetch(base + '/api/research', { method: 'POST', headers: auth, body: '{' })).status, 400);
  assert.equal((await fetch(base + '/media/..%2fgarage.db')).status, 401);
  const f = 'a'.repeat(32) + '.mp4'; fs.writeFileSync(path.join(g.dir, 'media', f), '0123456789');
  const part = await fetch(`${base}/media/${f}`, { headers: { range: 'bytes=2-4' } });
  assert.equal(part.status, 206); assert.equal(await part.text(), '234');
});

test('influencer videos are confirmed only when search returned that exact video', async (t) => {
  const g = await garage(t, { 'POST https://api.x.ai/v1/responses': () => answer(
    { products: [{ name: 'Mat', category: '', price: '', why: '', angle: '', sources: [], videos: [
      { url: 'https://www.tiktok.com/@wrong/video/1', creator: 'x' }, { url: 'https://www.tiktok.com/@b/video/2', creator: 'b' }, { url: 'javascript:1', creator: 'x' }] }] },
    [{ type: 'web_search_call', action: { sources: [{ url: 'https://www.tiktok.com/@real/video/1?lang=en' }] } }]) });
  g.bots.research({ mode: 'creators' }); await g.bots.idle();
  assert.deepEqual(g.bots.state().products[0].videos, [
    { url: 'https://www.tiktok.com/@real/video/1', creator: 'real', confirmed: true },
    { url: 'https://www.tiktok.com/@b/video/2', creator: 'b', confirmed: false }]);
  assert.throws(() => g.bots.research({ mode: 'nope' }), /Unknown research/);
});

test('a product photo is sent to both the script writer and the video renderer', async (t) => {
  const g = await garage(t, {
    'POST https://api.x.ai/v1/responses': () => answer(SCRIPT),
    'POST https://api.x.ai/v1/videos/generations': () => reply({ error: 'stop here' }, 400),
  });
  const product_id = g.bots.addProduct({ name: 'Mug' }).id, image = 'data:image/jpeg;base64,/9j/AAAA';
  assert.throws(() => g.bots.savePhoto({ product_id, image: 'data:image/png;base64,AAAA' }), /JPEG/);
  const first = g.bots.savePhoto({ product_id, image }).photo;
  g.bots.savePhoto({ product_id, image });
  assert.ok(!fs.existsSync(path.join(g.dir, 'media', first)));
  g.bots.script({ product_id }); await g.bots.idle();
  assert.equal(g.calls[0].body.input[1].content[1].image_url, image);
  g.bots.setStatus({ type: 'scripts', id: 1, status: 'approved' });
  g.bots.video({ script_id: 1 }); await g.bots.idle();
  assert.equal(g.calls[1].body.image.url, image);
  assert.equal(g.bots.state().videos[0].status, 'failed');
});

test('opens a database made by the first release', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'garage-')); t.after(() => fs.rmSync(dir, { recursive: true }));
  let db = openDb(dir); db.run('ALTER TABLE products DROP COLUMN videos'); db.run('ALTER TABLE products DROP COLUMN photo'); db.insert('products', { name: 'Old' }); db.close();
  db = openDb(dir); assert.equal(db.get('SELECT videos FROM products').videos, '[]'); db.close();
});
