const fs = require('fs');
const path = require('path');
const Database = require('better-sqlite3');

// Единая SQLite-база вместо набора JSON-файлов. better-sqlite3 синхронный, поэтому
// все сторы сохраняют прежний синхронный API и их вызывающий код менять не нужно.
const DATA_DIR = path.join(__dirname, '../../data');
const DB_PATH = process.env.DB_PATH || path.join(DATA_DIR, 'toolkit.db');

let db = null;

const SCHEMA = `
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY,
  username TEXT,
  first_name TEXT,
  last_name TEXT,
  language_code TEXT,
  is_premium INTEGER NOT NULL DEFAULT 0,
  first_seen_at TEXT NOT NULL,
  last_seen_at TEXT NOT NULL,
  actions_count INTEGER NOT NULL DEFAULT 0,
  operations_count INTEGER NOT NULL DEFAULT 0,
  blocked_bot INTEGER NOT NULL DEFAULT 0,
  blocked_at TEXT
);

CREATE TABLE IF NOT EXISTS economy (
  user_id TEXT PRIMARY KEY,
  balance INTEGER NOT NULL,
  last_accrual INTEGER NOT NULL,
  last_activity INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS feedback (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT,
  username TEXT,
  first_name TEXT,
  status TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS feedback_messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  feedback_id INTEGER NOT NULL REFERENCES feedback(id) ON DELETE CASCADE,
  author TEXT NOT NULL,
  text TEXT NOT NULL,
  at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_feedback_messages_fid ON feedback_messages(feedback_id);

CREATE TABLE IF NOT EXISTS error_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT,
  module TEXT,
  type TEXT,
  message TEXT,
  stack TEXT,
  status TEXT NOT NULL,
  fingerprint TEXT,
  created_at TEXT NOT NULL,
  context TEXT
);
CREATE INDEX IF NOT EXISTS idx_error_logs_fp ON error_logs(fingerprint);
CREATE INDEX IF NOT EXISTS idx_error_logs_created ON error_logs(created_at);

CREATE TABLE IF NOT EXISTS content_lists (
  key TEXT PRIMARY KEY,
  items TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS kv (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS web_tasks (
  id TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL,
  tool_id TEXT NOT NULL,
  tool_name TEXT NOT NULL,
  status TEXT NOT NULL,
  file_name TEXT,
  file_size INTEGER NOT NULL DEFAULT 0,
  params TEXT,
  text_input TEXT,
  url_input TEXT,
  uploads TEXT,
  result TEXT,
  error TEXT,
  work_dir TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  finished_at INTEGER,
  expires_at INTEGER,
  files_deleted INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_web_tasks_user ON web_tasks(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_web_tasks_status ON web_tasks(status);

CREATE TABLE IF NOT EXISTS chat_files (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  file_id TEXT NOT NULL,
  file_name TEXT NOT NULL,
  file_size INTEGER NOT NULL DEFAULT 0,
  mime_type TEXT,
  section TEXT,
  saved_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_chat_files_user ON chat_files(user_id, saved_at DESC);

CREATE TABLE IF NOT EXISTS admin_audit (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  admin_id INTEGER NOT NULL,
  action TEXT NOT NULL,
  target TEXT,
  details TEXT,
  at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_admin_audit_at ON admin_audit(at DESC);

-- Покер (схема версионируется в poker_meta.schema_version).
CREATE TABLE IF NOT EXISTS poker_meta (key TEXT PRIMARY KEY, value TEXT);
CREATE TABLE IF NOT EXISTS poker_tables (
  id TEXT PRIMARY KEY,
  code TEXT NOT NULL,
  host_id INTEGER NOT NULL,
  mode TEXT NOT NULL,
  sb INTEGER NOT NULL,
  bb INTEGER NOT NULL,
  seats INTEGER NOT NULL,
  turn_seconds INTEGER NOT NULL,
  bot_level TEXT,
  status TEXT NOT NULL DEFAULT 'open',
  created_at INTEGER NOT NULL,
  closed_at INTEGER
);
CREATE INDEX IF NOT EXISTS idx_poker_tables_status ON poker_tables(status, code);
CREATE TABLE IF NOT EXISTS poker_seats (
  table_id TEXT NOT NULL,
  seat INTEGER NOT NULL,
  user_id INTEGER,
  bot_id TEXT,
  name TEXT NOT NULL,
  stack INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'active',
  joined_at INTEGER NOT NULL,
  PRIMARY KEY (table_id, seat)
);
CREATE INDEX IF NOT EXISTS idx_poker_seats_user ON poker_seats(user_id);
CREATE TABLE IF NOT EXISTS poker_hands (
  id TEXT PRIMARY KEY,
  table_id TEXT NOT NULL,
  hand_no INTEGER NOT NULL,
  button INTEGER NOT NULL,
  board TEXT,
  deck TEXT,
  result TEXT,
  started_at INTEGER NOT NULL,
  ended_at INTEGER
);
CREATE INDEX IF NOT EXISTS idx_poker_hands_table ON poker_hands(table_id, hand_no);
CREATE TABLE IF NOT EXISTS poker_hand_players (
  hand_id TEXT NOT NULL,
  seat INTEGER NOT NULL,
  user_id INTEGER,
  bot_id TEXT,
  hole TEXT,
  invested INTEGER NOT NULL DEFAULT 0,
  won INTEGER NOT NULL DEFAULT 0,
  actions TEXT,
  PRIMARY KEY (hand_id, seat)
);
CREATE INDEX IF NOT EXISTS idx_poker_hp_user ON poker_hand_players(user_id);
CREATE TABLE IF NOT EXISTS poker_ledger (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  type TEXT NOT NULL,
  amount INTEGER NOT NULL,
  table_id TEXT,
  hand_id TEXT,
  mode TEXT,
  balance_before INTEGER,
  balance_after INTEGER,
  ts INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_poker_ledger_user ON poker_ledger(user_id, ts);
CREATE INDEX IF NOT EXISTS idx_poker_ledger_table ON poker_ledger(table_id);
CREATE TABLE IF NOT EXISTS poker_stats (
  user_id INTEGER PRIMARY KEY,
  hands INTEGER NOT NULL DEFAULT 0,
  wins INTEGER NOT NULL DEFAULT 0,
  net INTEGER NOT NULL DEFAULT 0,
  max_pot INTEGER NOT NULL DEFAULT 0,
  best_hand TEXT,
  best_score INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS poker_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS poker_flags (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL,
  users TEXT NOT NULL,
  table_id TEXT,
  detail TEXT,
  ts INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_poker_flags_ts ON poker_flags(ts);

-- Crash: раунды на общем балансе. crash_x100 - точка вылета ×100 (150 = 1.50x), известна только серверу до конца раунда.
CREATE TABLE IF NOT EXISTS crash_rounds (
  id TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL,
  bet INTEGER NOT NULL,
  crash_x100 INTEGER NOT NULL,
  salt TEXT NOT NULL,
  auto_x100 INTEGER,
  start_at INTEGER NOT NULL,
  end_at INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'running',
  cashed_x100 INTEGER,
  payout INTEGER NOT NULL DEFAULT 0,
  finished_at INTEGER
);
CREATE INDEX IF NOT EXISTS idx_crash_user ON crash_rounds(user_id, start_at DESC);
CREATE INDEX IF NOT EXISTS idx_crash_running ON crash_rounds(status, end_at);

-- Фейк-переписка: пользовательские обои чата (файлы лежат в data/fakechat/<user_id>/).
CREATE TABLE IF NOT EXISTS fakechat_wallpapers (
  id TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL,
  file TEXT NOT NULL,
  size INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_fakechat_wp_user ON fakechat_wallpapers(user_id, created_at DESC);

-- Счётчики Фейк-чата для админки: один ряд на день и исход.
CREATE TABLE IF NOT EXISTS fakechat_stats (
  day TEXT NOT NULL,
  outcome TEXT NOT NULL,
  n INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day, outcome)
);

-- Фейк-переписка: учёт бесплатных генераций. free_used - сколько бесплатных использовано за всё время (обычные пользователи),
-- week_start / week_used - окно в 7 дней и сколько бесплатных в нём потрачено (Premium).
CREATE TABLE IF NOT EXISTS fakechat_usage (
  user_id INTEGER PRIMARY KEY,
  free_used INTEGER NOT NULL DEFAULT 0,
  week_start INTEGER NOT NULL DEFAULT 0,
  week_used INTEGER NOT NULL DEFAULT 0
);

-- Подписка на бесплатные раздачи Epic Games: уведомление приходит в чат с ботом.
CREATE TABLE IF NOT EXISTS epic_subscriptions (
  user_id INTEGER PRIMARY KEY,
  created_at INTEGER NOT NULL,
  last_notified_at INTEGER
);

-- Раздачи, о которых уже сообщили (ключ = id игры + дата старта акции): повторно не уведомляем.
CREATE TABLE IF NOT EXISTS epic_seen_offers (
  offer_key TEXT PRIMARY KEY,
  title TEXT,
  seen_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS bans (
  user_id TEXT PRIMARY KEY,
  until INTEGER NOT NULL,
  strikes INTEGER NOT NULL DEFAULT 0,
  reason TEXT,
  updated_at INTEGER NOT NULL
);

-- Платежи Telegram Stars (Premium-подписка и донаты). charge_id уникален: повторная доставка апдейта не начислит дважды.
CREATE TABLE IF NOT EXISTS payments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  charge_id TEXT NOT NULL UNIQUE,
  user_id INTEGER NOT NULL,
  kind TEXT NOT NULL,
  amount INTEGER NOT NULL,
  currency TEXT NOT NULL,
  payload TEXT,
  recurring INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  method TEXT NOT NULL DEFAULT 'stars',   -- 'stars' | 'bank' (перевод на банку, подтверждается администратором вручную)
  status TEXT NOT NULL DEFAULT 'paid',    -- stars: 'paid'; bank: 'pending' -> 'approved' | 'rejected'
  comment TEXT,                           -- комментарий к переводу на банку, например «Прем для @username»
  thread_id INTEGER,                      -- переписка с пользователем по этому платежу (feedback.id)
  resolved_by INTEGER,
  resolved_at INTEGER
);
CREATE INDEX IF NOT EXISTS idx_payments_user ON payments(user_id, created_at DESC);
`;

