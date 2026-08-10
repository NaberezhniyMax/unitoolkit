const { Markup } = require('telegraf');

const IMAGE_ITEMS = [
  ['📏 Resize', 'resizeImage'],
  ['🗜 Compress', 'compressImage'],
  ['🔄 Convert', 'convertImage'],
  ['💧 Watermark', 'watermarkImage'],
  ['🖼 Remove Background', 'removeBackground'],
  ['🎨 Blur', 'blurImage'],
  ['📉 Шакализатор', 'shakalizeImage'],
  ['📷 Metadata', 'imageMetadata'],
  ['🧹 Remove Metadata', 'removeImageMetadata'],
  ['✏ Change Metadata', 'changeImageMetadata'],
  ['🏷 Sticker → PNG', 'stickerToPng'],
  ['🏷 Image → Sticker', 'imageToSticker'],
  ['📷 Image → Text', 'imageToText'],
];

function getImagesMenuKeyboard() {
  const rows = IMAGE_ITEMS.map(([label, key]) => [
    Markup.button.callback(label, `media:tool:${key}`),
  ]);
  rows.push([Markup.button.callback('⬅ Назад', 'main:home')]);
  return Markup.inlineKeyboard(rows);
}

module.exports = { IMAGE_ITEMS, getImagesMenuKeyboard };
