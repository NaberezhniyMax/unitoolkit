const { Markup } = require('telegraf');

const UTILITIES_TOOL_ITEMS = [
  ['🎵 Скачать видео TikTok', 'tiktokDownloader'],
  ['📲 Скачать Instagram / YouTube', 'reelsDownloader'],
  ['🔳 Создать QR-код', 'qrGenerator'],
  ['📊 Создать штрихкод', 'barcode'],
];

function getUtilitiesMenuKeyboard() {
  const rows = UTILITIES_TOOL_ITEMS.map(([label, key]) => [
    Markup.button.callback(label, `utilities:tool:${key}`),
  ]);
  rows.push([Markup.button.callback('⬅ Назад', 'main:home')]);
  return Markup.inlineKeyboard(rows);
}

module.exports = { UTILITIES_TOOL_ITEMS, getUtilitiesMenuKeyboard };
