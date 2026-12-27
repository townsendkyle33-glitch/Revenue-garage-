import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';

const SCHEMA = `
CREATE TABLE IF NOT EXISTS products (
  id INTEGER PRIMARY KEY, name TEXT NOT NULL, category TEXT, why TEXT, angle TEXT, price TEXT,
  sources TEXT NOT NULL DEFAULT '[]', status TEXT NOT NULL DEFAULT 'new',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now')));
CREATE TABLE IF NOT EXISTS scripts (
  id INTEGER PRIMARY KEY, product_id INTEGER NOT NULL REFERENCES products(id),
  title TEXT, hook TEXT, voiceover TEXT, caption TEXT, shots TEXT, reference_notes TEXT, claims TEXT,
  video_prompt TEXT, status TEXT NOT NULL DEFAULT 'draft',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now')));
CREATE TABLE IF NOT EXISTS videos (
  id INTEGER PRIMARY KEY, script_id INTEGER NOT NULL REFERENCES scripts(id), run_id INTEGER,
  request_id TEXT, seconds INTEGER, file TEXT, remote_url TEXT, error TEXT,
  status TEXT NOT NULL DEFAULT 'submitting',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now')));
CREATE TABLE IF NOT EXISTS posts (
  id INTEGER PRIMARY KEY, video_id INTEGER NOT NULL REFERENCES videos(id), channel_id TEXT NOT NULL,
  channel_name TEXT, mode TEXT, buffer_id TEXT, status TEXT NOT NULL, error TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now')), UNIQUE(video_id, channel_id));
CREATE TABLE IF NOT EXISTS ledger (
  id INTEGER PRIMARY KEY, product_id INTEGER NOT NULL REFERENCES products(id),
  kind TEXT NOT NULL CHECK(kind IN ('revenue','cost')), cents INTEGER NOT NULL CHECK(cents > 0),
  date TEXT NOT NULL, note TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now')));
-- One row per paid Grok call. cost is dollars; estimated=1 means it is the amount
-- set aside, because xAI has not reported a real cost.
CREATE TABLE IF NOT EXISTS runs (
  id INTEGER PRIMARY KEY, bot TEXT NOT NULL, product_id INTEGER, status TEXT NOT NULL DEFAULT 'running',
  cost REAL NOT NULL, estimated INTEGER NOT NULL DEFAULT 1, error TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now')));
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
`;

export function openDb(dataDir) {
  fs.mkdirSync(path.join(dataDir, 'media'), { recursive: true });
  const raw = new DatabaseSync(path.join(dataDir, 'garage.db'));
  raw.exec('PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;');
  raw.exec(SCHEMA);
  // Columns added after the first release.
  const have = new Set(raw.prepare('PRAGMA table_info(products)').all().map((c) => c.name));
  if (!have.has('videos')) raw.exec("ALTER TABLE products ADD COLUMN videos TEXT NOT NULL DEFAULT '[]'");
  if (!have.has('photo')) raw.exec('ALTER TABLE products ADD COLUMN photo TEXT');
  // Work that was in flight when the server stopped. Videos with a request_id are resumed instead.
  raw.exec(`UPDATE runs SET status='failed', error='Server restarted during this run.'
              WHERE status='running' AND id NOT IN (SELECT run_id FROM videos WHERE status='rendering' AND run_id IS NOT NULL);
            UPDATE videos SET status='failed', error='Server restarted before xAI confirmed the job.' WHERE status='submitting';
            UPDATE posts SET status='unknown', error='Server restarted while sending. Check Buffer before retrying.' WHERE status='sending';`);
  return {
    all: (sql, ...a) => raw.prepare(sql).all(...a),
    get: (sql, ...a) => raw.prepare(sql).get(...a),
    run: (sql, ...a) => raw.prepare(sql).run(...a),
    insert(table, row) {
      const k = Object.keys(row);
      return Number(raw.prepare(`INSERT INTO ${table} (${k.join(',')}) VALUES (${k.map(() => '?').join(',')})`).run(...Object.values(row)).lastInsertRowid);
    },
    close: () => raw.close(),
  };
}
