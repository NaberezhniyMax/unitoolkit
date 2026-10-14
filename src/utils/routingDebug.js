/**
 * Диагностика маршрутизации ввода. Включается переменной окружения DEBUG_ROUTING=1
 * (в .env или при запуске: DEBUG_ROUTING=1 node src/index.js) и ничего не меняет в поведении.
 * Пишет в консоль, что бот "видит" в момент решения: текст/кнопку, ожидание ввода
 * (какой инструмент и шаг) и запомненный адрес - этого достаточно, чтобы понять,
 * почему сообщение ушло в меню, а не в инструмент.
 */
function debugRoute(ctx, event, details = {}) {
  if (process.env.DEBUG_ROUTING !== '1') return;

  const session = ctx.session || {};
  const awaiting = session.awaitingInput ? `${session.awaitingInput.tool}/${session.awaitingInput.step}` : 'null';
  const target = session.pendingTarget ? `${session.pendingTarget.type}:${session.pendingTarget.value}` : 'null';
  const input = ctx.callbackQuery?.data ?? ctx.message?.text ?? '';

  console.log(
    `[route] user=${ctx.from?.id} event=${event} input=${JSON.stringify(String(input).slice(0, 80))} `
    + `awaiting=${awaiting} pendingTarget=${target} ${Object.keys(details).length ? JSON.stringify(details) : ''}`,
  );
}

module.exports = { debugRoute };
