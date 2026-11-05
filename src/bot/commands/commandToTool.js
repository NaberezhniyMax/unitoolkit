/**
 * Маппинг слэш-команда -> список инструментов-кандидатов.
 *
 * Здесь только данные, никакой логики. Если под команду подходит несколько инструментов
 * (например /tomp3 -> videoToMp3 и voiceToMp3), конкретный выбирается по типу присланного файла
 * (см. mediaCommands.js: kind/mediaType + isSupportedFile).
 *
 * Элемент списка:
 *   tool   - ключ из MEDIA_TOOL_DEFINITIONS (например 'videoToMp3') либо TOOL_NAME документного
 *            инструмента (например 'ocrPdf');
 *   preset - (необязательно) заранее выбранное значение пресета: /topng = convertImage + 'png'.
 *            Если у инструмента есть пресеты, а preset не задан, покажется обычный выбор кнопками.
 *
 * Два семейства:
 *   /to<цель>   - конвертации без параметров;
 *   полные имена - операции с параметрами и остальные основные функции.
 *
 * НЕ реализованы, потому что инструментов под них в проекте нет: /towav, /pitch.
 */
const COMMAND_TO_TOOL = {
  // --- /to<цель>: конвертации ---
  tomp3: [{ tool: 'videoToMp3' }, { tool: 'voiceToMp3' }],
  togif: [{ tool: 'videoToGif' }],
  topng: [{ tool: 'convertImage', preset: 'png' }, { tool: 'stickerToPng' }],
  tojpg: [{ tool: 'convertImage', preset: 'jpg' }],
  towebp: [{ tool: 'convertImage', preset: 'webp' }],
  tomp4: [{ tool: 'convertVideo', preset: 'mp4' }],
  towebm: [{ tool: 'convertVideo', preset: 'webm' }],
  tovoice: [{ tool: 'mp3ToVoice' }],
  tocircle: [{ tool: 'videoToCircle' }],

  // --- полные имена: операции с параметрами ---
  voicetotext: [{ tool: 'voiceToText' }, { tool: 'videoToText' }],
  ocr: [{ tool: 'imageToText' }, { tool: 'ocrPdf' }],
  trim: [{ tool: 'trimAudio' }],
  compress: [{ tool: 'compressVideo' }, { tool: 'compressImage' }, { tool: 'compressPdf' }],
  resize: [{ tool: 'resizeImage' }, { tool: 'resizeVideo' }],
  mute: [{ tool: 'removeAudio' }],
  sticker: [{ tool: 'imageToSticker' }],

  // --- остальные основные функции ---
  volume: [{ tool: 'changeVolume' }],
  normalize: [{ tool: 'normalizeVolume' }],
  speedup: [{ tool: 'speedUpVideo' }, { tool: 'speedUpAudio' }],
  slowdown: [{ tool: 'slowDownVideo' }, { tool: 'slowDownAudio' }],
  reverse: [{ tool: 'reverseVideo' }, { tool: 'reverseAudio' }],
  extractaudio: [{ tool: 'extractAudio' }],
  fps: [{ tool: 'changeFps' }],
  nobg: [{ tool: 'removeBackground' }],
  blur: [{ tool: 'blurImage' }],
  shakal: [{ tool: 'shakalizeVideo' }, { tool: 'shakalizeImage' }],
  meta: [{ tool: 'videoMetadata' }, { tool: 'audioMetadata' }, { tool: 'imageMetadata' }],
};

module.exports = { COMMAND_TO_TOOL };
