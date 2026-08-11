const { Markup } = require('telegraf');

const IMAGE_ITEMS = [
  ['📷 Image → Text', 'imageToText'], 
  ['🖼 Remove Background', 'removeBackground'],
  ['🎨 Blur', 'blurImage'],
  ['📉 Шакализатор', 'shakalizeImage'],
  ['🏷 Sticker → PNG', 'stickerToPng'],
  ['🏷 Image → Sticker', 'imageToSticker'],
  ['📏 Resize', 'resizeImage'],
  ['🗜 Compress', 'compressImage'],
  ['💧 Watermark', 'watermarkImage'],
  ['🔄 Convert', 'convertImage'],
  ['📷 Metadata', 'imageMetadata'],
  ['🧹 Remove Metadata', 'removeImageMetadata'],
  ['✏ Change Metadata', 'changeImageMetadata'],
  ['🖼 Meme Generator', 'memeGenerator'],
  ['📉 Demotivator', 'demotivator'],
];

function getImagesMenuKeyboard() {
  const rows = IMAGE_ITEMS.map(([label, key]) => [
    Markup.button.callback(label, `media:tool:${key}`),
  ]);
  rows.push([Markup.button.callback('⬅ Назад', 'main:home')]);
  return Markup.inlineKeyboard(rows);
}

module.exports = { IMAGE_ITEMS, getImagesMenuKeyboard };
