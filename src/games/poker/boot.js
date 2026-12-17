const store = require('./pokerStore');
const manager = require('./tableManager');
const wsHandler = require('./wsHandler');
const hub = require('../../web/ws/hub');
const { getAdminIds } = require('../../utils/admins');

// Запуск покера при старте веб-сервера: схема, подключение транспорта и бота, возврат фишек со столов, оставшихся после аварийного завершения.

function start(bot, server) {
  store.init();
  manager.configure({
    send: (userId, msg) => hub.send(userId, { ...msg, t: `poker.${msg.t}` }),
    isOnline: (userId) => hub.isOnline(userId),
    notify: (userId, text) => { bot?.telegram?.sendMessage(userId, text).catch(() => {}); }, // без parse_mode: в тексте могут быть чужие ники
    notifyTurn: (userId, table) => {
      const prefs = store.getPrefs(userId);
      if (!prefs.notifyTurn) return;
      const limit = store.getSettings().turnNotificationsPerDay;
      if (!store.countTurnNotice(userId, limit)) return;
      bot?.telegram?.sendMessage(userId, `♠️ Ваш ход за столом ${table.code}. Откройте Mini App, чтобы сделать ход.`).catch(() => {});
    },
    alertAdmins: (text) => { (getAdminIds ? getAdminIds() : []).forEach((id) => bot?.telegram?.sendMessage(id, `⚠️ ${text}`).catch(() => {})); },
  });
  wsHandler.register();
  const recovered = manager.recover();
  if (recovered.tables) console.log(`♠️ Покер: возвращены фишки со столов после перезапуска (столов: ${recovered.tables}, фишек: ${recovered.refunded})`);
  if (server) hub.attach(server);
  const purge = setInterval(() => { try { store.purgeOldHands(30); } catch (err) { console.error('poker purge error:', err.message); } }, 6 * 60 * 60 * 1000);
  purge.unref?.();
}

function stop() {
  try { manager.shutdown(); } catch (err) { console.error('poker shutdown error:', err.message); }
  hub.close();
}

module.exports = { start, stop };
