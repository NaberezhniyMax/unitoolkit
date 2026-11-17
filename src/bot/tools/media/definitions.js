const fs = require('fs/promises');
const path = require('path');
const { runCommand, commandExists } = require('./common/commandRunner');
const { safeOutputName } = require('./common/mediaUtils');

// Фирменный штамп Шакализатора — накладывается опционально поверх результата.
const SHAKAL_STAMP_PATH = path.join(__dirname, '../../../data/photo_assets/shakal_stamp.png');

/** Разбирает подпись к фото для Resize: либо одно число (ширина), либо "ШxВ". */
function parseResizeCaption(caption) {
  if (!caption) return null;
  const trimmed = String(caption).trim();
  const clampDimension = (value) => Math.min(8000, Math.max(16, Math.round(value)));

  const pairMatch = trimmed.match(/^(\d{1,5})\s*[xхXХ*]\s*(\d{1,5})$/);
  if (pairMatch) {
    return {
      width: clampDimension(Number(pairMatch[1])),
      height: clampDimension(Number(pairMatch[2])),
    };
  }

  const widthMatch = trimmed.match(/^(\d{1,5})$/);
  if (widthMatch) {
    return { width: clampDimension(Number(widthMatch[1])) };
  }

  return null;
}

const CONVERT_IMAGE_FORMATS = {
  png: { label: 'PNG', extension: '.png' },
  jpg: { label: 'JPG', extension: '.jpg' },
  webp: { label: 'WEBP', extension: '.webp' },
  bmp: { label: 'BMP', extension: '.bmp' },
  tiff: { label: 'TIFF', extension: '.tiff' },
  gif: { label: 'GIF', extension: '.gif' },
};

// videoCodec/audioCodec не заданы для gif — она обрабатывается отдельной веткой в
// buildArgs convertVideo (без звука, через палитровый fps/scale фильтр).
const CONVERT_VIDEO_FORMATS = {
  mp4: { label: 'MP4', extension: '.mp4', videoCodec: 'libx264', audioCodec: 'aac' },
  mov: { label: 'MOV', extension: '.mov', videoCodec: 'libx264', audioCodec: 'aac' },
  mkv: { label: 'MKV', extension: '.mkv', videoCodec: 'libx264', audioCodec: 'aac' },
  webm: { label: 'WEBM', extension: '.webm', videoCodec: 'libvpx-vp9', audioCodec: 'libopus' },
  avi: { label: 'AVI', extension: '.avi', videoCodec: 'mpeg4', audioCodec: 'libmp3lame' },
  gif: { label: 'GIF', extension: '.gif' },
};

async function ensureFfmpeg() {
  if (!(await commandExists('ffmpeg'))) {
    throw new Error('FFmpeg не найден на сервере.');
  }
}

function ffmpegArgs(input, output, args) {
  return ['-i', input, ...args, output];
}

/**
 * FFmpeg-фильтр atempo принимает множитель только в диапазоне 0.5–2.0 в большинстве
 * сборок. Для более сильного ускорения (например 4×) нужно сцепить несколько
 * atempo-фильтров подряд — эта функция раскладывает произвольный множитель
 * на цепочку допустимых шагов и не меняет поведение для уже существующих
 * пресетов (1.25×/1.5×/2× укладываются в один шаг, как и раньше).
 */
function atempoChain(speed) {
  const target = Number(speed);
  const steps = [];
  let remaining = target;

  while (remaining > 2.0) {
    steps.push(2.0);
    remaining /= 2.0;
  }
  while (remaining < 0.5) {
    steps.push(0.5);
    remaining /= 0.5;
  }
  steps.push(Number(remaining.toFixed(6)));

  return steps.map((step) => `atempo=${step}`).join(',');
}

/** Видео не имеет ограничения диапазона, как atempo — просто множитель PTS = 1/скорость. */
function ptsMultiplier(speed) {
  return (1 / Number(speed)).toFixed(6);
}

