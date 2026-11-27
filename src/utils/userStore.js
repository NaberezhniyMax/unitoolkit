const { getDb } = require('./db');

function rowToUser(r) {
  if (!r) return null;
  return {
    id: r.id,
    username: r.username,
    firstName: r.first_name,
    lastName: r.last_name,
    languageCode: r.language_code,
    isPremium: Boolean(r.is_premium),
    firstSeenAt: r.first_seen_at,
    lastSeenAt: r.last_seen_at,
    actionsCount: r.actions_count,
    operationsCount: r.operations_count,
    blockedBot: Boolean(r.blocked_bot),
    blockedAt: r.blocked_at,
    roleOverride: r.role_override || null,
    premiumUntil: r.premium_until || null,
    premiumGrantUntil: r.premium_grant_until || null,
  };
}

/**
 * Обновляет запись о пользователе при каждом взаимодействии с ботом: создаёт при первом
 * контакте, иначе обновляет lastSeenAt и счётчик действий. Если пользователь пишет боту -
 * значит, он его не блокирует: отметка о блокировке снимается.
 * Не бросает исключений, чтобы не ронять обработку апдейта.
 */
function trackUser(from) {
  if (!from?.id) return;

  try {
    const now = new Date().toISOString();
    getDb().prepare(`
      INSERT INTO users (id, username, first_name, last_name, language_code, is_premium, first_seen_at, last_seen_at, actions_count, operations_count)
      VALUES (@id, @username, @first_name, @last_name, @language_code, @is_premium, @now, @now, 1, 0)
      ON CONFLICT(id) DO UPDATE SET
        last_seen_at = @now,
        actions_count = actions_count + 1,
        username = COALESCE(@username, username),
        first_name = COALESCE(@first_name, first_name),
        last_name = COALESCE(@last_name, last_name),
        is_premium = @is_premium,
        blocked_bot = 0,
        blocked_at = NULL
    `).run({
      id: from.id,
      username: from.username || null,
      first_name: from.first_name || null,
      last_name: from.last_name || null,
      language_code: from.language_code || null,
      is_premium: from.is_premium ? 1 : 0,
      now,
    });
  } catch (err) {
    console.error('⚠️ Не удалось обновить пользователя:', err.message);
  }
}

/** +1 к счётчику ОПЕРАЦИЙ (реально выполненная работа, в отличие от "действий" - любого апдейта). */
function incrementOperations(userId) {
  if (!userId) return;

  try {
    getDb().prepare('UPDATE users SET operations_count = operations_count + 1 WHERE id = ?').run(userId);
  } catch (err) {
    console.error('⚠️ Не удалось обновить счётчик операций:', err.message);
  }
}

/** Отмечает, что бот заблокирован пользователем (или, наоборот, снова доступен). */
function setBotBlocked(userId, blocked) {
  try {
    getDb().prepare('UPDATE users SET blocked_bot = ?, blocked_at = ? WHERE id = ?')
      .run(blocked ? 1 : 0, blocked ? new Date().toISOString() : null, userId);
  } catch (err) {
    console.error('⚠️ Не удалось обновить отметку блокировки:', err.message);
  }
}

function getAllUsers() {
  return getDb().prepare('SELECT * FROM users').all().map(rowToUser);
}

function getUserById(userId) {
  return rowToUser(getDb().prepare('SELECT * FROM users WHERE id = ?').get(Number(userId)));
}

/** 'premium' | 'default' | null. Роль premium - собственная роль бота, от Telegram Premium не зависит. */
function setRoleOverride(userId, role) {
  const value = role === 'premium' || role === 'default' ? role : null;
  return getDb().prepare('UPDATE users SET role_override = ? WHERE id = ?').run(value, Number(userId)).changes > 0;
}

module.exports = { trackUser, incrementOperations, setBotBlocked, setRoleOverride, getAllUsers, getUserById };