function readLegacyJson(name) {
  const file = path.join(DATA_DIR, name);
  if (!fs.existsSync(file)) return { file, data: undefined };
  try {
    return { file, data: JSON.parse(fs.readFileSync(file, 'utf-8')) };
  } catch (err) {
    console.error(`⚠️ Миграция: не удалось прочитать ${name}:`, err.message);
    return { file, data: undefined };
  }
}

function markMigrated(file) {
  try {
    fs.renameSync(file, `${file}.migrated`);
  } catch (err) {
    console.error(`⚠️ Миграция: не удалось переименовать ${path.basename(file)}:`, err.message);
  }
}

/**
 * Одноразовый импорт старых JSON-файлов. Файл импортируется, только если соответствующая
 * таблица пуста, и после успешного импорта переименовывается в *.json.migrated (данные не теряются).
 */
function migrateFromJson(conn) {
  const isEmpty = (table) => conn.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n === 0;
  const done = [];

  if (isEmpty('users')) {
    const { file, data } = readLegacyJson('users.json');
    if (Array.isArray(data)) {
      const ins = conn.prepare(`INSERT OR IGNORE INTO users
        (id, username, first_name, last_name, language_code, is_premium, first_seen_at, last_seen_at, actions_count, operations_count)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
      conn.transaction(() => {
        data.forEach((u) => {
          if (!u?.id) return;
          const now = new Date().toISOString();
          ins.run(u.id, u.username || null, u.firstName || null, u.lastName || null, u.languageCode || null,
            u.isPremium ? 1 : 0, u.firstSeenAt || now, u.lastSeenAt || now, u.actionsCount || 0, u.operationsCount || 0);
        });
      })();
      done.push(file);
    }
  }

  if (isEmpty('economy')) {
    const { file, data } = readLegacyJson('economy.json');
    if (data && typeof data === 'object' && !Array.isArray(data)) {
      const ins = conn.prepare('INSERT OR IGNORE INTO economy (user_id, balance, last_accrual, last_activity) VALUES (?, ?, ?, ?)');
      const seen = conn.prepare('SELECT last_seen_at FROM users WHERE id = ?');
      const now = Date.now();
      const TWO_DAYS = 2 * 24 * 60 * 60 * 1000;
      conn.transaction(() => {
        Object.entries(data).forEach(([userId, entry]) => {
          const balance = typeof entry === 'number' ? entry : entry?.balance;
          if (typeof balance !== 'number') return;
          // Последняя активность - из таблицы пользователей (если есть), иначе "сейчас".
          const seenRow = seen.get(Number(userId));
          const parsed = seenRow ? Date.parse(seenRow.last_seen_at) : NaN;
          const lastActivity = Number.isFinite(parsed) ? Math.min(parsed, now) : now;
          // Старые записи не должны давать задним числом больше, чем окно активности (2 дня).
          const legacyAccrual = typeof entry?.lastAccrual === 'number' ? entry.lastAccrual : lastActivity;
          const lastAccrual = Math.min(now, Math.max(legacyAccrual, lastActivity - TWO_DAYS));
          ins.run(String(userId), Math.max(0, Math.round(balance)), lastAccrual, lastActivity);
        });
      })();
      done.push(file);
    }
  }

  if (isEmpty('feedback')) {
    const { file, data } = readLegacyJson('feedback.json');
    if (data) {
      const entries = Array.isArray(data)
        ? data.map((old, i) => ({
          id: i + 1,
          userId: old.userId,
          username: old.username,
          firstName: old.firstName,
          status: 'new',
          createdAt: old.createdAt,
          updatedAt: old.createdAt,
          messages: [{ from: 'user', text: old.text, at: old.createdAt }],
        }))
        : (Array.isArray(data.entries) ? data.entries : []);
      const insF = conn.prepare('INSERT OR IGNORE INTO feedback (id, user_id, username, first_name, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)');
      const insM = conn.prepare('INSERT INTO feedback_messages (feedback_id, author, text, at) VALUES (?, ?, ?, ?)');
      const now = new Date().toISOString();
      conn.transaction(() => {
        entries.forEach((e) => {
          insF.run(e.id, e.userId === undefined ? null : String(e.userId), e.username || null, e.firstName || null,
            e.status || 'new', e.createdAt || now, e.updatedAt || e.createdAt || now);
          (e.messages || []).forEach((m) => insM.run(e.id, m.from === 'admin' ? 'admin' : 'user', String(m.text || ''), m.at || now));
        });
      })();
      done.push(file);
    }
  }

  if (isEmpty('error_logs')) {
    const { file, data } = readLegacyJson('errorLogs.json');
    if (data) {
      const entries = Array.isArray(data) ? [] : (Array.isArray(data.entries) ? data.entries : []);
      const ins = conn.prepare(`INSERT OR IGNORE INTO error_logs
        (id, user_id, module, type, message, stack, status, fingerprint, created_at, context) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
      conn.transaction(() => {
        entries.forEach((e) => ins.run(e.id, e.userId === null || e.userId === undefined ? null : String(e.userId), e.module, e.type,
          e.message, e.stack || null, e.status || 'new', e.fingerprint, e.createdAt, JSON.stringify(e.context || {})));
      })();
      done.push(file);
    }
  }

  const insContent = conn.prepare('INSERT OR IGNORE INTO content_lists (key, items) VALUES (?, ?)');
  ['cities', 'hangmanWords', 'truth', 'dare'].forEach((key) => {
    const { file, data } = readLegacyJson(`content-${key}.json`);
    if (Array.isArray(data) && data.length) {
      insContent.run(key, JSON.stringify(data));
      done.push(file);
    }
  });

  const { file: availFile, data: avail } = readLegacyJson('toolAvailability.json');
  if (avail && typeof avail === 'object') {
    conn.prepare('INSERT OR IGNORE INTO kv (key, value) VALUES (?, ?)').run('toolAvailability', JSON.stringify(avail));
    done.push(availFile);
  }

  // Переименовываем только после успешного импорта всех таблиц.
  done.forEach(markMigrated);
  if (done.length) console.log(`📦 Данные из JSON перенесены в SQLite (${done.length} файл.)`);
}

/** Лёгкие миграции схемы для баз, созданных до появления Mini App. */
function ensureColumns(conn) {
  const userColumns = conn.prepare('PRAGMA table_info(users)').all().map((c) => c.name);
  if (!userColumns.includes('role_override')) {
    // 'premium' | 'default' | NULL. Роль admin так не выдаётся - только через ADMIN_ID в .env.
    conn.exec('ALTER TABLE users ADD COLUMN role_override TEXT');
  }
  if (!userColumns.includes('premium_until')) {
    // Конец оплаченного периода Premium-подписки (мс, UTC). Роль premium активна, пока premium_until > now.
    conn.exec('ALTER TABLE users ADD COLUMN premium_until INTEGER');
  }
  if (!userColumns.includes('premium_grant_until')) {
    // Конец срока Premium, выданного администратором «до даты» (мс, UTC). Отдельно от premium_until: оплаченная подписка не затрагивается.
    conn.exec('ALTER TABLE users ADD COLUMN premium_grant_until INTEGER');
  }
  const paymentColumns = conn.prepare('PRAGMA table_info(payments)').all().map((c) => c.name);
  [
    ['method', "TEXT NOT NULL DEFAULT 'stars'"],
    ['status', "TEXT NOT NULL DEFAULT 'paid'"],
    ['comment', 'TEXT'],
    ['thread_id', 'INTEGER'],
    ['resolved_by', 'INTEGER'],
    ['resolved_at', 'INTEGER'],
  ].forEach(([name, type]) => {
    if (!paymentColumns.includes(name)) conn.exec(`ALTER TABLE payments ADD COLUMN ${name} ${type}`);
  });
  conn.exec('CREATE INDEX IF NOT EXISTS idx_payments_status ON payments(status, created_at DESC)');
  const taskColumns = conn.prepare('PRAGMA table_info(web_tasks)').all().map((c) => c.name);
  if (!taskColumns.includes('uploads')) conn.exec('ALTER TABLE web_tasks ADD COLUMN uploads TEXT');
}

function getDb() {
  if (db) return db;

  fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });
  db = new Database(DB_PATH);
  db.pragma('journal_mode = WAL');
  db.pragma('synchronous = NORMAL');
  db.pragma('foreign_keys = ON');
  db.pragma('busy_timeout = 5000');
  db.exec(SCHEMA);
  ensureColumns(db);
  migrateFromJson(db);
  return db;
}

function closeDb() {
  if (db) {
    db.close();
    db = null;
  }
}

module.exports = { getDb, closeDb, DB_PATH, DATA_DIR };
