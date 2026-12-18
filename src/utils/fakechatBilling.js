const { getDb } = require('./db');
const { getLimit } = require('./limitsStore');
const { tierOf } = require('./premium');
const economy = require('./economyStore');

// Оплата генерации Фейк-чата.
//   Обычный пользователь: первая генерация бесплатна (один раз за всё время), дальше - цена во внутренней валюте (по умолчанию 5000).
//   Premium: несколько бесплатных в неделю (по умолчанию 3, окно 7 дней с первой бесплатной), дальше - цена со скидкой (по умолчанию 80%).
// Все значения настраиваются в .env и в админ-панели (utils/limitsStore.js, группа «Фейк-переписка»).
const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

function readUsage(userId, now) {
  const row = getDb().prepare('SELECT * FROM fakechat_usage WHERE user_id = ?').get(Number(userId)) || { free_used: 0, week_start: 0, week_used: 0 };
  const expired = !row.week_start || now - row.week_start >= WEEK_MS;
  return { freeUsed: row.free_used, weekStart: expired ? 0 : row.week_start, weekUsed: expired ? 0 : row.week_used };
}

function priceFor(tier) {
  const base = getLimit('fakechatPrice');
  if (tier !== 'premium') return base;
  return Math.round(base * (100 - getLimit('premiumFakechatDiscountPct')) / 100);
}

/** Что ждёт пользователя при следующей генерации (без записи в базу). */
function quote(userId, now = Date.now()) {
  const tier = tierOf(userId);
  const usage = readUsage(userId, now);
  const price = priceFor(tier);
  let freeLeft;
  let freeTotal;
  let resetAt = null;
  if (tier === 'premium') {
    freeTotal = getLimit('premiumFakechatFreePerWeek');
    freeLeft = Math.max(0, freeTotal - usage.weekUsed);
    if (usage.weekStart && freeLeft === 0) resetAt = usage.weekStart + WEEK_MS;
  } else {
    freeTotal = getLimit('fakechatFreeTotal');
    freeLeft = Math.max(0, freeTotal - usage.freeUsed);
  }
  return {
    tier,
    free: freeLeft > 0,
    freeLeft,
    freeTotal,
    freePeriod: tier === 'premium' ? 'week' : 'once',
    resetAt,
    price: freeLeft > 0 ? 0 : price,
    fullPrice: getLimit('fakechatPrice'),
    discountPct: tier === 'premium' ? getLimit('premiumFakechatDiscountPct') : 0,
    balance: economy.peekBalance(userId),
  };
}

/**
 * Списывает оплату перед рендером (в одной транзакции, чтобы параллельные запросы не потратили одно и то же).
 * @returns {{ ok: true, charge: object } | { ok: false, reason: 'no_funds', need: number, balance: number }}
 */
function reserve(userId, now = Date.now()) {
  const db = getDb();
  return db.transaction(() => {
    const q = quote(userId, now);
    if (q.free) {
      const usage = readUsage(userId, now);
      if (q.tier === 'premium') {
        const weekStart = usage.weekStart || now;
        db.prepare(`INSERT INTO fakechat_usage (user_id, free_used, week_start, week_used) VALUES (?, 0, ?, 1)
          ON CONFLICT(user_id) DO UPDATE SET week_start = excluded.week_start, week_used = ?`).run(Number(userId), weekStart, usage.weekUsed + 1);
      } else {
        db.prepare(`INSERT INTO fakechat_usage (user_id, free_used) VALUES (?, 1)
          ON CONFLICT(user_id) DO UPDATE SET free_used = free_used + 1`).run(Number(userId));
      }
      return { ok: true, charge: { kind: 'free', tier: q.tier, amount: 0 } };
    }
    const balance = economy.getBalance(userId);
    if (balance < q.price) return { ok: false, reason: 'no_funds', need: q.price, balance };
    economy.setBalance(userId, balance - q.price);
    return { ok: true, charge: { kind: 'paid', tier: q.tier, amount: q.price } };
  })();
}

/** Возврат, если рендер не удался: деньги или бесплатная попытка возвращаются. */
function refund(userId, charge) {
  if (!charge) return;
  const db = getDb();
  db.transaction(() => {
    if (charge.kind === 'paid') {
      economy.addBalance(userId, charge.amount);
    } else if (charge.tier === 'premium') {
      db.prepare('UPDATE fakechat_usage SET week_used = MAX(0, week_used - 1) WHERE user_id = ?').run(Number(userId));
    } else {
      db.prepare('UPDATE fakechat_usage SET free_used = MAX(0, free_used - 1) WHERE user_id = ?').run(Number(userId));
    }
  })();
}

module.exports = { quote, reserve, refund, priceFor, WEEK_MS };
