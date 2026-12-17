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
      ['tomd', 'Документ → Markdown для нейросетей; /tomd текст - .md из текста; /tomd join текст - дописать в .md'],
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
      ['removemeta', 'удалить метаданные картинки'],
      ['meme', 'мем из вашего фото'],
      ['demotivator', 'демотиватор из вашего фото'],
    ],
  },
];

// Команды, которые работают с текстом, а не с файлами: у них нет инструмента-файла в
// commandToTool.js (они зарегистрированы в bot/commands/textCommands.js), поэтому группы
// вынесены отдельно от COMMAND_GROUPS.
const TEXT_COMMAND_GROUPS = [
  {
    title: 'Текст',
    commands: [
      ['toupper', 'ВЕРХНИЙ РЕГИСТР: /toupper текст'],
      ['tolower', 'нижний регистр: /tolower текст'],
      ['howmanywords', 'сколько слов и символов: /howmanywords текст'],
      ['poker', 'открыть Покер (Texas Hold\'em) в Mini App'],
      ['extract', 'извлечь страницы из PDF: /extract 1-3,5 (с файлом или ответом на PDF)'],
      ['txt', 'файл .txt из текста: /txt текст; дописать в файл: /txt join текст (ответом на .txt/.md или с файлом)'],
    ],
  },
  {
    title: 'Шифр Цезаря',
    commands: [
      ['caesar', 'зашифровать: /caesar +3 текст (без сдвига - сдвиг 3)'],
      ['uncaesar', 'расшифровать: /uncaesar +3 текст; без +сдвига перебирает все сдвиги'],
    ],
  },
  {
    title: 'Развлечения',
    commands: [
      ['cat', 'случайный котик'],
      ['fact', 'бесполезный факт (с переводом)'],
      ['excuse', 'случайная отмазка (с переводом)'],
    ],
  },
];

const TEXT_USAGE = 'Текстовые команды принимают текст после команды, либо работают как ответ (reply) на сообщение с текстом. Если текста нет, бот попросит прислать его.';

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
  const blocks = [...COMMAND_GROUPS, ...TEXT_COMMAND_GROUPS].map((group) => [
    `*${group.title}*`,
    ...group.commands.map(([name, description]) => `/${name} - ${description}`),
  ].join('\n'));
  return ['⌨️ *Команды*', '', USAGE.join('\n'), '', ...blocks.flatMap((block) => [block, '']), TOFORMAT_NOTE, '', TEXT_USAGE].join('\n');
}

module.exports = { COMMAND_GROUPS, TEXT_COMMAND_GROUPS, buildCommandsText };
