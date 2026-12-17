const crypto = require('crypto');

// Crash: множитель растёт от 1.00x по экспоненте, раунд обрывается в заранее выбранной (скрытой) точке.
// Чистые функции без БД и без Telegram - их проверяют тесты.
//
//   m(t) = e^(RATE * t),  t в секундах от старта                    (рост ~ x2 за 5.8 с, x10 за 19 с)
//   точка вылета X = max(1, floor(100 * (1 - EDGE) / (1 - U)) / 100), U - равномерное число [0, 1)
//   => P(X >= x) = (1 - EDGE) / x: при любом плане «забрать на x» возврат ставки в среднем 1 - EDGE (3% преимущество казино).
const RATE = 0.12;
const EDGE = 0.03;
const MAX_X100 = 50000; // потолок 500x
const MIN_X100 = 100;
const LAUNCH_DELAY_MS = 1500; // пауза между ставкой и стартом роста: клиенты успевают синхронизироваться

/** Случайное U в [0, 1) с 52 битами энтропии из crypto. */
function randomUnit(bytes = crypto.randomBytes(8)) {
  const n = Number(bytes.readBigUInt64BE() >> 12n); // 52 бита
  return n / 2 ** 52;
}

function crashPointFromUnit(u) {
  const x100 = Math.floor((100 * (1 - EDGE)) / (1 - u));
  return Math.min(MAX_X100, Math.max(MIN_X100, x100));
}

/** Множитель (×100, вниз до сотых) через ms миллисекунд после старта. */
function multiplierX100At(ms) {
  if (ms <= 0) return 100;
  return Math.floor(100 * Math.exp((RATE * ms) / 1000) + 1e-9);
}

/** Через сколько мс после старта множитель впервые достигнет x100 (округление вверх до мс). */
function timeAtX100(x100) {
  return Math.ceil((Math.log(x100 / 100) / RATE) * 1000);
}

const commitment = (crashX100, salt) => crypto.createHash('sha256').update(`${crashX100}:${salt}`).digest('hex');
const newSalt = () => crypto.randomBytes(12).toString('hex');

/**
 * Что произошло с раундом к моменту now. Ничего не пишет - только решает.
 * auto сработает, только если он строго ниже точки вылета.
 * @returns {{ state: 'running' } | { state: 'cashed', x100: number } | { state: 'crashed' }}
 */
function resolveAt({ crashX100, autoX100 }, startAt, now) {
  const elapsed = now - startAt;
  const autoTime = autoX100 && autoX100 < crashX100 ? timeAtX100(autoX100) : Infinity;
  const crashTime = timeAtX100(crashX100);
  if (elapsed >= autoTime && autoTime < crashTime) return { state: 'cashed', x100: autoX100 };
  if (elapsed >= crashTime) return { state: 'crashed' };
  return { state: 'running' };
}

/** Ручной «забрать» в момент now: успех, если множитель к этому моменту ещё не достиг точки вылета. */
function manualCashAt(crashX100, startAt, now) {
  if (now < startAt) return { ok: false, reason: 'not_started' };
  const x100 = multiplierX100At(now - startAt);
  return x100 >= crashX100 ? { ok: false, reason: 'crashed' } : { ok: true, x100 };
}

const payoutFor = (bet, x100) => Math.floor((bet * x100) / 100);

module.exports = {
  RATE, EDGE, MAX_X100, MIN_X100, LAUNCH_DELAY_MS,
  randomUnit, crashPointFromUnit, multiplierX100At, timeAtX100, commitment, newSalt, resolveAt, manualCashAt, payoutFor,
};
