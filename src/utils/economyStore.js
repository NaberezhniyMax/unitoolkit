const { readJson, writeJson } = require('./dataStore');

const FILE_NAME = 'economy.json';
const STARTING_BALANCE = 1000;

// Пассивное начисление: раз в 3 часа на баланс капает 500 — начисляется "лениво"
// при каждом обращении к балансу (а не фоновым таймером), чтобы ничего не терялось
// при перезапуске бота.
const ACCRUAL_INTERVAL_MS = 5 * 60 * 60 * 1000;
const ACCRUAL_AMOUNT = 500;

function loadBalances() {
  return readJson(FILE_NAME, {});
}

function saveBalances(balances) {
  writeJson(FILE_NAME, balances);
}

/** Приводит запись к виду { balance, lastAccrual }, мигрируя старый формат (просто число). */
function normalizeEntry(entry) {
  if (typeof entry === 'number') {
    return { balance: entry, lastAccrual: Date.now() };
  }
  if (entry && typeof entry === 'object') {
    return {
      balance: typeof entry.balance === 'number' ? entry.balance : STARTING_BALANCE,
      lastAccrual: typeof entry.lastAccrual === 'number' ? entry.lastAccrual : Date.now(),
    };
  }
  return { balance: STARTING_BALANCE, lastAccrual: Date.now() };
}

/** Начисляет ACCRUAL_AMOUNT за каждый полный ACCRUAL_INTERVAL_MS, прошедший с последнего начисления. */
function applyAccrual(entry) {
  const now = Date.now();
  const elapsed = now - entry.lastAccrual;
  if (elapsed < ACCRUAL_INTERVAL_MS) return entry;

  const periods = Math.floor(elapsed / ACCRUAL_INTERVAL_MS);
  return {
    balance: entry.balance + periods * ACCRUAL_AMOUNT,
    lastAccrual: entry.lastAccrual + periods * ACCRUAL_INTERVAL_MS,
  };
}

/** Возвращает баланс пользователя, создавая запись со стартовым балансом при первом обращении. */
function getEntry(userId) {
  const balances = loadBalances();
  const key = String(userId);

  let entry = normalizeEntry(balances[key]);
  entry = applyAccrual(entry);
  balances[key] = entry;
  saveBalances(balances);

  return entry;
}

function getBalance(userId) {
  return getEntry(userId).balance;
}

/** Баланс + сколько миллисекунд осталось до следующего пассивного начисления. */
function getAccrualStatus(userId) {
  const entry = getEntry(userId);
  const msUntilNext = Math.max(0, ACCRUAL_INTERVAL_MS - (Date.now() - entry.lastAccrual));
  return { balance: entry.balance, msUntilNext, amount: ACCRUAL_AMOUNT };
}

function setBalance(userId, amount) {
  const balances = loadBalances();
  const key = String(userId);
  const existing = normalizeEntry(balances[key]);

  balances[key] = { balance: Math.max(0, Math.round(amount)), lastAccrual: existing.lastAccrual };
  saveBalances(balances);

  return balances[key].balance;
}

/** delta может быть отрицательным (списание ставки) или положительным (выигрыш). */
function addBalance(userId, delta) {
  const current = getBalance(userId);
  return setBalance(userId, current + delta);
}

module.exports = {
  STARTING_BALANCE,
  ACCRUAL_INTERVAL_MS,
  ACCRUAL_AMOUNT,
  getBalance,
  getAccrualStatus,
  setBalance,
  addBalance,
};
