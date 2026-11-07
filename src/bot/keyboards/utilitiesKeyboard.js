const { Markup } = require('telegraf');

const UTILITIES_TOOL_ITEMS = [
  ['🔳 QR Generator', 'qrGenerator'],
  ['📊 Barcode', 'barcode'],
  ['🎵 TikTok Downloader', 'tiktokDownloader'],
  ['📲 Instagram / YouTube', 'reelsDownloader'],
];

function getUtilitiesMenuKeyboard() {
  const rows = UTILITIES_TOOL_ITEMS.map(([label, key]) => [
    Markup.button.callback(label, `utilities:tool:${key}`),
  ]);
  rows.push([Markup.button.callback('⬅ Назад', 'main:home')]);
  return Markup.inlineKeyboard(rows);
}

module.exports = { UTILITIES_TOOL_ITEMS, getUtilitiesMenuKeyboard };
