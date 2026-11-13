const { Markup } = require('telegraf');

const VIDEO_ITEMS = [
  ['⭕ Видео → Кружок', 'videoToCircle'],
  ['🎞 Видео → GIF', 'videoToGif'],
  ['🎵 Video → MP3', 'videoToMp3'],
  ['📝 Видео → Текст', 'videoToText'],
  ['📉 Шакализатор', 'shakalizeVideo'],
  ['🔇 Убрать звук', 'removeAudio'],
  ['🎙 Извлечь звук', 'extractAudio'],
  ['✂ Обрезать видео', 'trimVideo'],
  ['🗜 Сжать видео', 'compressVideo'],
  ['⚡ Ускорить видео', 'speedUpVideo'],
  ['🐢 Замедлить видео', 'slowDownVideo'],
  ['🔄 Видео задом наперёд', 'reverseVideo'],
  ['📐 Изменить размер видео', 'resizeVideo'],
  ['🔄 Сменить формат', 'convertVideo'],
  ['💧 Добавить водяной знак', 'addWatermarkVideo'],
  ['🎬 Склеить видео', 'mergeVideos'],
  ['⏱ Изменить FPS (кадры/сек)', 'changeFps'],
  ['ℹ Информация о видео', 'videoMetadata'],
  
];

function getVideoMenuKeyboard() {
  const rows = VIDEO_ITEMS.map(([label, key]) => [
    Markup.button.callback(label, `media:tool:${key}`),
  ]);
  rows.push([Markup.button.callback('⬅ Назад', 'main:home')]);
  return Markup.inlineKeyboard(rows);
}

module.exports = { VIDEO_ITEMS, getVideoMenuKeyboard };
