const { Markup } = require('telegraf');

const AUDIO_ITEMS = [
  ['📝 Голосовое → Текст', 'voiceToText'],
  ['🎤 MP3 → Голосовое', 'mp3ToVoice'],
  ['🎵 Голосовое → MP3', 'voiceToMp3'],
  ['✂ Обрезать аудио', 'trimAudio'],
  ['🔊 Изменить громкость', 'changeVolume'],
  ['🎧 Выровнять громкость', 'normalizeVolume'],
  ['⚡ Ускорить', 'speedUpAudio'],
  ['🐢 Замедлить', 'slowDownAudio'],
  ['🔄 Аудио задом наперёд', 'reverseAudio'],
  ['🎶 Склеить аудио', 'mergeAudio'],
  ['🔀 Разделить на 2 части', 'splitAudio'],
  ['ℹ Информация об аудио', 'audioMetadata'],
];

function getAudioMenuKeyboard() {
  const rows = AUDIO_ITEMS.map(([label, key]) => [
    Markup.button.callback(label, `media:tool:${key}`),
  ]);
  rows.push([Markup.button.callback('⬅ Назад', 'main:home')]);
  return Markup.inlineKeyboard(rows);
}

module.exports = { AUDIO_ITEMS, getAudioMenuKeyboard };
