const fs = require('fs/promises');
const path = require('path');
const {
  HeadlessContext, press, feedFile, feedText, prepareInputFile, stripMarkdown, FAILURE_PREFIX, getAwaitingInput,
} = require('./headless');
const { setAwaitingInput } = require('../utils/session');
const { assertPublicTarget } = require('./ssrfGuard');
const { cleanupWorkDir } = require('../utils/fileUtils');

// Серверные раннеры: toolId из catalog.json -> как именно запустить существующий инструмент бота
// "по-человечески" (нажать те же кнопки и прислать те же файлы/текст, что пользователь в чате).
// Ленивые require - чтобы тяжёлые модули бота подгружались только при первом запуске.
const lazy = (fn) => { let value; return () => { if (value === undefined) value = fn(); return value; }; };
const mediaTools = lazy(() => require('../bot/tools/media'));
const mediaDefs = lazy(() => require('../bot/tools/media/definitions').MEDIA_TOOL_DEFINITIONS);
const docTools = lazy(() => require('../bot/tools/documents'));
const netTools = lazy(() => require('../bot/tools/network'));
const targetHandler = lazy(() => require('../bot/handlers/networkTargetHandler'));
const targetDetector = lazy(() => require('../bot/tools/network/common/targetDetector'));

class UserFacingError extends Error {}

/** Что инструмент ждёт сейчас - и подставляет доп. параметры (Mini App знает больше, чем кнопки бота). */
function mergeAwaitingParams(ctx, extra) {
  const awaiting = getAwaitingInput(ctx);
  if (awaiting && extra && Object.keys(extra).length) awaiting.params = { ...(awaiting.params || {}), ...extra };
}

const num = (value, fallback) => {
  const n = Number(String(value ?? '').replace(',', '.'));
  return Number.isFinite(n) ? n : fallback;
};

/* ------------------------------------------------------------------ media */

/**
 * @param {string} key - ключ в MEDIA_TOOL_DEFINITIONS либо имя модуля инструмента
 * @param {{ mode?: string, preset?: Function, extra?: Function, caption?: Function }} [options]
 *   mode: plain | preset | multi | split | two | customPreset
 */
function media(key, options = {}) {
  return {
    botAction: `media:tool:${key}`,
    async run(ctx, input) {
      const tool = mediaTools()[`media_${key}`];
      if (!tool) throw new Error(`Инструмент ${key} не найден в боте`);
      const def = mediaDefs()[key];
      const mode = options.mode || (def?.multi ? 'multi' : def?.presets ? 'preset' : 'plain');
      const extra = options.extra ? options.extra(input.params) : {};
      const files = input.files;

      if (options.caption) files[0].caption = options.caption(input.params);

      if (mode === 'preset') {
        const value = String(options.preset ? options.preset(input.params) : input.params.preset);
        if (!def.presets.some((p) => p.value === value)) throw new UserFacingError('Недопустимое значение параметра.');
        await press(ctx, `media:tool:${key}:preset:${value}`);
        mergeAwaitingParams(ctx, extra);
        await feedFile(ctx, tool, files[0]);
        return;
      }

      if (mode === 'customPreset') {
        const seconds = num(options.preset ? options.preset(input.params) : input.params.preset, NaN);
        if (!(seconds > 0)) throw new UserFacingError('Укажите положительное число секунд.');
        await press(ctx, `media:tool:${key}:customPreset`);
        await feedText(ctx, tool, String(seconds));
        await feedFile(ctx, tool, files[0]);
        return;
      }

      if (mode === 'multi') {
        if (files.length < 2) throw new UserFacingError('Нужно минимум 2 файла.');
        await press(ctx, `media:tool:${key}`);
        for (const file of files) {
          // eslint-disable-next-line no-await-in-loop
          await feedFile(ctx, tool, file);
        }
        await press(ctx, `media:${key}:process`);
        return;
      }

      if (mode === 'split') {
        const second = num(options.preset ? options.preset(input.params) : input.params.second, NaN);
        if (!(second > 0)) throw new UserFacingError('Укажите положительное число секунд.');
        await press(ctx, `media:tool:${key}`);
        await feedText(ctx, tool, String(second));
        await feedFile(ctx, tool, files[0]);
        return;
      }

      if (mode === 'two') {
        if (files.length < 2) throw new UserFacingError('Нужны оба файла.');
        await press(ctx, `media:tool:${key}`);
        mergeAwaitingParams(ctx, extra);
        await feedFile(ctx, tool, files[0]);
        await feedFile(ctx, tool, files[1]);
        return;
      }

      await press(ctx, `media:tool:${key}`);
      mergeAwaitingParams(ctx, extra);
      await feedFile(ctx, tool, files[0]);
    },
  };
}

