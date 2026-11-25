const { getDb } = require('./db');
const { isAdminId } = require('./admins');

// Premium - собственная роль бота (не Telegram Premium). Активна, если выполнено любое из двух:
//   - оплачена подписка (users.premium_until в будущем) - выставляется платёжным обработчиком;
//   - администратор выдал её вручную (users.role_override = 'premium') - без срока.
const DAY_MS = 24 * 60 * 60 * 1000;
const SUBSCRIPTION_DAYS = 30; // Telegram Stars поддерживает только период 30 дней

function premiumInfo(userId, now = Date.now()) {
  const row = getDb().prepare('SELECT role_override, premium_until FROM users WHERE id = ?').get(Number(userId));
  const until = row?.premium_until || 0;
  const subscription = until > now;
  const granted = row?.role_override === 'premium';
  return { active: subscription || granted, subscription, granted, until: subscription ? until : null };
}

/** Тариф для лимитов: 'premium' получают подписчики, выданные вручную и администраторы. */
function tierOf(userId) {
  if (isAdminId(userId)) return 'premium';
  return premiumInfo(userId).active ? 'premium' : 'default';
}

/**
 * Продлевает подписку. expiresAtMs - конец периода из платежа Telegram (subscription_expiration_date),
 * если его нет - +30 дней от конца текущего периода (или от сейчас). Срок никогда не уменьшается.
 * @returns {number} новый конец подписки (мс)
 */
function extendPremium(userId, expiresAtMs, now = Date.now()) {
  const current = getDb().prepare('SELECT premium_until FROM users WHERE id = ?').get(Number(userId))?.premium_until || 0;
  const fallback = Math.max(now, current) + SUBSCRIPTION_DAYS * DAY_MS;
  const candidate = Number.isFinite(expiresAtMs) && expiresAtMs > now ? expiresAtMs : fallback;
  const next = Math.max(current, candidate);
  getDb().prepare('UPDATE users SET premium_until = ? WHERE id = ?').run(next, Number(userId));
  return next;
}

/** Для админ-панели: снять оплаченный срок (ручную роль это не затрагивает). */
function clearPremiumSubscription(userId) {
  getDb().prepare('UPDATE users SET premium_until = NULL WHERE id = ?').run(Number(userId));
}

module.exports = { premiumInfo, tierOf, extendPremium, clearPremiumSubscription, SUBSCRIPTION_DAYS };
