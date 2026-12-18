const os = require('os');
const path = require('path');
const fs = require('fs');

/** Чистая SQLite-база на один тестовый файл. Вызывать ДО первого require() модулей проекта, которые трогают базу. */
function useTempDb(name = 'test') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `toolkit-${name}-`));
  process.env.DB_PATH = path.join(dir, 'test.db');
  process.env.ADMIN_ID = process.env.ADMIN_ID || '1';
  return dir;
}

/** Создаёт пользователя; premium: true - Premium выдан бессрочно. */
function addUser(db, id, { premium = false } = {}) {
  const now = new Date().toISOString();
  db.prepare('INSERT OR REPLACE INTO users (id, first_seen_at, last_seen_at, role_override) VALUES (?, ?, ?, ?)').run(id, now, now, premium ? 'premium' : null);
}

module.exports = { useTempDb, addUser };