const CRF_BY_QUALITY = { light: 23, medium: 28, strong: 33 };
const QSCALE_BY_QUALITY = { high: 3, medium: 8, low: 16 };

/* -------------------------------------------------------------- documents */

/** Документы: нажать вход, затем кормить инструмент файлами/текстом, пока он что-то ждёт. */
function doc(toolKey, entry, options = {}) {
  return {
    botAction: entry,
    async run(ctx, input) {
      const tool = docTools()[toolKey];
      if (!tool) throw new Error(`Инструмент ${toolKey} не найден в боте`);
      if (options.multi && input.files.length < 2 && options.minFiles !== 1) throw new UserFacingError('Нужно минимум 2 файла.');

      await press(ctx, entry);
      if (options.extra) mergeAwaitingParams(ctx, options.extra(input.params));
      const texts = options.texts ? options.texts(input.params).slice() : [];

      for (const file of input.files) {
        // eslint-disable-next-line no-await-in-loop
        await feedFile(ctx, tool, file);
      }
      if (options.final) await press(ctx, options.final);

      // Многошаговые сценарии (диапазон страниц, пароль): подкидываем тексты, пока инструмент ждёт текст.
      for (let guard = 0; guard < 5 && texts.length; guard += 1) {
        const awaiting = getAwaitingInput(ctx);
        if (!awaiting || awaiting.tool !== tool.TOOL_NAME) break;
        // eslint-disable-next-line no-await-in-loop
        await feedText(ctx, tool, texts.shift());
      }
    },
  };
}

/* ---------------------------------------------------------------- network */

/** Роутер текстового ввода бота: сначала проверка адреса, затем сам инструмент. */
async function feedTarget(ctx, tool, text) {
  const awaiting = getAwaitingInput(ctx);
  const targetInput = tool.TARGET_INPUT;
  if (targetInput && awaiting && targetInput.steps.includes(awaiting.step)) {
    const result = targetDetector().validateTargetInput(text, targetInput);
    if (!result.ok) {
      await targetHandler().replyTargetInputError(ctx, tool, result);
      return false;
    }
    await assertPublicTarget(result.target.host || result.target.value);
    await feedText(ctx, tool, targetHandler().inputForTool(tool, result.target));
    return true;
  }
  await feedText(ctx, tool, text);
  return true;
}

function network(toolKey, options = {}) {
  return {
    botAction: `network:tool:${toolKey}`,
    async run(ctx, input) {
      const tool = netTools()[toolKey];
      if (!tool) throw new Error(`Инструмент ${toolKey} не найден в боте`);
      const value = String(input.text || input.url || '').trim();
      if (!value) throw new UserFacingError('Укажите адрес.');

      if (options.pre) await options.pre(ctx, input);
      else await press(ctx, `network:tool:${toolKey}`);

      const ok = await feedTarget(ctx, tool, value);
      if (ok && options.post) await options.post(ctx, input, tool);
    },
  };
}

/** Инструменты, которые принимают произвольный текст без проверки адреса (cookie, QR, ASCII). */
function plainText(toolModule, entry, step) {
  return {
    botAction: entry,
    async run(ctx, input) {
      const tool = toolModule();
      const value = String(input.text || '').trim();
      if (!value) throw new UserFacingError('Введите текст.');
      setAwaitingInput(ctx, tool.TOOL_NAME, step, {});
      await feedText(ctx, tool, value);
    },
  };
}

/** Code Insight: тип кода приходит параметром Mini App, сам код - текстом. */
const codeInsightRunner = {
  botAction: 'dev:tool:codeInsight',
  async run(ctx, input) {
    const tool = require('../bot/tools/developer/codeInsight');
    const code = String(input.text || '').trim();
    if (!code) throw new UserFacingError('Вставьте код для анализа.');
    setAwaitingInput(ctx, tool.TOOL_NAME, 'awaitCode', { type: input.params.type === 'disassembled' ? 'disassembled' : 'decompiled' });
    await feedText(ctx, tool, code);
  },
};

