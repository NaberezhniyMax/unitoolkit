const { Markup } = require('telegraf');

const MAIN_MENU_ITEMS = [
  { id: 'developer', label: '💻 Developer', callback: 'main:developer', configurable: true },
  { id: 'video', label: '🎥 Video', callback: 'main:video', configurable: false },
  { id: 'audio', label: '🎵 Audio', callback: 'main:audio', configurable: false },
  { id: 'images', label: '🖼 Images', callback: 'main:images', configurable: false },
  { id: 'documents', label: '📄 Documents', callback: 'main:documents', configurable: true },
  { id: 'network', label: '🌐 Network', callback: 'main:network', configurable: true },
  { id: 'fun', label: '🎉 Fun', callback: 'main:fun', configurable: true },
  { id: 'utilities', label: '🧮 Utilities', callback: 'main:utilities', configurable: true },
  { id: 'settings', label: '⚙ Settings', callback: 'main:settings', configurable: false },
];

function getMainMenuKeyboard(hiddenItemIds = []) {
  const hidden = new Set(hiddenItemIds);
  const rows = MAIN_MENU_ITEMS
    .filter((item) => !item.configurable || !hidden.has(item.id))
    .map((item) => [Markup.button.callback(item.label, item.callback)]);

  return Markup.inlineKeyboard(rows);
}

module.exports = { MAIN_MENU_ITEMS, getMainMenuKeyboard };
