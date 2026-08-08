/**
 * Экранирует спецсимволы легаси-Markdown Telegram (_ * ` [ ]) для текста, который
 * идёт БЕЗ обрамления в одинарные backtick — например, отдельной строкой после
 * "*Label:*". Нужно для любых значений из внешних/недоверенных источников (DNS-записи,
 * WHOIS-ответы, HTTP-заголовки, геоданные), иначе Telegram отвечает ошибкой
 * "can't parse entities" и результат вообще не доходит до пользователя.
 * @param {*} value
 */
function escapeMarkdown(value) {
  if (value === null || value === undefined) return value;
  return String(value).replace(/([_*`[\]])/g, '\\$1');
}

/**
 * Для значений, которые оборачиваются в одинарные backtick (`\`value\``) — единственный
 * символ, который может сломать разметку изнутри такого code-span, это сам backtick
 * (легаси-Markdown не поддерживает его экранирование даже внутри code-span). Заменяем
 * его похожим символом, чтобы не терять сообщение целиком из-за одного случайного символа.
 * @param {*} value
 */
function sanitizeForCodeSpan(value) {
  return String(value).replace(/`/g, '´');
}

module.exports = { escapeMarkdown, sanitizeForCodeSpan };