/* ---------------------------------------------------------------- fun */

function funCall(modulePath, fnName) {
  return {
    async run(ctx) {
      const mod = require(modulePath);
      ctx.session = ctx.session; // без изменений: функции работают через ctx.reply/telegram.editMessageText
      await mod[fnName](ctx, { viaCommand: true });
    },
  };
}

function funPress(action) {
  return {
    botAction: action,
    async run(ctx) {
      await press(ctx, action);
    },
  };
}

/* ------------------------------------------------------------- downloaders */

const tiktok = lazy(() => require('../bot/tools/utilities/tiktokDownloader'));

const tiktokRunner = {
  botAction: 'utilities:tool:tiktokDownloader',
  async run(ctx, input) {
    const raw = String(input.url || input.text || '').trim();
    if (!raw) throw new UserFacingError('Вставьте ссылку на видео TikTok.');
    const pageUrl = tiktok().extractTikTokUrl(raw);
    if (!pageUrl) throw new UserFacingError('Это не похоже на ссылку TikTok. Вставьте полный адрес видео.');

    let video;
    try {
      video = await tiktok().fetchTikTokVideo(pageUrl);
    } catch (err) {
      if (err instanceof tiktok().TikTokError) throw new UserFacingError(err.message);
      throw err;
    }

    // Без описания - чистое видео без подписи; иначе описание из TikTok идёт текстом рядом с файлом.
    const caption = input.params.noDesc ? undefined : (video.title || '').slice(0, 300) || undefined;
    await ctx.replyWithVideo({ source: video.buffer, filename: `tiktok-${Date.now()}.mp4` }, caption ? { caption } : {});
  },
};

const reels = lazy(() => require('../bot/tools/utilities/reelsDownloader'));

// Instagram Reels / YouTube Shorts / обычное видео YouTube / музыка YouTube (MP3).
// Для обычной YouTube-ссылки режим "видео или музыка" выбирается параметром.
const reelsRunner = {
  botAction: 'utilities:tool:reelsDownloader',
  async run(ctx, input) {
    const raw = String(input.url || input.text || '').trim();
    if (!raw) throw new UserFacingError('Вставьте ссылку на Instagram или YouTube.');
    const found = reels().extractUrl(raw);
    if (!found) throw new UserFacingError('Это не похоже на ссылку Instagram или YouTube. Вставьте полный адрес.');

    const kind = found.kind === 'youtube' && input.params.mode === 'audio' ? 'music' : found.kind;
    let result;
    try {
      // Качество (только обычные видео YouTube): auto - лучшее из помещающихся в лимит, иначе не выше выбранной высоты.
      const quality = kind === 'youtube' && /^\d{3,4}$/.test(String(input.params.quality)) ? Number(input.params.quality) : 0;
      result = await reels().downloadForMiniApp(kind, found.url, kind === 'youtube' ? { maxHeight: quality, limitMb: reels().MINI_VIDEO_MB } : {});
    } catch (err) {
      if (err instanceof reels().DownloaderError) throw new UserFacingError(err.message);
      throw err;
    }

    if (kind === 'music') {
      await ctx.replyWithAudio(
        { source: result.buffer, filename: reels().safeFileName(result.title, 'mp3') },
        { caption: [result.performer, result.title].filter(Boolean).join(' - ') || undefined },
      );
    } else {
      await ctx.replyWithVideo(
        { source: result.buffer, filename: reels().safeFileName(result.title, 'mp4') },
        { caption: [(result.title || '').slice(0, 280), kind === 'youtube' && result.height ? `${result.height}p` : ''].filter(Boolean).join(' · ') || undefined },
      );
    }
  },
};

/* ----------------------------------------------------------------- map */

