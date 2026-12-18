const { getDb } = require('./db');
const { accrualFor } = require('./limitsStore');
const { tierOf } = require('./premium');

const STARTING_BALANCE = 1000;

// Пассивное начисление: раз в интервал на баланс капает сумма. Обе величины зависят от тарифа
// (обычный / Premium) и задаются в .env или в админ-панели - см. utils/limitsStore.js
// (по умолчанию: 500 раз в 4 часа, для Premium 1000 раз в 4 часа).
// Начисляется "лениво" при обращении к балансу (а не фоновым таймером), поэтому ничего
// не теряется при перезапуске бота.

// Начисление идёт только пока пользователь активен: если он не совершал действий дольше
// INACTIVITY_LIMIT_MS, зачисления прекращаются. Первое же действие после паузы запускает
// отсчёт заново (за время простоя ничего задним числом не начисляется).
const INACTIVITY_LIMIT_MS = 2 * 24 * 60 * 60 * 1000;

function rowToEntry(r) {
  return { balance: r.balance, lastAccrual: r.last_accrual, lastActivity: r.last_activity };
}

function loadEntry(userId) {
  const row = getDb().prepare('SELECT * FROM economy WHERE user_id = ?').get(String(userId));
  return row ? rowToEntry(row) : null;
}

function saveEntry(userId, entry) {
  getDb().prepare(`
    INSERT INTO economy (user_id, balance, last_accrual, last_activity) VALUES (?, ?, ?, ?)
    ON CONFLICT(user_id) DO UPDATE SET balance = excluded.balance, last_accrual = excluded.last_accrual, last_activity = excluded.last_activity
  `).run(String(userId), entry.balance, entry.lastAccrual, entry.lastActivity);
}

function newEntry(now = Date.now()) {
  return { balance: STARTING_BALANCE, lastAccrual: now, lastActivity: now };
}

/**
 * Начисляет сумму тарифа за каждый полный интервал, но не позже момента
 * (последняя активность + INACTIVITY_LIMIT_MS). Чистая функция - возвращает новую запись.
 */
function applyAccrual(entry, now = Date.now(), tier = 'default') {
  const { amount, intervalMs } = accrualFor(tier);
  const accrueUntil = Math.min(now, entry.lastActivity + INACTIVITY_LIMIT_MS);
  const elapsed = accrueUntil - entry.lastAccrual;
  if (elapsed < intervalMs) return entry;

  const periods = Math.floor(elapsed / intervalMs);
  return {
    ...entry,
    balance: entry.balance + periods * amount,
    lastAccrual: entry.lastAccrual + periods * intervalMs,
  };
}

/** Запись с актуальным балансом; создаётся со стартовым балансом при первом обращении. */
function getEntry(userId) {
  const existing = loadEntry(userId);
  const entry = applyAccrual(existing || newEntry(), Date.now(), tierOf(userId));
  if (!existing || entry !== existing) saveEntry(userId, entry);
  return entry;
}

/**
 * Отмечает действие пользователя (вызывается из глобального middleware на каждый апдейт).
 * Если до этого начисления были приостановлены из-за неактивности, отсчёт стартует заново.
 */
function touchActivity(userId, now = Date.now()) {
  if (!userId) return;

  try {
    const existing = loadEntry(userId);
    if (!existing) {
      saveEntry(userId, newEntry(now));
      return;
    }

    let entry = applyAccrual(existing, now, tierOf(userId)); // доначисляем всё, что причиталось до паузы
    if (now - existing.lastActivity > INACTIVITY_LIMIT_MS) {
      entry = { ...entry, lastAccrual: now }; // пауза была - следующее начисление через полный интервал
    }
    saveEntry(userId, { ...entry, lastActivity: now });
  } catch (err) {
    console.error('⚠️ Не удалось обновить активность в экономике:', err.message);
  }
}

function getBalance(userId) {
  return getEntry(userId).balance;
}

/**
 * Баланс для отображения (профиль, админка) БЕЗ записи в базу и без создания записи:
 * пользователю, у которого баланса ещё нет, показывается стартовый.
 */
function peekBalance(userId) {
  const existing = loadEntry(userId);
  return applyAccrual(existing || newEntry(), Date.now(), tierOf(userId)).balance;
}

/** Баланс + сколько миллисекунд осталось до следующего пассивного начисления. */
function getAccrualStatus(userId) {
  const entry = getEntry(userId);
  const { amount, intervalMs } = accrualFor(tierOf(userId));
  const msUntilNext = Math.max(0, intervalMs - (Date.now() - entry.lastAccrual));
  return { balance: entry.balance, msUntilNext, amount, intervalMs, inactivityDays: INACTIVITY_LIMIT_MS / (24 * 60 * 60 * 1000) };
}

function setBalance(userId, amount) {
  const existing = loadEntry(userId) || newEntry();
  const balance = Math.max(0, Math.round(amount));
  saveEntry(userId, { ...existing, balance });
  return balance;
}

/** delta может быть отрицательным (списание ставки) или положительным (выигрыш). */
function addBalance(userId, delta) {
  const current = getBalance(userId);
  return setBalance(userId, current + delta);
}

module.exports = {
  STARTING_BALANCE,
  INACTIVITY_LIMIT_MS,
  applyAccrual,
  touchActivity,
  getBalance,
  peekBalance,
  getAccrualStatus,
  setBalance,
  addBalance,
};
