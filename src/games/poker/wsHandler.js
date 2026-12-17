const manager = require('./tableManager');
const hub = require('../../web/ws/hub');

// Сообщения покера по WebSocket: poker.join / leave / action / sit_out / sit_in / rebuy / react.
// Каждый запрос может нести id - в ответ придёт { t: 'poker.ack', id, ok, error?, code? }.

const str = (v, max) => typeof v === 'string' && v.length > 0 && v.length <= max;

async function handle(userId, msg) {
  const reply = (extra) => hub.send(userId, { t: 'poker.ack', id: msg.id, ...extra });
  const action = msg.t.slice('poker.'.length);
  try {
    if (!str(msg.tableId, 40)) { reply({ ok: false, code: 'bad_request', error: 'Не указан стол.' }); return; }
    switch (action) {
      case 'join': {
        const snap = await manager.attach(userId, msg.tableId);
        hub.send(userId, { ...snap, t: 'poker.snapshot' });
        reply({ ok: true });
        return;
      }
      case 'leave': reply({ ok: true, ...(await manager.leave(userId, msg.tableId)) }); return;
      case 'action': {
        if (!str(msg.handId, 60) || !Number.isInteger(msg.seq) || !str(msg.type, 10) || (msg.actionId !== undefined && !str(msg.actionId, 60))) { reply({ ok: false, code: 'bad_request', error: 'Некорректное действие.' }); return; }
        if (msg.amount !== undefined && !Number.isFinite(Number(msg.amount))) { reply({ ok: false, code: 'bad_request', error: 'Некорректная сумма.' }); return; }
        reply({ ok: true, ...(await manager.action(userId, msg.tableId, msg)) });
        return;
      }
      case 'sit_out': reply({ ok: true, ...(await manager.setSitOut(userId, msg.tableId, true)) }); return;
      case 'sit_in': reply({ ok: true, ...(await manager.setSitOut(userId, msg.tableId, false)) }); return;
      case 'rebuy': reply({ ok: true, ...(await manager.rebuy(userId, msg.tableId, Number(msg.amount))) }); return;
      case 'react': await manager.react(userId, msg.tableId, msg.emoji); return;
      default: return;
    }
  } catch (err) {
    if (err instanceof manager.PokerError) {
      reply({ ok: false, code: err.code, error: err.message });
      // устаревшее действие: клиенту нужен свежий снимок, чтобы кнопки соответствовали реальному состоянию
      if (err.code === 'stale' || err.code === 'not_your_turn') manager.attach(userId, msg.tableId).then((snap) => hub.send(userId, { ...snap, t: 'poker.snapshot' })).catch(() => {});
      return;
    }
    console.error('poker ws error:', err);
    reply({ ok: false, code: 'server_error', error: 'Внутренняя ошибка. Попробуйте ещё раз.' });
  }
}

function register() {
  hub.register('poker', handle);
  hub.onClose((userId) => manager.disconnect(userId));
}

module.exports = { register, handle };
