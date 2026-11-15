const { Markup } = require('telegraf');
const { webAppButtonRow } = require('../../web/botIntegration');

const MAIN_MENU_ITEMS = [
  { id: 'developer', label: '💻 Разработчикам', callback: 'main:developer', configurable: true },
  { id: 'video', label: '🎥 Видео', callback: 'main:video', configurable: false },
  { id: 'audio', label: '🎵 Аудио', callback: 'main:audio', configurable: false },
  { id: 'images', label: '🖼 Изображения', callback: 'main:images', configurable: false },
  { id: 'documents', label: '📄 Документы', callback: 'main:documents', configurable: true },
  { id: 'network', label: '🌐 Сеть', callback: 'main:network', configurable: true },
  { id: 'fun', label: '🎉 Развлечения', callback: 'main:fun', configurable: true },
  { id: 'utilities', label: '🧮 Утилиты', callback: 'main:utilities', configurable: true },
  { id: 'settings', label: '⚙ Настройки', callback: 'main:settings', configurable: false },
];

function getMainMenuKeyboard(hiddenItemIds = []) {
  const hidden = new Set(hiddenItemIds);
  const rows = MAIN_MENU_ITEMS
    .filter((item) => !item.configurable || !hidden.has(item.id))
    .map((item) => [Markup.button.callback(item.label, item.callback)]);

  // Кнопка Mini App - первой строкой (появляется, только если задан WEBAPP_URL с HTTPS).
  const appRow = webAppButtonRow();
  if (appRow) rows.unshift(appRow);

  return Markup.inlineKeyboard(rows);
}

module.exports = { MAIN_MENU_ITEMS, getMainMenuKeyboard };
