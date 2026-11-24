const fs = require('fs/promises');
const path = require('path');
const { runCommand, commandExists } = require('./commandRunner');
const { formatBytes } = require('../../../../utils/fileUtils');
const { safeOutputName } = require('./mediaUtils');
const { removeBackgroundViaPoofApi } = require('./poofApi');
const { transcribeWithGroq } = require('./groqTranscription');
const { readExifFallback, stripExifFallback, writeBasicExifFallback } = require('./exifFallback');
const { createOcrWorker } = require('../../../../utils/ocrWorker');

async function ensureCommand(command, label) {
  if (!(await commandExists(command))) {
    throw new Error(`${label || command} не найден на сервере.`);
  }
}

async function runFfmpeg(args) {
  await ensureCommand('ffmpeg', 'FFmpeg');
  return runCommand('ffmpeg', ['-y', ...args], { timeoutMs: 180000 });
}

async function readFfprobe(filePath) {
  await ensureCommand('ffprobe', 'FFprobe');
  const { stdout } = await runCommand('ffprobe', [
    '-v', 'quiet',
    '-print_format', 'json',
    '-show_format',
    '-show_streams',
    filePath,
  ]);
  return JSON.parse(stdout || '{}');
}

async function readExifTool(filePath) {
  // ExifTool не установлен на сервере — используем pure-JS фоллбэк (exifr), чтобы
  // просмотр метаданных всё равно работал, а не падал с "не найден на сервере".
  if (!(await commandExists('exiftool'))) {
    return readExifFallback(filePath);
  }
  const { stdout } = await runCommand('exiftool', ['-json', filePath]);
  const data = JSON.parse(stdout || '[]');
  return data[0] || {};
}

