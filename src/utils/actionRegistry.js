// Реестр обработчиков bot.action. Telegraf не даёт перечислить зарегистрированные действия,
// поэтому bot.action оборачивается при старте и запоминает (триггер -> обработчик).
// Это нужно для Mini App: он запускает те же инструменты, что и бот, "нажимая кнопки"
// программно (см. web/headless.js), и для deep link t_<tool> (/start).

const entries = []; // { trigger: string|RegExp, handlers: Function[] }

function recordActions(bot) {
  const original = bot.action.bind(bot);
  bot.action = (trigger, ...handlers) => {
    if (typeof trigger === 'string' || trigger instanceof RegExp) {
      entries.push({ trigger, handlers: handlers.filter((h) => typeof h === 'function') });
    }
    return original(trigger, ...handlers);
  };
}

/** Находит обработчик для callback_data. Возвращает { handlers, match } либо null. */
function findAction(data) {
  for (const entry of entries) {
    if (typeof entry.trigger === 'string') {
      if (entry.trigger === data) return { handlers: entry.handlers, match: null };
    } else {
      entry.trigger.lastIndex = 0;
      const match = entry.trigger.exec(data);
      if (match) return { handlers: entry.handlers, match };
    }
  }
  return null;
}

function listActionIds() {
  return entries.filter((e) => typeof e.trigger === 'string').map((e) => e.trigger);
}

module.exports = { recordActions, findAction, listActionIds };
