const { getUserSettings } = require('../../utils/session');
const { getStore } = require('../../utils/errorContext');

// Таймеры автоудаления по ключу "chatId:messageId" — нужно, чтобы можно было отменить
// запланированное удаление, если пользователь взаимодействует с сообщением раньше
// (например, нажал кнопку "⬅ Назад" на сообщении об ошибке).
const pendingDeletes = new Map();

function detectMessageType(text) {
  const value = String(text || '').trim();

  if (value.startsWith('❌')) return 'errors';
  if (value.startsWith('⚠️') || value.startsWith('🚧')) return 'warnings';
  if (value.startsWith('✅')) return 'success';
  return 'info';
}

function scheduleDelete(ctx, message, text) {
  const autoDelete = getUserSettings(ctx).autoDelete;
  const type = detectMessageType(text);

  if (!autoDelete.enabled || !autoDelete.targets[type] || !message?.message_id) {
    return;
  }

  const delayMs = autoDelete.delaySeconds * 1000;
  const key = `${message.chat.id}:${message.message_id}`;

  const timeoutId = setTimeout(() => {
    pendingDeletes.delete(key);
    ctx.telegram.deleteMessage(message.chat.id, message.message_id).catch(() => {});
  }, delayMs);

  pendingDeletes.set(key, timeoutId);
}

/**
 * Отменяет запланированное автоудаление конкретного сообщения. Используется, когда
 * пользователь нажал кнопку (например, "⬅ Назад") на сообщении об ошибке раньше, чем
 * сработал таймер — иначе уже показанное меню могло внезапно исчезнуть из чата.
 * @param {number} chatId
 * @param {number} messageId
 */
function cancelScheduledDelete(chatId, messageId) {
  const key = `${chatId}:${messageId}`;
  const timeoutId = pendingDeletes.get(key);
  if (timeoutId) {
    clearTimeout(timeoutId);
    pendingDeletes.delete(key);
  }
}

function autoDeleteMiddleware(ctx, next) {
  // Любое нажатие на кнопку под сообщением — сигнал, что пользователь с ним
  // взаимодействует прямо сейчас, поэтому запланированное автоудаление отменяем.
  if (ctx.callbackQuery?.message) {
    cancelScheduledDelete(ctx.callbackQuery.message.chat.id, ctx.callbackQuery.message.message_id);
  }

  const originalReply = ctx.reply.bind(ctx);

  ctx.reply = async (...args) => {
    // Ответ-предупреждение/ошибка означает, что операция не удалась - счётчик операций
    // пользователя (utils/operations.js) такой апдейт не засчитывает.
    const type = detectMessageType(args[0]);
    const store = getStore();
    if (store && (type === 'errors' || type === 'warnings')) store.warned = true;

    const message = await originalReply(...args);
    scheduleDelete(ctx, message, args[0]);
    return message;
  };

  return next();
}

module.exports = { autoDeleteMiddleware, cancelScheduledDelete };