function escapeMarkdown(value) {
  if (value === null || value === undefined) return value;
  return String(value).replace(/([_*`[\]])/g, '\\$1');
}

function findStream(metadata, type) {
  return (metadata.streams || []).find((stream) => stream.codec_type === type) || {};
}

function formatDuration(seconds) {
  const value = Number(seconds || 0);
  if (!Number.isFinite(value)) return 'неизвестно';
  const mins = Math.floor(value / 60);
  const secs = Math.round(value % 60);
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

function formatMetadata(metadata, file, mediaType) {
  const format = metadata.format || {};
  const video = findStream(metadata, 'video');
  const audio = findStream(metadata, 'audio');
  const tags = { ...(format.tags || {}), ...(video.tags || {}), ...(audio.tags || {}) };
  const fileName = escapeMarkdown(file.fileName);

  if (mediaType === 'video') {
    return [
      'ℹ *Video Metadata*',
      '',
      `Файл: ${fileName}`,
      `Размер: ${formatBytes(file.fileSize || Number(format.size || 0))}`,
      `Длительность: ${formatDuration(format.duration)}`,
      `Разрешение: ${video.width || 'н/д'}×${video.height || 'н/д'}`,
      `FPS: ${escapeMarkdown(video.avg_frame_rate || video.r_frame_rate) || 'н/д'}`,
      `Видео кодек: ${escapeMarkdown(video.codec_name) || 'н/д'}`,
      `Битрейт: ${escapeMarkdown(format.bit_rate || video.bit_rate) || 'н/д'}`,
      `Есть аудио: ${audio.codec_name ? 'да' : 'нет'}`,
      `Аудиокодек: ${escapeMarkdown(audio.codec_name) || 'н/д'}`,
      `Частота аудио: ${escapeMarkdown(audio.sample_rate) || 'н/д'}`,
      `Каналы: ${audio.channels || 'н/д'}`,
      `Ориентация: ${escapeMarkdown(tags.rotate || video.display_aspect_ratio) || 'н/д'}`,
      `Дата создания: ${escapeMarkdown(tags.creation_time) || 'н/д'}`,
    ].join('\n');
  }

  if (mediaType === 'audio') {
    return [
      'ℹ *Audio Metadata*',
      '',
      `Файл: ${fileName}`,
      `Размер: ${formatBytes(file.fileSize || Number(format.size || 0))}`,
      `Длительность: ${formatDuration(format.duration)}`,
      `Формат: ${escapeMarkdown(format.format_name) || 'н/д'}`,
      `Битрейт: ${escapeMarkdown(format.bit_rate || audio.bit_rate) || 'н/д'}`,
      `Sample rate: ${escapeMarkdown(audio.sample_rate) || 'н/д'}`,
      `Каналы: ${audio.channels || 'н/д'}`,
      `Кодек: ${escapeMarkdown(audio.codec_name) || 'н/д'}`,
      `Исполнитель: ${escapeMarkdown(tags.artist) || 'н/д'}`,
      `Альбом: ${escapeMarkdown(tags.album) || 'н/д'}`,
      `Жанр: ${escapeMarkdown(tags.genre) || 'н/д'}`,
      `Дата: ${escapeMarkdown(tags.date || tags.year) || 'н/д'}`,
      `Обложка: ${(metadata.streams || []).some((stream) => stream.disposition?.attached_pic) ? 'есть' : 'нет'}`,
    ].join('\n');
  }

  return [
    '📷 *Image Metadata*',
    '',
    `Файл: ${fileName}`,
    `Размер: ${formatBytes(file.fileSize || Number(format.size || 0))}`,
    `Формат: ${escapeMarkdown(format.format_name) || 'н/д'}`,
    `Ширина: ${video.width || 'н/д'}`,
    `Высота: ${video.height || 'н/д'}`,
    `Разрешение: ${video.width && video.height ? `${video.width}×${video.height}` : 'н/д'}`,
    `Цветовая модель: ${escapeMarkdown(video.pix_fmt) || 'н/д'}`,
    `Глубина цвета: ${video.bits_per_raw_sample || 'н/д'}`,
    `Дата создания: ${escapeMarkdown(tags.creation_time) || 'н/д'}`,
    `EXIF:\n\`\`\`\n${Object.keys(tags).length ? JSON.stringify(tags, null, 2).slice(0, 2500) : 'н/д'}\n\`\`\``,
  ].join('\n');
}

async function processMetadata(config, file) {
  if (config.metadataEngine === 'exiftool') {
    const exif = await readExifTool(file.localPath);
    return [
      config.title,
      '',
      `Файл: ${escapeMarkdown(file.fileName)}`,
      `Формат: ${escapeMarkdown(exif.FileType || exif.MIMEType) || 'н/д'}`,
      `Размер: ${escapeMarkdown(exif.FileSize) || formatBytes(file.fileSize || 0)}`,
      `Ширина: ${exif.ImageWidth || 'н/д'}`,
      `Высота: ${exif.ImageHeight || 'н/д'}`,
      `DPI: ${escapeMarkdown(exif.XResolution || exif.YResolution) || 'н/д'}`,
      `Цветовая модель: ${escapeMarkdown(exif.ColorType || exif.ColorSpace) || 'н/д'}`,
      `Глубина цвета: ${exif.BitDepth || 'н/д'}`,
      `Дата создания: ${escapeMarkdown(exif.CreateDate || exif.DateTimeOriginal) || 'н/д'}`,
      `GPS: ${escapeMarkdown(exif.GPSPosition) || 'н/д'}`,
      '',
      'EXIF:',
      `\`\`\`\n${JSON.stringify(exif, null, 2).slice(0, 3000)}\n\`\`\``,
    ].join('\n');
  }

  const metadata = await readFfprobe(file.localPath);
  return formatMetadata(metadata, file, config.mediaType);
}

/**
 * Проверяет через ffprobe, есть ли в файле аудиопоток. Используется инструментами вроде
 * Speed Up/Slow Down/Reverse Video (needsAudioProbe: true в definitions.js), чтобы не
 * пытаться применить аудиофильтр к видео без звука — ffmpeg в этом случае падает с
 * ошибкой ("Stream specifier ':a' in filtergraph ... matches no streams"). Любая ошибка
 * ffprobe трактуется как "звука нет" — инструмент в этом случае просто обработает видео
 * без звука, как и раньше, а не упадёт целиком.
 */
async function probeHasAudio(filePath) {
  try {
    const metadata = await readFfprobe(filePath);
    return (metadata.streams || []).some((stream) => stream.codec_type === 'audio');
  } catch (err) {
    return false;
  }
}

async function processWithFfmpeg(config, file, params) {
  // outputExtension может быть строкой (большинство инструментов) либо функцией от
  // params (например Convert, где расширение выбирает сам пользователь пресетом).
  const outputExtension = typeof config.outputExtension === 'function'
    ? config.outputExtension(params)
    : config.outputExtension;
  const outputName = safeOutputName(file.fileName, outputExtension);
  const outputPath = path.join(file.workDir, outputName);
  const effectiveParams = config.needsAudioProbe
    ? { ...params, hasAudio: await probeHasAudio(file.localPath) }
    : params;
  const args = config.buildArgs(file.localPath, outputPath, effectiveParams);
  await runFfmpeg(args);
  return { outputPath, outputName };
}

async function processWithExifTool(config, file) {
  const outputName = safeOutputName(file.fileName, config.outputExtension || path.extname(file.fileName));
  const outputPath = path.join(file.workDir, outputName);

  if (!(await commandExists('exiftool'))) {
    // ExifTool не установлен на сервере — используем pure-JS фоллбэк (piexifjs).
    // Работает только для JPEG (см. exifFallback.js); для остальных форматов
    // fallback-функции бросают понятную ошибку, которую покажет вызывающий код.
    if (config.fallbackKind === 'stripExif') {
      await stripExifFallback(file.localPath, outputPath);
      return { outputPath, outputName };
    }
    if (config.fallbackKind === 'writeExif') {
      await writeBasicExifFallback(file.localPath, outputPath);
      return { outputPath, outputName };
    }
    throw new Error('ExifTool не найден на сервере.');
  }

  await fs.copyFile(file.localPath, outputPath);
  await runCommand('exiftool', [...config.buildExifArgs(), '-overwrite_original', outputPath], { timeoutMs: 60000 });
  return { outputPath, outputName };
}

async function processRemoveBackground(config, file) {
  const outputName = safeOutputName(file.fileName, '.png');
  const outputPath = path.join(file.workDir, outputName);

  if (await commandExists('rembg')) {
    await runCommand('rembg', ['i', file.localPath, outputPath], { timeoutMs: 180000 });
    return { outputPath, outputName };
  }

  if (process.env.POOF_API_KEY) {
    const resultBuffer = await removeBackgroundViaPoofApi(file.localPath);
    await fs.writeFile(outputPath, resultBuffer);
    return { outputPath, outputName };
  }

  throw new Error(
    'Remove Background недоступен: rembg сломался на сервере.',
  );
}

const MAX_TRANSCRIPT_LENGTH = 3500; // безопасный запас под лимит длины сообщения Telegram

async function processVoiceToText(config, file) {
  const text = await transcribeWithGroq(file.localPath);

  if (!text) {
    return { text: 'ℹ *Voice → Text*\n\n⚠️ Речь не распознана - файл может быть пустым или без разборчивой речи.' };
  }

  const trimmed = text.length > MAX_TRANSCRIPT_LENGTH
    ? `${text.slice(0, MAX_TRANSCRIPT_LENGTH)}\n...(обрезано)`
    : text;

  // Расшифровка — произвольная человеческая речь и может содержать символы,
  // ломающие Markdown-разметку (_, *, `, [, ]), поэтому экранируем перед отправкой —
  // раньше это приводило к ошибке Telegram "can't parse entities" и результат
  // подменялся сообщением об ошибке вместо самой расшифровки.
  return { text: `🎤 *Voice → Text*\n\n${escapeMarkdown(trimmed)}` };
}

/**
 * Video → Text: сначала извлекает звуковую дорожку из видео во временный mp3
 * (ffmpeg), затем распознаёт её тем же Groq Whisper API, что и Voice → Text.
 * Временный аудиофайл удаляется сразу после распознавания, независимо от результата.
 */
async function processVideoToText(config, file) {
  const audioName = safeOutputName(file.fileName, '.mp3');
  const audioPath = path.join(file.workDir, `extracted-${audioName}`);
  await runFfmpeg(['-i', file.localPath, '-vn', '-ar', '16000', '-ac', '1', '-b:a', '64k', audioPath]);

  try {
    const text = await transcribeWithGroq(audioPath);

    if (!text) {
      return { text: `${config.title}\n\n⚠️ Речь не распознана - в видео может не быть разборчивой речи или звуковой дорожки.` };
    }

    const trimmed = text.length > MAX_TRANSCRIPT_LENGTH
      ? `${text.slice(0, MAX_TRANSCRIPT_LENGTH)}\n...(обрезано)`
      : text;

    return { text: `${config.title}\n\n${escapeMarkdown(trimmed)}` };
  } finally {
    await fs.unlink(audioPath).catch(() => {});
  }
}

async function processStickerToPng(config, file) {
  const ext = path.extname(file.fileName).toLowerCase();

  if (ext === '.tgs') {
    throw new Error('Анимированные стикеры (TGS) пока не поддерживаются - только статичные (WEBP) и видео-стикеры (WEBM).');
  }

  const outputName = safeOutputName(file.fileName, '.png');
  const outputPath = path.join(file.workDir, outputName);

  if (ext === '.webm') {
    // Видео-стикер — берём первый кадр
    await runFfmpeg(['-i', file.localPath, '-vframes', '1', outputPath]);
  } else {
    await runFfmpeg(['-i', file.localPath, outputPath]);
  }

  return { outputPath, outputName };
}

// Требования Telegram к статичному стикеру: одна сторона ровно 512 px, вторая не больше; PNG/WEBP с
// прозрачностью; файл не тяжелее 512 КБ.
const STICKER_SIZE = 512;
const STICKER_MAX_BYTES = 512 * 1024;

async function processImageToSticker(config, file) {
  const pngName = safeOutputName(file.fileName, '.png');
  const pngPath = path.join(file.workDir, pngName);
  const normalizedPath = path.join(file.workDir, `normalized-${Date.now()}.png`);

  // 1) Предварительная конвертация в PNG с альфа-каналом: JPG, WEBP (в т.ч. анимированный - берём первый кадр)
  //    и прочие форматы приводятся к одному виду, чтобы дальнейшие шаги не зависели от исходного формата.
  try {
    await runFfmpeg(['-i', file.localPath, '-frames:v', '1', '-vf', 'format=rgba', normalizedPath]);
  } catch (err) {
    // FFmpeg не умеет читать анимированный WEBP - самая частая причина сбоя на этом шаге.
    throw new Error('Не удалось прочитать изображение. Поддерживаются JPG, PNG и статичный WEBP (анимированный WEBP не поддерживается).');
  }

  // 2) Вписываем в 512x512 без искажений (мелкие картинки увеличиваются, большие уменьшаются).
  await runFfmpeg([
    '-i', normalizedPath,
    '-vf', `scale=${STICKER_SIZE}:${STICKER_SIZE}:force_original_aspect_ratio=decrease:flags=lanczos,format=rgba`,
    '-frames:v', '1',
    pngPath,
  ]);

  // 3) WEBP - формат настоящего стикера. Подбираем качество, чтобы уложиться в 512 КБ.
  //    Если в сборке FFmpeg нет libwebp, остаётся PNG (его принимает @Stickers).
  let stickerPath = null;
  const webpPath = path.join(file.workDir, safeOutputName(file.fileName, '.webp'));
  for (const quality of [90, 75, 55, 35]) {
    try {
      // eslint-disable-next-line no-await-in-loop
      await runFfmpeg(['-i', pngPath, '-c:v', 'libwebp', '-lossless', '0', '-q:v', String(quality), '-compression_level', '6', '-frames:v', '1', webpPath]);
      // eslint-disable-next-line no-await-in-loop
      const { size } = await fs.stat(webpPath);
      if (size <= STICKER_MAX_BYTES) { stickerPath = webpPath; break; }
    } catch (err) {
      break;
    }
  }

  await fs.rm(normalizedPath, { force: true });
  return { outputPath: pngPath, outputName: pngName, stickerPath };
}

// Языки OCR. Смесь 'rus+ukr+eng' одним проходом плохо читает чисто английский текст:
// tesseract подмешивает похожие кириллические буквы (a/а, o/о, p/р, H/Н...). Поэтому, если
// в результате почти нет кириллицы, делается второй проход только английской моделью, и
// берётся тот результат, в котором распознавание увереннее. tesseract.js сам скачивает
// недостающие языковые пакеты (ukr.traineddata и др.) при первом использовании.
const OCR_LANGUAGE_MULTI = 'rus+ukr+eng';
const OCR_LANGUAGE_ENGLISH = 'eng';
const CYRILLIC_THRESHOLD_FOR_SECOND_PASS = 0.05; // доля кириллицы среди букв
const CYRILLIC_THRESHOLD_FOR_CYRILLIC_TEXT = 0.3;
const MAX_OCR_TEXT_LENGTH = 3500; // безопасный запас под лимит длины сообщения Telegram

async function recognizeWithLanguage(imagePath, language) {
  const worker = await createOcrWorker(language);
  try {
    const { data } = await worker.recognize(imagePath);
    return { text: (data.text || '').trim(), confidence: Number(data.confidence) || 0 };
  } finally {
    await worker.terminate();
  }
}

function cyrillicShare(text) {
  const cyrillic = (text.match(/[\u0400-\u04FF]/g) || []).length;
  const latin = (text.match(/[A-Za-z]/g) || []).length;
  const letters = cyrillic + latin;
  return letters ? cyrillic / letters : 0;
}

/**
 * Распознаёт текст на русском, украинском и английском. Сначала общий проход; если текст
 * получился (почти) без кириллицы - перепроверяет его английской моделью.
 */
async function recognizeAuto(imagePath) {
  const multi = await recognizeWithLanguage(imagePath, OCR_LANGUAGE_MULTI);

  // Кириллица есть - это русский/украинский (возможно, с английскими вставками), общий
  // проход для такого текста и предназначен.
  if (multi.text && cyrillicShare(multi.text) >= CYRILLIC_THRESHOLD_FOR_SECOND_PASS) {
    return multi.text;
  }

  const english = await recognizeWithLanguage(imagePath, OCR_LANGUAGE_ENGLISH);
  if (!english.text) return multi.text;
  if (!multi.text) return english.text;

  // Если общий проход всё же нашёл заметную долю кириллицы, английский результат должен
  // быть заметно увереннее, чтобы его предпочесть; иначе берём тот, что увереннее.
  const margin = cyrillicShare(multi.text) >= CYRILLIC_THRESHOLD_FOR_CYRILLIC_TEXT ? 20 : 0;
  return english.confidence > multi.confidence + margin ? english.text : multi.text;
}

async function processImageToText(config, file) {
  const text = await recognizeAuto(file.localPath);

  if (!text) {
    return { text: `${config.title}\n\n⚠️ Текст на изображении не найден.` };
  }

  const trimmed = text.length > MAX_OCR_TEXT_LENGTH ? `${text.slice(0, MAX_OCR_TEXT_LENGTH)}\n...(обрезано)` : text;
  return { text: `${config.title}\n\n✅ Распознанный текст:\n\n${escapeMarkdown(trimmed)}` };
}

async function processMedia(config, file, params = {}) {
  if (config.kind === 'metadata') {
    return { text: await processMetadata(config, file) };
  }

  if (config.kind === 'groqTranscribe') {
    return processVoiceToText(config, file);
  }

  if (config.kind === 'videoTranscribe') {
    return processVideoToText(config, file);
  }

  if (config.kind === 'exiftool') {
    return processWithExifTool(config, file);
  }

  if (config.kind === 'rembg') {
    return processRemoveBackground(config, file);
  }

  if (config.kind === 'stickerToPng') {
    return processStickerToPng(config, file);
  }

  if (config.kind === 'imageToSticker') {
    return processImageToSticker(config, file);
  }

  if (config.kind === 'tesseractText') {
    return processImageToText(config, file);
  }

  return processWithFfmpeg(config, file, params);
}

module.exports = { processMedia, runFfmpeg };
