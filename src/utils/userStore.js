const { readJson, writeJson } = require('./dataStore');

const FILE_NAME = 'users.json';

function loadUsers() {
  return readJson(FILE_NAME, []);
}

/**
 * Обновляет запись о пользователе при каждом взаимодействии с ботом:
 * создаёт запись при первом контакте, иначе обновляет lastSeenAt и счётчик действий.
 * Вызывается из глобального middleware в index.js — не должна бросать исключения,
 * чтобы не ронять обработку апдейта из-за проблем с диском.
 */
function trackUser(from) {
  if (!from?.id) return;

  try {
    const users = loadUsers();
    const now = new Date().toISOString();
    const existing = users.find((u) => u.id === from.id);

    if (existing) {
      existing.lastSeenAt = now;
      existing.actionsCount = (existing.actionsCount || 0) + 1;
      existing.username = from.username || existing.username;
      existing.firstName = from.first_name || existing.firstName;
      existing.lastName = from.last_name || existing.lastName;
    } else {
      users.push({
        id: from.id,
        username: from.username || null,
        firstName: from.first_name || null,
        lastName: from.last_name || null,
        languageCode: from.language_code || null,
        firstSeenAt: now,
        lastSeenAt: now,
        actionsCount: 1,
      });
    }

    writeJson(FILE_NAME, users);
  } catch (err) {
    console.error('⚠️ Не удалось обновить users.json:', err.message);
  }
}

function getAllUsers() {
  return loadUsers();
}

function getUsersCount() {
  return loadUsers().length;
}

module.exports = { trackUser, getAllUsers, getUsersCount };
