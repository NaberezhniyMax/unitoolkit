const { getDb } = require('./db');
const { isAdminId } = require('./admins');

// Premium - собственная роль бота (не Telegram Premium). Активна, если выполнено любое из трёх:
//   - оплачена подписка (users.premium_until в будущем) - выставляется платёжным обработчиком;
//   - администратор выдал её бессрочно (users.role_override = 'premium');
//   - администратор выдал её до даты (users.premium_grant_until в будущем).
// Выдача администратором не трогает оплаченную подписку и наоборот: это независимые источники.
const DAY_MS = 24 * 60 * 60 * 1000;
const SUBSCRIPTION_DAYS = 30; // Telegram Stars поддерживает только период 30 дней
const MAX_GRANT_DAYS = 3650; // «до даты» - не дальше 10 лет (дальше - это уже «бессрочно»)

function premiumInfo(userId, now = Date.now()) {
  const row = getDb().prepare('SELECT role_override, premium_until, premium_grant_until FROM users WHERE id = ?').get(Number(userId));
  const until = row?.premium_until || 0;
  const subscription = until > now;
  const forever = row?.role_override === 'premium';
  const grantUntil = (row?.premium_grant_until || 0) > now ? row.premium_grant_until : null;
  const granted = forever || Boolean(grantUntil);
  return {
    active: subscription || granted,
    subscription,
    granted,
    forever,
    grantUntil,
    until: subscription ? until : null,
  };
}

/** Что показывать пользователю: конец ближайшего срока (подписка или выдача до даты) и признаки «бессрочно» / «вручную». */
function publicPremium(info) {
  const ends = [info.until, info.forever ? null : info.grantUntil].filter(Boolean);
  return {
    active: info.active,
    until: ends.length ? Math.max(...ends) : null,
    manual: info.granted && !info.subscription,
    forever: info.forever,
  };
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

/**
 * Выдача Premium администратором. mode: 'none' (снять выдачу) | 'forever' | 'until' (untilMs - конец срока, мс).
 * Оплаченная подписка (premium_until) не меняется ни в одном режиме.
 * @returns {{ ok: boolean, error?: string }}
 */
function grantPremium(userId, mode, untilMs = null, now = Date.now()) {
  let role = null;
  let grantUntil = null;
  if (mode === 'forever') {
    role = 'premium';
  } else if (mode === 'until') {
    if (!Number.isFinite(untilMs) || untilMs <= now) return { ok: false, error: 'Дата окончания должна быть в будущем.' };
    if (untilMs > now + MAX_GRANT_DAYS * DAY_MS) return { ok: false, error: 'Срок не больше 10 лет - для большего выдайте бессрочно.' };
    grantUntil = Math.round(untilMs);
  } else if (mode !== 'none') {
    return { ok: false, error: 'Режим: none, until или forever.' };
  }
  const changed = getDb().prepare('UPDATE users SET role_override = ?, premium_grant_until = ? WHERE id = ?').run(role, grantUntil, Number(userId)).changes > 0;
  return changed ? { ok: true } : { ok: false, error: 'Пользователь не найден.' };
}

/** Для админ-панели: снять оплаченный срок (ручную роль это не затрагивает). */
function clearPremiumSubscription(userId) {
  getDb().prepare('UPDATE users SET premium_until = NULL WHERE id = ?').run(Number(userId));
}

module.exports = { premiumInfo, publicPremium, tierOf, extendPremium, grantPremium, clearPremiumSubscription, SUBSCRIPTION_DAYS, MAX_GRANT_DAYS };
