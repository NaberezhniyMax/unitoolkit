// Справка по слэш-командам (кнопка "Команды" в /help). Только тексты: сами команды и
// инструменты описаны в src/bot/commands/commandToTool.js, согласованность проверяет тест.
const COMMAND_GROUPS = [
  {
    title: 'Конвертации',
    commands: [
      ['tomp3', 'видео → MP3 или голосовое/аудио → MP3'],
      ['togif', 'видео → GIF'],
      ['topng', 'картинка → PNG или стикер → PNG'],
      ['tojpg', 'картинка → JPG'],
      ['towebp', 'картинка → WebP'],
      ['tomp4', 'видео → MP4'],
      ['towebm', 'видео → WebM'],
      ['tovoice', 'аудио → голосовое'],
      ['topdf', 'Word, TXT или JPG/PNG → PDF'],
      ['toword', 'PDF → Word'],
      ['topages', 'PDF → картинки'],
      ['toformat', 'выбрать формат кнопками, либо сразу: /toformat bmp'],
    ],
  },
  {
    title: 'Операции с файлами',
    commands: [
      ['voicetotext', 'голосовое или видео → текст'],
      ['ocr', 'текст с изображения или из PDF'],
      ['compress', 'сжатие видео, картинки или PDF'],
      ['mute', 'убрать звук из видео'],
      ['sticker', 'картинка → стикер'],
      ['speedup', 'ускорить видео или аудио'],
      ['slowdown', 'замедлить видео или аудио'],
      ['reverse', 'реверс видео или аудио'],
      ['extractaudio', 'достать звук из видео'],
      ['nobg', 'убрать фон с картинки'],
      ['blur', 'размыть картинку'],
      ['shakal', 'понизить качество видео или картинки'],
      ['meta', 'метаданные видео, аудио или изображения'],
      ['removemeta', 'удалить метаданные картинки или PDF'],
      ['meme', 'мем из вашего фото'],
      ['demotivator', 'демотиватор из вашего фото'],
    ],
  },
];

const TOFORMAT_NOTE = 'Форматы для /toformat: (topng и т.д.) png, jpg, webp, bmp, tiff, gif (картинки); mp4, mov, mkv, webm, avi, gif (видео); mp3, voice, pdf, word.';

const USAGE = [
  'Как пользоваться командой:',
  ' отправьте файл и в подписи напишите команду;',
  ' или напишите команду и сразу пришлите файл;',
  ' или ответьте (reply) командой на сообщение с файлом.',
  '',
  'Если бот уже ждёт файл, просто ответьте точкой «.» на нужное сообщение - бот возьмёт этот файл.',
];

function buildCommandsText() {
  const blocks = COMMAND_GROUPS.map((group) => [
    `*${group.title}*`,
    ...group.commands.map(([name, description]) => `/${name} - ${description}`),
  ].join('\n'));
  return ['⌨️ *Команды*', '', USAGE.join('\n'), '', ...blocks.flatMap((block) => [block, '']), TOFORMAT_NOTE].join('\n');
}

module.exports = { COMMAND_GROUPS, buildCommandsText };