async function mergeWithFfmpeg(files, outputExtension) {
  await ensureFfmpeg();
  const workDir = files[0].workDir;
  const listPath = path.join(workDir, `concat-${Date.now()}.txt`);
  const outputName = safeOutputName('merged-media', outputExtension);
  const outputPath = path.join(workDir, outputName);
  const list = files.map((file) => `file '${file.localPath.replace(/'/g, "'\\''")}'`).join('\n');

  await fs.writeFile(listPath, list, 'utf8');
  await runCommand('ffmpeg', ['-y', '-f', 'concat', '-safe', '0', '-i', listPath, '-c', 'copy', outputPath], { timeoutMs: 180000 });

  return { outputPath, outputName };
}

const VIDEO_TOOLS = {
  videoToCircle: {
    key: 'videoToCircle',
    toolName: 'media_videoToCircle',
    category: 'video',
    mediaType: 'video',
    title: '⭕ *Video → Circle*',
    description: 'Превращает видео в круглое видеосообщение Telegram (video note). Длиннее 60 секунд Telegram кружки не принимает — видео обрезается до 59 секунд.',
    outputExtension: '.mp4',
    outputAs: 'videoNote',
    buildArgs: (input, output) => ffmpegArgs(input, output, [
      '-t', '59',
      '-vf', "crop='min(iw,ih)':'min(iw,ih)',scale=640:640",
      '-c:v', 'libx264',
      '-preset', 'veryfast',
      '-crf', '24',
      '-pix_fmt', 'yuv420p',
      '-c:a', 'aac',
      '-b:a', '128k',
    ]),
  },
  videoToGif: {
    key: 'videoToGif',
    toolName: 'media_videoToGif',
    category: 'video',
    mediaType: 'video',
    title: '🎞 *Video → GIF*',
    description: 'Конвертирует короткое видео в GIF.',
    outputExtension: '.gif',
    buildArgs: (input, output) => ffmpegArgs(input, output, ['-t', '10', '-vf', 'fps=12,scale=640:-1:flags=lanczos']),
  },
  videoToMp3: {
    key: 'videoToMp3',
    toolName: 'media_videoToMp3',
    category: 'video',
    mediaType: 'video',
    title: '🎵 *Video → MP3*',
    description: 'Извлекает аудиодорожку из видео в MP3.',
    outputExtension: '.mp3',
    outputAs: 'audio',
    buildArgs: (input, output) => ffmpegArgs(input, output, ['-vn', '-codec:a', 'libmp3lame', '-q:a', '2']),
  },
  removeAudio: {
    key: 'removeAudio',
    toolName: 'media_removeAudio',
    category: 'video',
    mediaType: 'video',
    title: '🔇 *Remove Audio*',
    description: 'Удаляет аудиодорожку из видео без изменения видеопотока.',
    outputExtension: '.mp4',
    outputAs: 'video',
    buildArgs: (input, output) => ffmpegArgs(input, output, ['-c:v', 'copy', '-an']),
  },
  extractAudio: {
    key: 'extractAudio',
    toolName: 'media_extractAudio',
    category: 'video',
    mediaType: 'video',
    title: '🎙 *Extract Audio*',
    description: 'Извлекает аудио из видео в M4A.',
    outputExtension: '.m4a',
    outputAs: 'audio',
    buildArgs: (input, output) => ffmpegArgs(input, output, ['-vn', '-c:a', 'aac', '-b:a', '192k']),
  },
  compressVideo: {
    key: 'compressVideo',
    toolName: 'media_compressVideo',
    category: 'video',
    mediaType: 'video',
    title: '🗜 *Compress Video*',
    description: 'Сжимает видео через H.264 с умеренной потерей размера.',
    outputExtension: '.mp4',
    outputAs: 'video',
    // params необязательны: бот вызывает без них (CRF 28, исходное разрешение), Mini App
    // передаёт crf (качество) и height (максимальная высота, 0 = как есть).
    buildArgs: (input, output, params = {}) => {
      const crf = Math.min(40, Math.max(18, Number(params.crf) || 28));
      const height = Math.round(Number(params.height) || 0);
      const scale = height >= 144 ? ['-vf', `scale=-2:'min(${height},ih)'`] : [];
      return ffmpegArgs(input, output, [...scale, '-c:v', 'libx264', '-preset', 'veryfast', '-crf', String(crf), '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '128k']);
    },
  },
  speedUpVideo: {
    key: 'speedUpVideo',
    toolName: 'media_speedUpVideo',
    category: 'video',
    mediaType: 'video',
    title: '⚡ *Speed Up*',
    description: 'Ускоряет видео (и звук, если он есть) в выбранное количество раз.',
    presetPrompt: 'Во сколько раз ускорить?',
    presets: [
      { label: '1.25×', value: '1.25' },
      { label: '1.5×', value: '1.5' },
      { label: '2×', value: '2.0' },
      { label: '4×', value: '4.0' },
    ],
    outputExtension: '.mp4',
    outputAs: 'video',
    // needsAudioProbe: mediaProcessor перед вызовом buildArgs проверяет ffprobe'ом,
    // есть ли у файла аудиодорожка, и передаёт результат в params.hasAudio — так атемпо
    // не пытается применяться к видео без звука (ffmpeg иначе падает с ошибкой фильтра).
    needsAudioProbe: true,
    buildArgs: (input, output, params) => ffmpegArgs(input, output, [
      '-filter:v', `setpts=${ptsMultiplier(params.preset)}*PTS`,
      ...(params.hasAudio ? ['-filter:a', atempoChain(params.preset), '-c:a', 'aac', '-b:a', '192k'] : ['-an']),
    ]),
  },
  slowDownVideo: {
    key: 'slowDownVideo',
    toolName: 'media_slowDownVideo',
    category: 'video',
    mediaType: 'video',
    title: '🐢 *Slow Down*',
    description: 'Замедляет видео (и звук, если он есть) в выбранное количество раз.',
    presetPrompt: 'Во сколько раз замедлить?',
    presets: [
      { label: '0.9×', value: '0.9' },
      { label: '0.75×', value: '0.75' },
      { label: '0.5×', value: '0.5' },
    ],
    outputExtension: '.mp4',
    outputAs: 'video',
    needsAudioProbe: true,
    buildArgs: (input, output, params) => ffmpegArgs(input, output, [
      '-filter:v', `setpts=${ptsMultiplier(params.preset)}*PTS`,
      ...(params.hasAudio ? ['-filter:a', atempoChain(params.preset), '-c:a', 'aac', '-b:a', '192k'] : ['-an']),
    ]),
  },
  reverseVideo: {
    key: 'reverseVideo',
    toolName: 'media_reverseVideo',
    category: 'video',
    mediaType: 'video',
    title: '🔄 *Reverse Video*',
    description: 'Разворачивает в обратном направлении видео и звук (если он есть).',
    outputExtension: '.mp4',
    outputAs: 'video',
    needsAudioProbe: true,
    buildArgs: (input, output, params) => ffmpegArgs(input, output, params.hasAudio
      ? ['-vf', 'reverse', '-af', 'areverse', '-c:a', 'aac', '-b:a', '192k']
      : ['-vf', 'reverse', '-an']),
  },
  resizeVideo: {
    key: 'resizeVideo',
    toolName: 'media_resizeVideo',
    category: 'video',
    mediaType: 'video',
    title: '📐 *Resize Video*',
    description: 'Меняет ширину видео на 1280px с сохранением пропорций.',
    outputExtension: '.mp4',
    outputAs: 'video',
    buildArgs: (input, output, params = {}) => {
      const raw = Math.round(Number(params.width) || 1280);
      const width = Math.min(7680, Math.max(16, raw)) - (Math.min(7680, Math.max(16, raw)) % 2); // чётная ширина для H.264
      return ffmpegArgs(input, output, ['-vf', `scale=${width}:-2`, '-c:a', 'copy']);
    },
  },
  videoMetadata: {
    key: 'videoMetadata',
    toolName: 'media_videoMetadata',
    category: 'video',
    mediaType: 'video',
    title: 'ℹ *Video Metadata*',
    description: 'Показывает длительность, разрешение, FPS, кодеки, битрейт, аудио и дату создания.',
    kind: 'metadata',
  },
  mergeVideos: {
    key: 'mergeVideos',
    toolName: 'media_mergeVideos',
    category: 'video',
    mediaType: 'video',
    title: '🎬 *Merge Videos*',
    description: 'Объединяет несколько видео в один файл. Лучше всего работает с файлами одного формата и кодека.',
    outputExtension: '.mp4',
    outputAs: 'video',
    multi: true,
    processMultiple: (files) => mergeWithFfmpeg(files, '.mp4'),
  },
  changeFps: {
    key: 'changeFps',
    toolName: 'media_changeFps',
    category: 'video',
    mediaType: 'video',
    title: '⏱ *Change FPS*',
    description: 'Изменяет FPS видео на 30.',
    outputExtension: '.mp4',
    outputAs: 'video',
    buildArgs: (input, output, params = {}) => {
      const fps = Math.min(120, Math.max(1, Math.round(Number(params.fps) || 30)));
      return ffmpegArgs(input, output, ['-filter:v', `fps=${fps}`, '-c:a', 'copy']);
    },
  },
  convertVideo: {
    key: 'convertVideo',
    toolName: 'media_convertVideo',
    category: 'video',
    mediaType: 'video',
    title: '🔄 *Convert*',
    description: 'Конвертирует видео в выбранный формат.',
    presetPrompt: 'В какой формат конвертировать?',
    presets: Object.entries(CONVERT_VIDEO_FORMATS).map(([value, { label }]) => ({ label, value })),
    // Расширение результата зависит от выбранного пресета — mp4/mov уйдут как video,
    // gif как animation, остальные (mkv/webm/avi) Telegram как "video" не всегда
    // корректно проигрывает, поэтому шлём документом (см. resolveOutputAs в
    // mediaResultSender.js).
    outputExtension: (params) => CONVERT_VIDEO_FORMATS[params.preset]?.extension || '.mp4',
    outputAsByExtension: true,
    // Как и Speed Up/Reverse Video — проверяем наличие звука перед сборкой аргументов,
    // чтобы не пытаться закодировать несуществующую аудиодорожку (ffmpeg иначе падает).
    needsAudioProbe: true,
    buildArgs: (input, output, params) => {
      const format = CONVERT_VIDEO_FORMATS[params.preset] || CONVERT_VIDEO_FORMATS.mp4;

      if (params.preset === 'gif') {
        return ffmpegArgs(input, output, ['-vf', 'fps=12,scale=640:-1:flags=lanczos']);
      }

      const videoArgs = format.videoCodec === 'libx264'
        ? ['-c:v', format.videoCodec, '-preset', 'veryfast', '-crf', '23', '-pix_fmt', 'yuv420p']
        : format.videoCodec === 'libvpx-vp9'
          ? ['-c:v', format.videoCodec, '-b:v', '0', '-crf', '32']
          : ['-c:v', format.videoCodec, '-q:v', '5'];

      const audioArgs = params.hasAudio ? ['-c:a', format.audioCodec, '-b:a', '128k'] : ['-an'];

      return ffmpegArgs(input, output, [...videoArgs, ...audioArgs]);
    },
  },
};

const AUDIO_TOOLS = {
  voiceToText: {
    key: 'voiceToText',
    toolName: 'media_voiceToText',
    category: 'audio',
    mediaType: 'audio',
    title: '📝 *Voice → Text*',
    description: 'Распознаёт речь в аудио/голосовом сообщении через Groq Whisper API (whisper-large-v3-turbo) и присылает текст.',
    hideDescription: true,
    kind: 'groqTranscribe',
  },
  videoToText: {
    key: 'videoToText',
    toolName: 'media_videoToText',
    category: 'video',
    mediaType: 'video',
    title: '📝 *Video → Text*',
    description: 'Извлекает звуковую дорожку из видео и распознаёт речь через Groq Whisper API (whisper-large-v3-turbo).',
    hideDescription: true,
    kind: 'videoTranscribe',
  },
  shakalizeVideo: {
    key: 'shakalizeVideo',
    toolName: 'media_shakalizeVideo',
    category: 'video',
    mediaType: 'video',
    title: '📉 *Шакализатор*',
    description: 'Ухудшает качество видео - будто снято на старый телефон и пересжато десять раз.',
    headerImage: SHAKAL_STAMP_PATH,
    outputExtension: '.mp4',
    outputAs: 'video',
    // Пикселизация кадра + сниженный fps + шум/цвет как у blurImage-версии + низкий битрейт
    // видео и звука - комплексный эффект «древнего устройства».
    buildArgs: (input, output) => ffmpegArgs(input, output, [
      '-vf', 'scale=iw*0.2:ih*0.2:flags=bilinear,scale=iw*5:ih*5:flags=neighbor,fps=15,noise=alls=14:allf=t,eq=saturation=0.65:contrast=1.15',
      '-b:v', '250k', '-b:a', '48k', '-ar', '22050',
    ]),
  },
  mp3ToVoice: {
    key: 'mp3ToVoice',
    toolName: 'media_mp3ToVoice',
    category: 'audio',
    mediaType: 'audio',
    title: '🎤 *MP3 → Voice*',
    description: 'Конвертирует аудио в OGG/Opus для голосового сообщения.',
    outputExtension: '.ogg',
    outputAs: 'voice',
    hideCaption: true,
    buildArgs: (input, output) => ffmpegArgs(input, output, ['-vn', '-c:a', 'libopus', '-b:a', '48k']),
  },
  voiceToMp3: {
    key: 'voiceToMp3',
    toolName: 'media_voiceToMp3',
    category: 'audio',
    mediaType: 'audio',
    title: '🎵 *Voice → MP3*',
    description: 'Конвертирует голосовое сообщение или аудио в MP3.',
    outputExtension: '.mp3',
    outputAs: 'audio',
    buildArgs: (input, output) => ffmpegArgs(input, output, ['-vn', '-codec:a', 'libmp3lame', '-q:a', '2']),
  },
  trimAudio: {
    key: 'trimAudio',
    toolName: 'media_trimAudio',
    category: 'audio',
    mediaType: 'audio',
    title: '✂ *Trim Audio*',
    description: 'Обрезает начало аудио до выбранной длительности.',
    presetPrompt: 'Сколько секунд оставить (с начала файла)?',
    presets: [
      { label: '5 сек', value: '5' },
      { label: '10 сек', value: '10' },
      { label: '15 сек', value: '15' },
      { label: '30 сек', value: '30' },
    ],
    customValueInput: {
      buttonLabel: '✏️ Своё значение',
      prompt: '✏️ Отправьте число секунд, которое нужно оставить с начала файла (например, `12`):',
      invalidMessage: 'Введите положительное целое число секунд (не больше 3600).',
      parse: (text) => {
        const normalized = String(text || '').trim().replace(',', '.');
        const value = Number(normalized);
        if (!Number.isFinite(value) || value <= 0 || value > 3600) return null;
        // Строка нужна как есть — buildArgs подставляет её напрямую в аргумент ffmpeg -t
        return String(value);
      },
    },
    outputExtension: '.mp3',
    outputAs: 'audio',
    buildArgs: (input, output, params) => ['-ss', '0', '-t', params.preset, '-i', input, '-codec:a', 'libmp3lame', '-q:a', '2', output],
  },
  changeVolume: {
    key: 'changeVolume',
    toolName: 'media_changeVolume',
    category: 'audio',
    mediaType: 'audio',
    title: '🔊 *Change Volume*',
    description: 'Изменяет громкость в выбранное количество раз.',
    presetPrompt: 'Во сколько раз изменить громкость?',
    presets: [
      { label: '0.5×', value: '0.5' },
      { label: '0.75×', value: '0.75' },
      { label: '1.25×', value: '1.25' },
      { label: '1.5×', value: '1.5' },
      { label: '2×', value: '2.0' },
    ],
    outputExtension: '.mp3',
    outputAs: 'audio',
    buildArgs: (input, output, params) => ffmpegArgs(input, output, ['-af', `volume=${params.preset}`, '-codec:a', 'libmp3lame']),
  },
  normalizeVolume: {
    key: 'normalizeVolume',
    toolName: 'media_normalizeVolume',
    category: 'audio',
    mediaType: 'audio',
    title: '🎧 *Normalize Volume*',
    description: 'Нормализует громкость аудио фильтром loudnorm.',
    outputExtension: '.mp3',
    outputAs: 'audio',
    buildArgs: (input, output) => ffmpegArgs(input, output, ['-af', 'loudnorm', '-codec:a', 'libmp3lame']),
  },
  speedUpAudio: {
    key: 'speedUpAudio',
    toolName: 'media_speedUpAudio',
    category: 'audio',
    mediaType: 'audio',
    title: '⚡ *Speed Up*',
    description: 'Ускоряет аудио в выбранное количество раз.',
    presetPrompt: 'Во сколько раз ускорить?',
    presets: [
      { label: '1.25×', value: '1.25' },
      { label: '1.5×', value: '1.5' },
      { label: '2×', value: '2.0' },
      { label: '4×', value: '4.0' },
    ],
    outputExtension: '.mp3',
    outputAs: 'audio',
    buildArgs: (input, output, params) => ffmpegArgs(input, output, ['-filter:a', atempoChain(params.preset), '-vn']),
  },
  slowDownAudio: {
    key: 'slowDownAudio',
    toolName: 'media_slowDownAudio',
    category: 'audio',
    mediaType: 'audio',
    title: '🐢 *Slow Down*',
    description: 'Замедляет аудио в выбранное количество раз.',
    presetPrompt: 'Во сколько раз замедлить?',
    presets: [
      { label: '0.9×', value: '0.9' },
      { label: '0.75×', value: '0.75' },
      { label: '0.5×', value: '0.5' },
    ],
    outputExtension: '.mp3',
    outputAs: 'audio',
    buildArgs: (input, output, params) => ffmpegArgs(input, output, ['-filter:a', atempoChain(params.preset), '-vn']),
  },
  reverseAudio: {
    key: 'reverseAudio',
    toolName: 'media_reverseAudio',
    category: 'audio',
    mediaType: 'audio',
    title: '🔄 *Reverse Audio*',
    description: 'Разворачивает аудио в обратном направлении.',
    outputExtension: '.mp3',
    outputAs: 'audio',
    buildArgs: (input, output) => ffmpegArgs(input, output, ['-af', 'areverse', '-vn']),
  },
  mergeAudio: {
    key: 'mergeAudio',
    toolName: 'media_mergeAudio',
    category: 'audio',
    mediaType: 'audio',
    title: '🎶 *Merge Audio*',
    description: 'Объединяет несколько аудиофайлов в один.',
    outputExtension: '.mp3',
    outputAs: 'audio',
    multi: true,
    processMultiple: (files) => mergeWithFfmpeg(files, '.mp3'),
  },
  audioMetadata: {
    key: 'audioMetadata',
    toolName: 'media_audioMetadata',
    category: 'audio',
    mediaType: 'audio',
    title: 'ℹ *Audio Metadata*',
    description: 'Показывает длительность, формат, битрейт, sample rate, каналы, теги и наличие обложки.',
    kind: 'metadata',
  },
};

const IMAGE_TOOLS = {
  stickerToPng: {
    key: 'stickerToPng',
    toolName: 'media_stickerToPng',
    category: 'images',
    mediaType: 'sticker',
    title: '🏷 *Sticker → PNG*',
    description: 'Конвертирует стикер Telegram в обычный PNG. Анимированные (TGS) стикеры не поддерживаются.',
    outputAs: 'photo',
    kind: 'stickerToPng',
  },
  imageToSticker: {
    key: 'imageToSticker',
    toolName: 'media_imageToSticker',
    category: 'images',
    mediaType: 'image',
    title: '🏷 *Image → Sticker*',
    description: 'Готовит изображение под Telegram-стикер: сначала конвертирует в PNG с прозрачностью, затем вписывает в 512×512 с сохранением пропорций. Присылает готовый стикер (WEBP) и PNG-файл для загрузки через @Stickers.',
    // Стикер - это не фото: как photo Telegram перекодирует картинку в JPEG и теряет прозрачность.
    // Поэтому шлём настоящий стикер (WEBP) и PNG документом (его принимает @Stickers).
    outputAs: 'stickerBundle',
    kind: 'imageToSticker',
  },
  imageToText: {
    key: 'imageToText',
    toolName: 'media_imageToText',
    category: 'images',
    mediaType: 'image',
    title: '📷 *Image → Text*',
    description: 'Распознаёт текст на изображении (OCR). Языки определяются автоматически: русский, украинский и английский.',
    kind: 'tesseractText',
  },
  resizeImage: {
    key: 'resizeImage',
    toolName: 'media_resizeImage',
    category: 'images',
    mediaType: 'image',
    title: '📏 *Resize*',
    description: 'Меняет размер изображения. По умолчанию — ширина 1280px с сохранением пропорций.',
    captionHint: [
      '💡 Хотите свой размер — пришлите фото с подписью:',
      '• число — новая ширина (пропорции сохранятся), например `800`',
      '• `ШxВ` — точный размер, например `1920x1080`',
      '',
      'Частые разрешения: 640x480, 1280x720 (HD), 1920x1080 (Full HD), 2560x1440 (2K), 3840x2160 (4K).',
    ].join('\n'),
    // Извлекает width/height из подписи к фото — если подписи нет или она не распознана,
    // используется размер по умолчанию (ширина 1280px) в buildArgs.
    parseCaption: parseResizeCaption,
    outputExtension: '.jpg',
    outputAs: 'photo',
    buildArgs: (input, output, params) => {
      const scale = params && params.width && params.height
        ? `scale=${params.width}:${params.height}`
        : `scale=${(params && params.width) || 1280}:-1`;
      return ffmpegArgs(input, output, ['-vf', scale, '-q:v', '3']);
    },
  },
  compressImage: {
    key: 'compressImage',
    toolName: 'media_compressImage',
    category: 'images',
    mediaType: 'image',
    title: '🗜 *Compress*',
    description: 'Сжимает изображение в JPEG с хорошим балансом размера и качества.',
    outputExtension: '.jpg',
    outputAs: 'photo',
    // params.qscale - шкала JPEG в ffmpeg (2 лучшее ... 31 худшее); по умолчанию 8, как раньше.
    buildArgs: (input, output, params = {}) => {
      const q = Math.min(31, Math.max(2, Math.round(Number(params.qscale) || 8)));
      return ffmpegArgs(input, output, ['-q:v', String(q)]);
    },
  },
  convertImage: {
    key: 'convertImage',
    toolName: 'media_convertImage',
    category: 'images',
    mediaType: 'image',
    title: '🔄 *Convert*',
    description: 'Конвертирует изображение в выбранный формат.',
    presetPrompt: 'В какой формат конвертировать?',
    presets: Object.entries(CONVERT_IMAGE_FORMATS).map(([value, { label }]) => ({ label, value })),
    // Расширение результата зависит от выбранного пресета — JPG/PNG уйдут как фото,
    // остальные форматы Telegram как "photo" не примет, поэтому шлём документом
    // (см. outputAsByExtension в mediaResultSender.js).
    outputExtension: (params) => CONVERT_IMAGE_FORMATS[params.preset]?.extension || '.png',
    outputAsByExtension: true,
    buildArgs: (input, output, params) => {
      const extra = params.preset === 'jpg' ? ['-q:v', '3'] : [];
      return ffmpegArgs(input, output, extra);
    },
  },
  removeBackground: {
    key: 'removeBackground',
    toolName: 'media_removeBackground',
    category: 'images',
    mediaType: 'image',
    title: '🖼 *Remove Background*',
    description: 'Удаляет фон: сначала пробует локальный rembg, а если он не установлен — облачный Poof API (нужен POOF_API_KEY).',
    outputExtension: '.png',
    outputAs: 'photo',
    kind: 'rembg',
  },
  blurImage: {
    key: 'blurImage',
    toolName: 'media_blurImage',
    category: 'images',
    mediaType: 'image',
    title: '🎨 *Blur*',
    description: 'Добавляет мягкое размытие изображения.',
    outputExtension: '.jpg',
    outputAs: 'photo',
    buildArgs: (input, output) => ffmpegArgs(input, output, ['-vf', 'boxblur=8:1', '-q:v', '3']),
  },
  shakalizeImage: {
    key: 'shakalizeImage',
    toolName: 'media_shakalizeImage',
    category: 'images',
    mediaType: 'image',
    title: '📉 *Шакализатор*',
    description: 'Ухудшает качество фото - будто снято и переслано десять раз на старом кнопочном телефоне.',
    // Картинка из data/photo_assets показывается в самом сообщении-приглашении
    // ("пришлите фото"), пока бот ждёт файл от пользователя — не накладывается
    // на результат обработки.
    headerImage: SHAKAL_STAMP_PATH,
    outputExtension: '.jpg',
    outputAs: 'photo',
    // Пикселизация (даунскейл ближайшим соседом с апскейлом обратно), шум и сниженная
    // насыщенность/резкость + тяжёлое JPEG-сжатие (-q:v ближе к 31 — низкое качество).
    buildArgs: (input, output) => ffmpegArgs(input, output, [
      '-vf', 'scale=iw*0.2:ih*0.2:flags=bilinear,scale=iw*5:ih*5:flags=neighbor,noise=alls=18:allf=t,eq=saturation=0.65:contrast=1.15',
      '-q:v', '30',
    ]),
  },
  imageMetadata: {
    key: 'imageMetadata',
    toolName: 'media_imageMetadata',
    category: 'images',
    mediaType: 'image',
    title: '📷 *Metadata*',
    description: 'Показывает формат, размер, разрешение, DPI, цвет, EXIF и GPS.',
    kind: 'metadata',
    metadataEngine: 'exiftool',
  },
  removeImageMetadata: {
    key: 'removeImageMetadata',
    toolName: 'media_removeImageMetadata',
    category: 'images',
    mediaType: 'image',
    title: '🧹 *Remove Metadata*',
    description: 'Удаляет все возможные метаданные через ExifTool без перекодирования изображения.',
    outputAs: 'photo',
    kind: 'exiftool',
    fallbackKind: 'stripExif',
    buildExifArgs: () => ['-all='],
  },
  changeImageMetadata: {
    key: 'changeImageMetadata',
    toolName: 'media_changeImageMetadata',
    category: 'images',
    mediaType: 'image',
    title: '✏ *Change Metadata*',
    description: 'Записывает базовые поля Author, Copyright, Description и Comment.',
    outputAs: 'photo',
    kind: 'exiftool',
    fallbackKind: 'writeExif',
    buildExifArgs: () => [
      '-Author=Toolkit',
      '-Copyright=Toolkit',
      '-Description=Processed by Toolkit',
      '-Comment=Processed by Toolkit',
    ],
  },
};

const MEDIA_TOOL_DEFINITIONS = {
  ...VIDEO_TOOLS,
  ...AUDIO_TOOLS,
  ...IMAGE_TOOLS,
};

module.exports = {
  VIDEO_TOOLS,
  AUDIO_TOOLS,
  IMAGE_TOOLS,
  MEDIA_TOOL_DEFINITIONS,
};
