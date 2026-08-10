const { Markup } = require('telegraf');
const { backOnly } = require('../../keyboards/navigationKeyboard');
const { escapeMarkdown } = require('../network/common/textSafety');
const { setAwaitingInput, clearAwaitingInput, getAwaitingInput } = require('../../../utils/session');
const { cleanupWorkDir } = require('../../../utils/fileUtils');
const { isSupportedFile } = require('../media/common/mediaUtils');
const { fetchJson, FunApiError } = require('./common/funApiClient');
const { renderMeme } = require('./common/memeRenderer');

const TOOL_NAME = 'memeGenerator';
const TITLE = '🖼 *Meme Generator*';
const GET_MEMES_URL = 'https://api.imgflip.com/get_memes';
const CAPTION_URL = 'https://api.imgflip.com/caption_image';
const TEMPLATES_SHOWN = 12;
const MAX_TEXT_LENGTH = 80;

function modeKeyboard() {
  return Markup.inlineKeyboard([
    [Markup.button.callback('🗂 Готовый шаблон', 'fun:meme:mode:template')],
    [Markup.button.callback('📷 Своё фото', 'fun:meme:mode:custom')],
    [Markup.button.callback('⬅ Назад', 'fun:home')],
  ]);
}

function templateKeyboard(templates) {
  const rows = templates.map((tpl) => [
    Markup.button.callback(tpl.name.slice(0, 40), `fun:meme:tpl:${tpl.id}`),
  ]);
  rows.push([Markup.button.callback('⬅ Назад', 'fun:home')]);
  return Markup.inlineKeyboard(rows);
}

async function showModeSelect(ctx) {
  clearAwaitingInput(ctx);
  await ctx.editMessageText(`${TITLE}\n\nОткуда взять картинку для мема?`, {
    parse_mode: 'Markdown',
    ...modeKeyboard(),
  });
}

async function startTemplateFlow(ctx) {
  const username = process.env.IMGFLIP_USERNAME;
  const password = process.env.IMGFLIP_PASSWORD;

  if (!username || !password) {
    await ctx.editMessageText(
      `${TITLE}\n\n⚠️ IMGFLIP_USERNAME и IMGFLIP_PASSWORD не заданы в .env.\nБесплатный аккаунт можно создать на https://imgflip.com/signup`,
      { parse_mode: 'Markdown', ...backOnly('fun:home') },
    );
    return;
  }

  await ctx.editMessageText(`${TITLE}\n\n⏳ Загружаю список шаблонов...`, { parse_mode: 'Markdown' });

  try {
    const data = await fetchJson(GET_MEMES_URL);
    const templates = (data?.data?.memes || []).slice(0, TEMPLATES_SHOWN);

    if (!templates.length) throw new FunApiError('Список шаблонов пуст.');

    await ctx.editMessageText(`${TITLE}\n\nВыберите шаблон мема:`, {
      parse_mode: 'Markdown',
      ...templateKeyboard(templates),
    });
  } catch (err) {
    const message = err instanceof FunApiError ? err.message : 'Не удалось получить список шаблонов.';
    await ctx.editMessageText(`${TITLE}\n\n❌ ${message}`, {
      parse_mode: 'Markdown',
      ...backOnly('fun:home'),
    });
  }
}

async function startCustomFlow(ctx) {
  setAwaitingInput(ctx, TOOL_NAME, 'awaitPhoto', { mode: 'custom' });
  await ctx.editMessageText(`${TITLE}\n\n✏️ Пришлите фото, на которое нужно наложить текст мема:`, {
    parse_mode: 'Markdown',
    ...backOnly('fun:home'),
  });
}

async function generateMeme(templateId, topText, bottomText) {
  const username = process.env.IMGFLIP_USERNAME;
  const password = process.env.IMGFLIP_PASSWORD;

  const body = new URLSearchParams({
    template_id: String(templateId),
    username,
    password,
    text0: topText || '',
    text1: bottomText || '',
  });

  const response = await fetch(CAPTION_URL, { method: 'POST', body });
  const data = await response.json();

  if (!data?.success) {
    throw new FunApiError(escapeMarkdown(data?.error_message) || 'Imgflip вернул ошибку.');
  }

  return data.data.url;
}

