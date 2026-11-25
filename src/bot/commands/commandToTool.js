/**
 * Маппинг слэш-команда -> список инструментов-кандидатов.
 *
 * Здесь только данные, никакой логики. Если под команду подходит несколько инструментов
 * (например /tomp3 -> videoToMp3 и voiceToMp3), конкретный выбирается по типу присланного файла
 * (см. mediaCommands.js: kind/mediaType + isSupportedFile + расширение).
 *
 * Элемент списка:
 *   tool       - ключ из MEDIA_TOOL_DEFINITIONS (например 'videoToMp3') либо TOOL_NAME документного
 *                или штучного инструмента (например 'ocrPdf', 'demotivator');
 *   preset     - (необязательно) заранее выбранное значение пресета: /topng = convertImage + 'png'.
 *                Если у инструмента есть пресеты, а preset не задан, покажется обычный выбор кнопками;
 *   step       - (необязательно) шаг ожидания, если он не 'awaitFile' (у мема и демотиватора 'awaitPhoto');
 *   params     - (необязательно) начальные параметры ожидания (например { files: [] } для imageToPdf);
 *   extensions - (необязательно) допустимые расширения файла, если инструмент принимает не весь раздел
 *                (txtToPdf берёт только .txt, imageToPdf - только JPG/PNG);
 *   label      - (необязательно) название типа файла для сообщений ("Word", "TXT", ...).
 *
 * Описания для справки по командам лежат отдельно: src/content/commandsContent.js.
 * /toformat с форматом (например "/toformat bmp") разрешается в mediaCommands.js из пресетов
 * convertImage/convertVideo и команд /to<формат>, поэтому здесь у него только режим выбора кнопками.
 *
 * НЕ реализованы, потому что инструментов под них в проекте нет: /towav, /pitch.
 */
const COMMAND_TO_TOOL = {
  // --- конвертации /to<цель> ---
  tomp3: [{ tool: 'videoToMp3' }, { tool: 'voiceToMp3' }],
  togif: [{ tool: 'videoToGif' }],
  topng: [{ tool: 'convertImage', preset: 'png' }, { tool: 'stickerToPng' }],
  tojpg: [{ tool: 'convertImage', preset: 'jpg' }],
  towebp: [{ tool: 'convertImage', preset: 'webp' }],
  tomp4: [{ tool: 'convertVideo', preset: 'mp4' }],
  towebm: [{ tool: 'convertVideo', preset: 'webm' }],
  tovoice: [{ tool: 'mp3ToVoice' }],
  topdf: [
    { tool: 'wordToPdf', label: 'Word' },
    { tool: 'txtToPdf', extensions: ['txt'], label: 'TXT' },
    { tool: 'imageToPdf', step: 'awaitFiles', params: { files: [] }, extensions: ['jpg', 'jpeg', 'png'], label: 'JPG/PNG' },
  ],
  toword: [{ tool: 'pdfToWord' }],
  tomd: [{ tool: 'toMd', label: 'документ' }],
  topages: [{ tool: 'pdfToImage' }],
  // Выбор формата кнопками по типу файла; "/toformat <формат>" - см. mediaCommands.js
  toformat: [{ tool: 'convertImage' }, { tool: 'convertVideo' }],

  // --- операции и основные функции ---
  voicetotext: [{ tool: 'voiceToText' }, { tool: 'videoToText' }],
  ocr: [{ tool: 'imageToText' }, { tool: 'ocrPdf' }],
  compress: [{ tool: 'compressVideo' }, { tool: 'compressImage' }, { tool: 'compressPdf' }],
  mute: [{ tool: 'removeAudio' }],
  sticker: [{ tool: 'imageToSticker' }],
  speedup: [{ tool: 'speedUpVideo' }, { tool: 'speedUpAudio' }],
  slowdown: [{ tool: 'slowDownVideo' }, { tool: 'slowDownAudio' }],
  reverse: [{ tool: 'reverseVideo' }, { tool: 'reverseAudio' }],
  extractaudio: [{ tool: 'extractAudio' }],
  nobg: [{ tool: 'removeBackground' }],
  blur: [{ tool: 'blurImage' }],
  shakal: [{ tool: 'shakalizeVideo' }, { tool: 'shakalizeImage' }],
  meta: [{ tool: 'videoMetadata' }, { tool: 'audioMetadata' }, { tool: 'imageMetadata' }],
  removemeta: [{ tool: 'removeImageMetadata' }],
  meme: [{ tool: 'memeGenerator', step: 'awaitPhoto', params: { mode: 'custom' }, label: 'фото' }],
  demotivator: [{ tool: 'demotivator', step: 'awaitPhoto', label: 'фото' }],
};

module.exports = { COMMAND_TO_TOOL };
