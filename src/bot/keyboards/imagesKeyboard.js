const { Markup } = require('telegraf');

const IMAGE_ITEMS = [
  ['📷 Фото → Текст (OCR)', 'imageToText'], 
  ['🖼 Удалить фон', 'removeBackground'],
  ['🎨 Размытие', 'blurImage'],
  ['📉 Шакализатор', 'shakalizeImage'],
  ['🏷 Стикер → PNG', 'stickerToPng'],
  ['🏷 Фото → Стикер', 'imageToSticker'],
  ['📏 Изменить размер', 'resizeImage'],
  ['🗜 Сжать', 'compressImage'],
  ['💧 Водяной знак', 'watermarkImage'],
  ['🔄 Сменить формат', 'convertImage'],
  ['📷 Метаданные (EXIF)', 'imageMetadata'],
  ['🧹 Удалить метаданные', 'removeImageMetadata'],
  ['✏ Изменить метаданные', 'changeImageMetadata'],
  ['🖼 Генератор мемов', 'memeGenerator'],
  ['📉 Демотиватор', 'demotivator'],
];

function getImagesMenuKeyboard() {
  const rows = IMAGE_ITEMS.map(([label, key]) => [
    Markup.button.callback(label, `media:tool:${key}`),
  ]);
  rows.push([Markup.button.callback('⬅ Назад', 'main:home')]);
  return Markup.inlineKeyboard(rows);
}

module.exports = { IMAGE_ITEMS, getImagesMenuKeyboard };