const RUNNERS = {
  // VIDEO
  vcirc: media('videoToCircle'),
  vgif: media('videoToGif'),
  vmp3: media('videoToMp3'),
  vtxt: media('videoToText'),
  vshak: media('shakalizeVideo'),
  vmute: media('removeAudio'),
  vext: media('extractAudio'),
  vtrim: media('trimVideo', { mode: 'split' }),
  vcomp: media('compressVideo', { extra: (p) => ({ crf: CRF_BY_QUALITY[p.quality] || 28, height: num(p.height, 0) }) }),
  vsp: media('speedUpVideo'),
  vsl: media('slowDownVideo'),
  vrev: media('reverseVideo'),
  vsize: media('resizeVideo', { extra: (p) => ({ width: num(p.width, 1280) }) }),
  vconv: media('convertVideo'),
  vwm: media('addWatermarkVideo', { mode: 'two', extra: (p) => ({ options: { position: p.position } }) }),
  vmerge: media('mergeVideos'),
  vfps: media('changeFps', { extra: (p) => ({ fps: num(p.fps, 30) }) }),
  vmeta: media('videoMetadata'),
  // AUDIO
  atxt: media('voiceToText'),
  a2v: media('mp3ToVoice'),
  v2a: media('voiceToMp3'),
  atrim: media('trimAudio', { mode: 'customPreset', preset: (p) => p.seconds }),
  avol: media('changeVolume'),
  anorm: media('normalizeVolume'),
  asp: media('speedUpAudio'),
  asl: media('slowDownAudio'),
  arev: media('reverseAudio'),
  amerge: media('mergeAudio'),
  asplit: media('splitAudio', { mode: 'split' }),
  ameta: media('audioMetadata'),
  // IMAGES
  itxt: media('imageToText'),
  nobg: media('removeBackground'),
  blur: media('blurImage'),
  ishak: media('shakalizeImage'),
  st2png: media('stickerToPng'),
  i2st: media('imageToSticker'),
  isize: media('resizeImage', { caption: (p) => String(p.size || '1280') }),
  icomp: media('compressImage', { extra: (p) => ({ qscale: QSCALE_BY_QUALITY[p.quality] || 8 }) }),
  iwm: media('watermarkImage', { mode: 'two', extra: (p) => ({ options: { position: p.position } }) }),
  iconv: media('convertImage'),
  imeta: media('imageMetadata'),
  irm: media('removeImageMetadata'),
  ichmeta: media('changeImageMetadata'),
  // DOCUMENTS
  pdfm: doc('mergePdf', 'doc:tool:mergePdf', { multi: true, final: 'doc:merge:done' }),
  pdfs: doc('splitPdf', 'doc:tool:splitPdf'),
  pdfx: doc('extractPages', 'doc:tool:extractPages', { texts: (p) => [String(p.pages || '1')] }),
  pdfc: doc('compressPdf', 'doc:tool:compressPdf'),
  pdft: doc('ocrPdf', 'doc:tool:ocrPdf'),
  i2pdf: doc('imageToPdf', 'doc:tool:imageToPdf', { multi: true, minFiles: 1, final: 'doc:imageToPdf:done' }),
  pdf2i: doc('pdfToImage', 'doc:tool:pdfToImage'),
  w2pdf: doc('wordToPdf', 'doc:tool:wordToPdf'),
  pdf2w: doc('pdfToWord', 'doc:tool:pdfToWord'),
  tomd: doc('toMd', 'doc:tool:toMd', { extra: (p) => ({ frontMatter: p.frontMatter === true }) }),
  t2pdf: doc('txtToPdf', 'doc:tool:txtToPdf'),
  pdfsec: {
    botAction: 'doc:tool:pdfSecurity',
    async run(ctx, input) {
      const operation = input.params.operation === 'remove' ? 'remove' : 'set';
      const password = String(input.params.password || '');
      if (!password) throw new UserFacingError('Введите пароль.');
      const tool = docTools().pdfSecurity;
      await press(ctx, `pdfsec:mode:${operation}`);
      await feedFile(ctx, tool, input.files[0]);
      if (getAwaitingInput(ctx)?.tool === tool.TOOL_NAME) await feedText(ctx, tool, password);
    },
  },
  tascii: {
    botAction: 'doc:tool:text',
    async run(ctx, input) {
      const value = String(input.text || '').trim();
      if (!value) throw new UserFacingError('Введите текст.');
      await press(ctx, 'doc:tool:text');
      await press(ctx, 'text:op:asciiArt');
      await feedText(ctx, docTools().textTools, value);
    },
  },
  // NETWORK
  http: {
    botAction: 'network:tool:httpTester',
    async run(ctx, input) {
      const method = ['GET', 'HEAD', 'POST'].includes(input.params.method) ? input.params.method : 'GET';
      const tool = netTools().httpTester;
      const url = String(input.text || input.url || '').trim();
      if (!url) throw new UserFacingError('Укажите адрес.');
      await press(ctx, `http:method:${method}`);
      if (!(await feedTarget(ctx, tool, url))) return;
      if (getAwaitingInput(ctx)?.step === 'awaitBody') await feedText(ctx, tool, String(input.params.body || '').trim() || '-');
    },
  },
  ping: network('ping'),
  dns: network('dnsLookup'),
  ssl: network('sslChecker'),
  hdr: network('headersViewer'),
  trace: network('traceroute'),
  port: {
    botAction: 'network:tool:portScanner',
    async run(ctx, input) {
      const tool = netTools().portScanner;
      const host = String(input.text || input.url || '').trim();
      if (!host) throw new UserFacingError('Укажите адрес.');
      await press(ctx, 'network:tool:portScanner');
      if (!(await feedTarget(ctx, tool, host))) return;
      if (input.params.ports === 'custom') {
        await press(ctx, 'portscan:preset:custom');
        await feedText(ctx, tool, String(input.params.portList || '').trim());
      } else {
        await press(ctx, 'portscan:preset:common');
      }
    },
  },
  geo: network('geoip'),
  ip: network('ipLookup'),
  whois: network('whois'),
  url: network('urlAnalyser'),
  short: network('urlShortener'),
  cook: {
    botAction: 'network:tool:cookieParser',
    async run(ctx, input) {
      const tool = netTools().cookieParser;
      const value = String(input.text || input.url || '').trim();
      if (!value) throw new UserFacingError('Укажите адрес сайта.');
      await assertPublicTarget(value);
      await press(ctx, 'network:tool:cookieParser');
      await feedText(ctx, tool, value);
    },
  },
  // UTILITIES
  qr: plainText(() => require('../bot/tools/utilities/qrGenerator'), 'utilities:tool:qrGenerator', 'awaitText'),
  bar: plainText(() => require('../bot/tools/utilities/barcode'), 'utilities:tool:barcode', 'awaitText'),
  cat: { ...funCall('../bot/tools/fun/randomCat', 'showRandomCat'), botAction: 'fun:tool:randomCat' },
  anycrap: funPress('fun:tool:anycrap'),
  excuse: { ...funCall('../bot/tools/fun/excuser', 'showExcuse'), botAction: 'fun:tool:excuser' },
  fact: { ...funCall('../bot/tools/fun/uselessFact', 'showFact'), botAction: 'fun:tool:uselessFact' },
  codeins: codeInsightRunner,
  dltt: tiktokRunner,
  dlyt: reelsRunner,
};

