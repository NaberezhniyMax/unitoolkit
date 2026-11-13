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
 *
 * isPremium берётся из поля is_premium, которое Telegram присылает в каждом апдейте
 * (это статус Telegram Premium самого пользователя).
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
      existing.isPremium = Boolean(from.is_premium);
    } else {
      users.push({
        id: from.id,
        username: from.username || null,
        firstName: from.first_name || null,
        lastName: from.last_name || null,
        languageCode: from.language_code || null,
        isPremium: Boolean(from.is_premium),
        firstSeenAt: now,
        lastSeenAt: now,
        actionsCount: 1,
        operationsCount: 0,
      });
    }

    writeJson(FILE_NAME, users);
  } catch (err) {
    console.error('⚠️ Не удалось обновить users.json:', err.message);
  }
}

/**
 * +1 к счётчику ОПЕРАЦИЙ пользователя. Операция - это реально выполненная работа
 * (обработан файл, текст, скачано видео), в отличие от "действий" - любого апдейта
 * (нажатие кнопки, сообщение).
 */
function incrementOperations(userId) {
  if (!userId) return;

  try {
    const users = loadUsers();
    const user = users.find((u) => u.id === userId);
    if (!user) return;

    user.operationsCount = (user.operationsCount || 0) + 1;
    writeJson(FILE_NAME, users);
  } catch (err) {
    console.error('⚠️ Не удалось обновить счётчик операций:', err.message);
  }
}

function getAllUsers() {
  return loadUsers();
}

function getUserById(userId) {
  return loadUsers().find((u) => String(u.id) === String(userId)) || null;
}

module.exports = { trackUser, incrementOperations, getAllUsers, getUserById };
