const { Markup } = require('telegraf');

const VIDEO_ITEMS = [
  ['⭕ Video → Circle', 'videoToCircle'],
  ['🎞 Video → GIF', 'videoToGif'],
  ['🎵 Video → MP3', 'videoToMp3'],
  ['🔇 Remove Audio', 'removeAudio'],
  ['🎙 Extract Audio', 'extractAudio'],
  ['✂ Trim Video', 'trimVideo'],
  ['🗜 Compress Video', 'compressVideo'],
  ['⚡ Speed Up', 'speedUpVideo'],
  ['🐢 Slow Down', 'slowDownVideo'],
  ['🔄 Reverse Video', 'reverseVideo'],
  ['📸 Generate Thumbnail', 'generateThumbnail'],
  ['📐 Resize Video', 'resizeVideo'],
  ['💧 Add Watermark', 'addWatermarkVideo'],
  ['ℹ Video Metadata', 'videoMetadata'],
  ['🎬 Merge Videos', 'mergeVideos'],
  ['⏱ Change FPS', 'changeFps'],
  ['📝 Video → Text', 'videoToText'],
  ['📉 Шакализатор', 'shakalizeVideo'],
];

function getVideoMenuKeyboard() {
  const rows = VIDEO_ITEMS.map(([label, key]) => [
    Markup.button.callback(label, `media:tool:${key}`),
  ]);
  rows.push([Markup.button.callback('⬅ Назад', 'main:home')]);
  return Markup.inlineKeyboard(rows);
}

module.exports = { VIDEO_ITEMS, getVideoMenuKeyboard };