/** Инструменты, которые остаются в чате: toolId -> действие бота для deep link t_<id>. */
const BOT_ONLY_ACTIONS = {
  imeme: 'media:tool:memeGenerator',
  idem: 'media:tool:demotivator',
  mon: 'network:tool:websiteMonitor',
  steam: 'fun:tool:steamSales',
  epic: 'fun:tool:epicGames',
};

function botActionFor(toolId) {
  return BOT_ONLY_ACTIONS[toolId] || RUNNERS[toolId]?.botAction || null;
}

function hasRunner(toolId) {
  return Boolean(RUNNERS[toolId]);
}

/**
 * Запускает инструмент. Возвращает { files, texts, error } - без исключений наружу.
 * @param {{ toolId: string, user: object, uploads: Array<{path:string,name:string,size:number,mime?:string}>,
 *   params?: object, text?: string, url?: string, outDir: string }} job
 */
async function runTool(job) {
  const runner = RUNNERS[job.toolId];
  if (!runner) return { files: [], texts: [], error: 'Этот инструмент недоступен в приложении.' };

  const ctx = new HeadlessContext({ user: job.user, outDir: job.outDir });
  const prepared = [];

  try {
    for (const upload of job.uploads || []) {
      // eslint-disable-next-line no-await-in-loop
      prepared.push(await prepareInputFile({ sourcePath: upload.path, fileName: upload.name, mimeType: upload.mime, fileSize: upload.size }));
    }

    await runner.run(ctx, { files: prepared, params: job.params || {}, text: job.text || '', url: job.url || '' });
  } catch (err) {
    if (!(err instanceof UserFacingError) && !/^Адреса из/.test(err.message)) console.error(`web tool ${job.toolId} error:`, err);
    return { files: ctx.files, texts: [], error: err instanceof UserFacingError || /^Адреса из/.test(err.message) ? err.message : (err.message || 'Ошибка обработки') };
  } finally {
    await Promise.all(prepared.map((f) => cleanupWorkDir(f.workDir)));
  }

  const collected = ctx.collect();
  const { files } = collected;
  // Служебные подсказки бота ("пришлите файл", "нажмите Назад") - не результат работы инструмента.
  const texts = collected.texts.filter((t) => !PROMPT_TEXT.test(t.text));
  const failure = texts.find((t) => FAILURE_PREFIX.test(t.text));
  if (!files.length && failure) {
    const body = failure.text.replace(/^[^\n]*\n\n(?=\s*(?:⚠️|⚠|❌|🚧|🚫))/, ''); // без строки-заголовка
    const message = stripMarkdown(body).replace(/^[⚠️❌🚧🚫\s]+/u, '');
    // Названия переменных окружения пользователю ни к чему.
    return { files: [], texts: [], error: /[A-Z]{3,}_[A-Z_]+/.test(message) ? 'Сервис временно недоступен. Попробуйте позже.' : message };
  }
  if (!files.length && !texts.length) {
    return { files: [], texts: [], error: 'Инструмент не вернул результат.' };
  }

  if (files.length) {
    // Инструменты бота строят имя результата из ASCII-символов исходного имени: у "клип.mp4" остаётся
    // "-<время>.mp4". Восстанавливаем читаемое имя на основе имени загруженного файла.
    const inputBase = path.parse((job.uploads || [])[0]?.name || '').name.trim() || 'result';
    files.forEach((file) => {
      const { name: base, ext } = path.parse(file.name);
      if (/^[-_\s]*$/.test(base)) file.name = `${inputBase}-result${ext}`;
      else if (/^[-_]/.test(base)) file.name = `${inputBase}-${base.replace(/^[-_\s]+/, '')}${ext}`;
    });

    // Рядом с файлами остаются только содержательные заметки ("Было/Стало", "Извлечено страниц");
    // служебные подсказки бота ("пришлите файл", "добавлен файл N", "нажмите Назад") отбрасываются.
    const notes = [...files.map((f) => f.caption), ...texts.filter((t) => /^\s*✅|Было:/.test(t.text)).map((t) => t.text)]
      .map(cleanNote)
      .filter(Boolean);
    files.forEach((f) => { delete f.caption; });
    return { files, texts: [...new Set(notes)].map((text) => ({ text, plain: true })), error: null };
  }

  // У развлекательных инструментов заголовок ("🥱 *Бесполезный факт*") уже есть на экране приложения.
  const body = texts.filter((t) => !FAILURE_PREFIX.test(t.text))
    .map((t) => (HEADLESS_TITLE_TOOLS.has(job.toolId) ? { ...t, text: stripTitleLine(t.text) } : t));
  return { files: [], texts: body, error: null };
}

const PROMPT_TEXT = /^\s*(?:✏️|📎|📤|📥)|Нажмите ⬅ Назад|^\s*(?:Пришлите|Отправьте) (?:файл|ссылку|текст)/i;
const HEADLESS_TITLE_TOOLS = new Set(['cat', 'anycrap', 'excuse', 'fact']);

function stripTitleLine(text) {
  const stripped = String(text).replace(/^[^\n]*\*[^*\n]+\*[^\n]*\n\n/, '');
  return stripped.trim() ? stripped : text;
}

const GENERIC_SUCCESS = /операция выполнена успешно|успешно (объединены|разбит)/i;

function cleanNote(text) {
  if (!text) return '';
  const lines = stripMarkdown(text).split('\n')
    .filter((line) => !/Нажмите ⬅ Назад|^Файл:/.test(line))
    .map((line) => line.trim());
  const joined = lines.join('\n').replace(/\n{3,}/g, '\n\n').trim();
  if (!joined || GENERIC_SUCCESS.test(joined)) return '';
  return joined;
}

module.exports = { RUNNERS, runTool, hasRunner, botActionFor, BOT_ONLY_ACTIONS, UserFacingError };
