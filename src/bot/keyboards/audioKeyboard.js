const { Markup } = require('telegraf');

const AUDIO_ITEMS = [
  ['📝 Voice → Text', 'voiceToText'],
  ['🎤 MP3 → Voice', 'mp3ToVoice'],
  ['🎵 Voice → MP3', 'voiceToMp3'],
  ['✂ Trim Audio', 'trimAudio'],
  ['🔊 Change Volume', 'changeVolume'],
  ['🎧 Normalize Volume', 'normalizeVolume'],
  ['⚡ Speed Up', 'speedUpAudio'],
  ['🐢 Slow Down', 'slowDownAudio'],
  ['🔄 Reverse Audio', 'reverseAudio'],
  ['🎶 Merge Audio', 'mergeAudio'],
  ['🔀 Split Audio', 'splitAudio'],
  ['ℹ Audio Metadata', 'audioMetadata'],
];

function getAudioMenuKeyboard() {
  const rows = AUDIO_ITEMS.map(([label, key]) => [
    Markup.button.callback(label, `media:tool:${key}`),
  ]);
  rows.push([Markup.button.callback('⬅ Назад', 'main:home')]);
  return Markup.inlineKeyboard(rows);
}

module.exports = { AUDIO_ITEMS, getAudioMenuKeyboard };
