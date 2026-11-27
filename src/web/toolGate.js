const { loadCatalog, isToolEnabled } = require('./catalog');
const { botActionFor } = require('./toolRunners');

// Мост между админ-переключателями (раздел / отдельная функция) и действиями бота: по callback_data кнопки
// или по ключу инструмента находит функцию каталога и говорит, отключена ли она. Mini App проверяет то же самое
// через isToolEnabled напрямую - здесь только то, что нужно боту.

let index = null; // [{ action, key, tool }], самые длинные action первыми (точное совпадение важнее префикса)

function buildIndex() {
  if (!index) {
    index = loadCatalog().tools
      .map((tool) => ({ tool, action: botActionFor(tool.id) }))
      .filter((entry) => entry.action)
      .map((entry) => ({ ...entry, key: entry.action.split(':').pop() }))
      .sort((a, b) => b.action.length - a.action.length);
  }
  return index;
}

/**
 * Функция каталога, которой принадлежит кнопка бота (media:tool:ocr и вложенные media:tool:ocr:preset:x),
 * если она отключена; иначе null. Совпадение только по границе ':' - 'media:tool:ocr' не цепляет 'media:tool:ocrPdf'.
 */
function disabledToolForAction(data) {
  if (typeof data !== 'string' || !data.includes(':tool:')) return null;
  const hit = buildIndex().find((e) => data === e.action || data.startsWith(`${e.action}:`));
  return hit && !isToolEnabled(hit.tool) ? hit.tool : null;
}

/** То же по ключу инструмента бота (videoToMp3, ocrPdf...) - для слэш-команд, которые обходят кнопки. */
function disabledToolForKey(key) {
  const hit = buildIndex().find((e) => e.key === key);
  return hit && !isToolEnabled(hit.tool) ? hit.tool : null;
}

const disabledMessage = (tool) => `🚫 «${tool.name}» временно отключено администратором`;

module.exports = { disabledToolForAction, disabledToolForKey, disabledMessage };
