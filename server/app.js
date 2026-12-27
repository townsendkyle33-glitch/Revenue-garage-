import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { UserError } from './bots.js';

const PAGE = fs.readFileSync(new URL('./public/control.html', import.meta.url));
const MAX_BODY = 8 * 1024 * 1024;
const digest = (s) => crypto.createHash('sha256').update(s).digest();

async function readJson(req) {
  const chunks = []; let size = 0;
  for await (const c of req) {
    size += c.length;
    if (size > MAX_BODY) throw new UserError('That upload is too large.', 413);
    chunks.push(c);
  }
  let v;
  try { v = JSON.parse(Buffer.concat(chunks).toString() || '{}'); } catch { throw new UserError('Send valid JSON.'); }
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw new UserError('Send a JSON object.');
  return v;
}

function sendMedia(req, res, file) {
  let size;
  try { size = fs.statSync(file).size; } catch { return send(res, 404, { error: 'Not found.' }); }
  const headers = { 'content-type': file.endsWith('.jpg') ? 'image/jpeg' : 'video/mp4', 'accept-ranges': 'bytes', 'x-content-type-options': 'nosniff' };
  const m = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range || '');
  let start = 0, end = size - 1, status = 200;
  if (m) {
    start = Number(m[1]); end = m[2] ? Math.min(Number(m[2]), end) : end; status = 206;
    if (start > end) { res.writeHead(416, { 'content-range': `bytes */${size}` }); return res.end(); }
    headers['content-range'] = `bytes ${start}-${end}/${size}`;
  }
  res.writeHead(status, { ...headers, 'content-length': end - start + 1 });
  if (req.method === 'HEAD') return res.end();
  fs.createReadStream(file, { start, end }).on('error', () => res.destroy()).pipe(res);
}

function send(res, status, body) {
  res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' });
  res.end(JSON.stringify(body));
}

export function createApp({ cfg, bots, buffer }) {
  const want = digest(`Bearer ${cfg.adminToken}`);
  const routes = {
    'GET /api/state': () => bots.state(),
    'GET /api/channels': async () => (buffer.enabled ? buffer.tiktokChannels() : []),
    'POST /api/research': bots.research,
    'POST /api/products': bots.addProduct,
    'POST /api/photo': bots.savePhoto,
    'POST /api/scripts': bots.script,
    'POST /api/videos': bots.video,
    'POST /api/publish': bots.publish,
    'POST /api/status': bots.setStatus,
    'POST /api/ledger': bots.addMoney,
    'POST /api/ledger/delete': bots.deleteMoney,
    'POST /api/prompts': bots.savePrompt,
  };
  return http.createServer(async (req, res) => {
    try {
      const { pathname } = new URL(req.url, 'http://x');
      if (pathname === '/health') return send(res, 200, { ok: true });
      if (pathname === '/' && req.method === 'GET') {
        res.writeHead(200, {
          'content-type': 'text/html; charset=utf-8', 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer',
          'content-security-policy': "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; media-src 'self' blob: https:; img-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
        });
        return res.end(PAGE);
      }
      // No login here, because Buffer has to download these. The 128-bit random name is the protection.
      const media = /^\/media\/([a-f0-9]{32}\.(?:mp4|jpg))$/.exec(pathname);
      if (media && ['GET', 'HEAD'].includes(req.method)) return sendMedia(req, res, path.join(cfg.dataDir, 'media', media[1]));

      if (!crypto.timingSafeEqual(digest(req.headers.authorization || ''), want)) return send(res, 401, { error: 'Wrong password.' });
      const route = `${req.method} ${pathname}`;
      if (!Object.hasOwn(routes, route)) return send(res, 404, { error: 'Not found.' });
      send(res, 200, await routes[route](req.method === 'POST' ? await readJson(req) : {}));
    } catch (e) {
      if (!(e instanceof UserError)) console.error(e);
      if (!res.headersSent) send(res, e.status || 500, { error: e instanceof UserError ? e.message : 'Something broke on the server. See its log.' });
    }
  });
}
