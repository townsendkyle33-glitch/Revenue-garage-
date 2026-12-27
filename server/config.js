import path from 'node:path';

function num(env, key, fallback, min, max) {
  const raw = env[key];
  const n = raw === undefined || raw === '' ? fallback : Number(raw);
  if (!Number.isFinite(n) || n < min || n > max) throw new Error(`${key} must be a number from ${min} to ${max}.`);
  return n;
}

export function loadConfig(env = process.env) {
  const adminToken = env.ADMIN_TOKEN || '';
  if (adminToken.length < 16) throw new Error('Set ADMIN_TOKEN to a random password of at least 16 characters (see .env.example).');
  if (!env.XAI_API_KEY) throw new Error('Set XAI_API_KEY to your key from console.x.ai (see .env.example).');
  const publicUrl = (env.PUBLIC_URL || '').replace(/\/+$/, '');
  if (publicUrl && !publicUrl.startsWith('https://')) throw new Error('PUBLIC_URL must start with https://');
  return {
    adminToken,
    xaiKey: env.XAI_API_KEY,
    bufferKey: env.BUFFER_API_KEY || '',
    textModel: env.GROK_TEXT_MODEL || 'grok-4.3',
    videoModel: env.GROK_VIDEO_MODEL || 'grok-imagine-video-1.5-lite',
    dailyCap: num(env, 'DAILY_SPEND_CAP_USD', 5, 0, 10000),
    videoReserve: num(env, 'VIDEO_RESERVE_USD', 0.5, 0, 1000),
    publicUrl,
    autopilot: env.AUTOPILOT === '1',
    autopilotHour: num(env, 'AUTOPILOT_HOUR_UTC', 13, 0, 23),
    host: env.HOST || '127.0.0.1',
    port: num(env, 'PORT', 8787, 0, 65535),
    dataDir: path.resolve(env.DATA_DIR || './data'),
    pollMs: 5000,
  };
}