function registerActions(bot) {
  bot.action('fun:tool:memeGenerator', async (ctx) => {
    await ctx.answerCbQuery();
    await showModeSelect(ctx);
  });

  bot.action('fun:meme:mode:template', async (ctx) => {
    await ctx.answerCbQuery();
    await startTemplateFlow(ctx);
  });

  bot.action('fun:meme:mode:custom', async (ctx) => {
    await ctx.answerCbQuery();
    await startCustomFlow(ctx);
  });

  bot.action(/^fun:meme:tpl:(\d+)$/, async (ctx) => {
    await ctx.answerCbQuery();
    const templateId = ctx.match[1];
    setAwaitingInput(ctx, TOOL_NAME, 'awaitTopText', { mode: 'template', templateId });
    await ctx.editMessageText(`${TITLE}\n\n✏️ Введите текст сверху (или отправьте "-", чтобы оставить пустым):`, {
      parse_mode: 'Markdown',
      ...backOnly('fun:home'),
    });
  });
}

async function handleFileInput(ctx, file) {
  const awaiting = getAwaitingInput(ctx);

  if (!isSupportedFile(file, 'image')) {
    await cleanupWorkDir(file.workDir);
    await ctx.reply(`${TITLE}\n\n⚠️ Это не похоже на изображение. Пришлите JPG, PNG или WEBP.`, {
      parse_mode: 'Markdown',
      ...backOnly('fun:home'),
    });
    return;
  }

  setAwaitingInput(ctx, TOOL_NAME, 'awaitTopText', {
    mode: 'custom',
    photoPath: file.localPath,
    workDir: file.workDir,
  });
  await ctx.reply(`${TITLE}\n\n✏️ Введите текст сверху (или отправьте "-", чтобы оставить пустым):`, {
    parse_mode: 'Markdown',
    ...backOnly('fun:home'),
  });
}

async function handleTextInput(ctx, text) {
  const awaiting = getAwaitingInput(ctx);
  const params = awaiting?.params || {};
  const value = String(text || '').trim();
  const normalized = value === '-' ? '' : value.slice(0, MAX_TEXT_LENGTH);

  if (awaiting.step === 'awaitTopText') {
    setAwaitingInput(ctx, TOOL_NAME, 'awaitBottomText', { ...params, topText: normalized });
    await ctx.reply(`${TITLE}\n\n✏️ Теперь введите текст снизу (или отправьте "-", чтобы оставить пустым):`, {
      parse_mode: 'Markdown',
      ...backOnly('fun:home'),
    });
    return;
  }

  if (awaiting.step === 'awaitBottomText') {
    clearAwaitingInput(ctx);

    const processingMessage = await ctx.reply(`${TITLE}\n\n⏳ Генерирую мем...`, { parse_mode: 'Markdown' });

    try {
      if (params.mode === 'custom') {
        const buffer = await renderMeme(params.photoPath, params.topText, normalized);
        await ctx.telegram.deleteMessage(ctx.chat.id, processingMessage.message_id).catch(() => {});
        await ctx.replyWithPhoto(
          { source: buffer, filename: `meme-${Date.now()}.png` },
          { ...backOnly('fun:home') },
        );
      } else {
        const url = await generateMeme(params.templateId, params.topText, normalized);
        await ctx.telegram.deleteMessage(ctx.chat.id, processingMessage.message_id).catch(() => {});
        await ctx.replyWithPhoto(url, { ...backOnly('fun:home') });
      }
    } catch (err) {
      await ctx.telegram.deleteMessage(ctx.chat.id, processingMessage.message_id).catch(() => {});
      const message = err instanceof FunApiError ? err.message : 'Не удалось сгенерировать мем.';
      await ctx.reply(`${TITLE}\n\n❌ ${message}`, { parse_mode: 'Markdown', ...backOnly('fun:home') });
    } finally {
      if (params.workDir) await cleanupWorkDir(params.workDir);
    }
  }
}

module.exports = { TOOL_NAME, registerActions, handleFileInput, handleTextInput };
