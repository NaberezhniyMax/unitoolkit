const { readJson, writeJson } = require('./dataStore');

const FILE_NAME = 'economy.json';
const STARTING_BALANCE = 1000;

function loadBalances() {
  return readJson(FILE_NAME, {});
}

function saveBalances(balances) {
  writeJson(FILE_NAME, balances);
}

/** Возвращает баланс пользователя, создавая запись со стартовым балансом при первом обращении. */
function getBalance(userId) {
  const balances = loadBalances();
  const key = String(userId);

  if (typeof balances[key] !== 'number') {
    balances[key] = STARTING_BALANCE;
    saveBalances(balances);
  }

  return balances[key];
}

function setBalance(userId, amount) {
  const balances = loadBalances();
  const key = String(userId);
  balances[key] = Math.max(0, Math.round(amount));
  saveBalances(balances);
  return balances[key];
}

/** delta может быть отрицательным (списание ставки) или положительным (выигрыш). */
function addBalance(userId, delta) {
  const current = getBalance(userId);
  return setBalance(userId, current + delta);
}

module.exports = { STARTING_BALANCE, getBalance, setBalance, addBalance };
