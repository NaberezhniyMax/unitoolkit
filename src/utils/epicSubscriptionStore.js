const { getDb } = require('./db');

// Подписки на бесплатные раздачи Epic Games и журнал уже объявленных раздач.

const now = () => Date.now();

function subscribe(userId) {
  getDb().prepare('INSERT OR IGNORE INTO epic_subscriptions (user_id, created_at) VALUES (?, ?)').run(Number(userId), now());
}

function unsubscribe(userId) {
  return getDb().prepare('DELETE FROM epic_subscriptions WHERE user_id = ?').run(Number(userId)).changes > 0;
}

function isSubscribed(userId) {
  return Boolean(getDb().prepare('SELECT 1 FROM epic_subscriptions WHERE user_id = ?').get(Number(userId)));
}

function listSubscriberIds() {
  return getDb().prepare('SELECT user_id FROM epic_subscriptions ORDER BY created_at').all().map((r) => r.user_id);
}

function countSubscribers() {
  return getDb().prepare('SELECT COUNT(*) AS n FROM epic_subscriptions').get().n;
}

function touchNotified(userId) {
  getDb().prepare('UPDATE epic_subscriptions SET last_notified_at = ? WHERE user_id = ?').run(now(), Number(userId));
}

function hasSeenOffer(key) {
  return Boolean(getDb().prepare('SELECT 1 FROM epic_seen_offers WHERE offer_key = ?').get(String(key)));
}

function markOfferSeen(key, title) {
  getDb().prepare('INSERT OR IGNORE INTO epic_seen_offers (offer_key, title, seen_at) VALUES (?, ?, ?)').run(String(key), String(title || '').slice(0, 200), now());
}

function seenCount() {
  return getDb().prepare('SELECT COUNT(*) AS n FROM epic_seen_offers').get().n;
}

/** Старые записи журнала не нужны: раздача не вернётся с тем же ключом (ключ включает дату старта). */
function purgeOldOffers(maxAgeMs = 365 * 24 * 60 * 60 * 1000) {
  getDb().prepare('DELETE FROM epic_seen_offers WHERE seen_at < ?').run(now() - maxAgeMs);
}

module.exports = {
  subscribe, unsubscribe, isSubscribed, listSubscriberIds, countSubscribers, touchNotified,
  hasSeenOffer, markOfferSeen, seenCount, purgeOldOffers,
};
